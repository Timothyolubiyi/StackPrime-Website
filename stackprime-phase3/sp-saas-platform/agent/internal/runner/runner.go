package runner

import (
	"context"
	"errors"
	"log/slog"
	"math/rand"
	"time"

	"stackprime/agent/internal/api"
	"stackprime/agent/internal/store"
)

type Heartbeater interface {
	Heartbeat(ctx context.Context, credential string, req api.HeartbeatRequest) (*api.HeartbeatResponse, error)
}

type AssessmentClient interface {
	ClaimAssessment(ctx context.Context, credential string) (*api.AssessmentClaimResponse, error)
	HeartbeatAssessment(ctx context.Context, credential, jobID string) (*api.AssessmentLeaseResponse, error)
	SubmitAssessmentResult(ctx context.Context, credential, jobID string, result api.AssessmentResultRequest) (*api.AssessmentResultResponse, error)
}

type AssessmentExecutor interface {
	Execute(ctx context.Context, job *api.AssessmentJob) (api.AssessmentResultRequest, error)
}

type Probe interface {
	Name() string
	Run(ctx context.Context) error
}

var ErrRejected = errors.New("the platform keeps rejecting this device's credential; remove the device in the web app and enrol it again")

const (
	defaultInterval = 300 * time.Second
	minInterval     = 60 * time.Second
	maxInterval     = time.Hour
	maxBackoff      = 15 * time.Minute
	maxAuthFailures = 5
)

type Runner struct {
	Client   Heartbeater
	Record   store.Record
	Dir      string
	Version  string
	Hostname string
	Probes   []Probe
	Log      *slog.Logger

	AssessmentEnabled  bool
	AssessmentExecutor AssessmentExecutor

	MonitoringEnabled       bool
	MonitoringExecutor      MonitoringExecutor
	MonitoringRenewInterval time.Duration
	OnHeartbeat             func(*api.HeartbeatResponse, error, time.Time)
	Sleep                   func(ctx context.Context, d time.Duration) error
	Jitter                  func(d time.Duration) time.Duration
}

func Backoff(failures int) time.Duration {
	d := 30 * time.Second
	for i := 1; i < failures && d < maxBackoff; i++ {
		d *= 2
	}
	if d > maxBackoff {
		d = maxBackoff
	}
	return d
}

func (r *Runner) Run(ctx context.Context) error {
	if r.Sleep == nil {
		r.Sleep = sleep
	}
	if r.Jitter == nil {
		r.Jitter = jitter
	}
	failures, authFailures := 0, 0

	for {
		wait := defaultInterval
		resp, err := r.Client.Heartbeat(ctx, r.Record.Credential, api.HeartbeatRequest{
			AgentVersion: r.Version,
			Hostname:     r.Hostname,
		})
		if r.OnHeartbeat != nil {
			r.OnHeartbeat(resp, err, time.Now().UTC())
		}
		switch {
		case errors.Is(err, api.ErrRevoked):
			r.Log.Error("this device was removed in the web app; stopping and forgetting the credential")
			_ = store.Delete(r.Dir)
			return api.ErrRevoked
		case ctx.Err() != nil:
			return nil
		case err != nil:
			var apiErr *api.Error
			if errors.As(err, &apiErr) && apiErr.Status == 401 {
				authFailures++
				if authFailures >= maxAuthFailures {
					return ErrRejected
				}
			} else {
				authFailures = 0
			}
			failures++
			wait = Backoff(failures)
			r.Log.Warn("could not check in; will retry", "error", err.Error(), "retry_in", wait.String())
		default:
			failures, authFailures = 0, 0
			wait = r.handle(ctx, resp)
		}
		if err := r.Sleep(ctx, r.Jitter(wait)); err != nil {
			return nil
		}
	}
}

func (r *Runner) handle(ctx context.Context, resp *api.HeartbeatResponse) time.Duration {
	interval := defaultInterval
	if resp.IntervalSeconds > 0 {
		interval = clamp(time.Duration(resp.IntervalSeconds)*time.Second, minInterval, maxInterval)
	}
	if resp.UpdateAvailable && resp.LatestVersion != nil {
		r.Log.Info("a newer version is available", "current", r.Version, "latest", *resp.LatestVersion)
	}
	switch {
	case resp.Status == "suspended":
		r.Log.Warn("the organisation has no active plan for this product; idle until it does", "reason", resp.Reason)
		return interval
	case resp.UpdateRequired:
		min := ""
		if resp.MinSupportedVersion != nil {
			min = *resp.MinSupportedVersion
		}
		r.Log.Error("this version is too old to run; paused until it is updated", "current", r.Version, "minimum", min)
		return interval
	}

	for _, p := range r.Probes {
		pctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		if err := p.Run(pctx); err != nil {
			r.Log.Warn("a check failed", "check", p.Name(), "error", err.Error())
		}
		cancel()
	}

	if r.MonitoringEnabled {

		if delay := r.runMonitoring(ctx); delay > 0 {

			return delay

		}

	}

	if r.AssessmentEnabled {
		if delay := r.runAssessment(ctx); delay > 0 {
			return delay
		}
	}
	return interval
}

func (r *Runner) runAssessment(ctx context.Context) time.Duration {
	client, ok := r.Client.(AssessmentClient)
	if !ok {
		r.Log.Error("assessment processing is enabled but the API client does not support assessment jobs")
		return 5 * time.Minute
	}
	executor := r.AssessmentExecutor
	if executor == nil {
		executor = NewSafeDiscoveryExecutor()
	}

	claimCtx, claimCancel := context.WithTimeout(ctx, 20*time.Second)
	claimed, err := client.ClaimAssessment(claimCtx, r.Record.Credential)
	claimCancel()
	if err != nil {
		r.Log.Warn("could not claim an assessment job", "error", err)
		return time.Minute
	}
	if claimed == nil || claimed.Job == nil {
		seconds := 30
		if claimed != nil && claimed.PollAfterSeconds > 0 {
			seconds = claimed.PollAfterSeconds
		}
		if seconds > 300 {
			seconds = 300
		}
		return time.Duration(seconds) * time.Second
	}

	job := claimed.Job
	r.Log.Info("assessment job claimed", "job", job.ID, "assessment", job.AssessmentID, "attempt", job.Attempts)

	// Move the claimed job into RUNNING and verify the lease before scanning.
	leaseCtx, leaseCancel := context.WithTimeout(ctx, 20*time.Second)
	_, err = client.HeartbeatAssessment(leaseCtx, r.Record.Credential, job.ID)
	leaseCancel()
	if err != nil {
		r.Log.Warn("could not activate the assessment lease", "job", job.ID, "error", err)
		return time.Minute
	}

	workCtx, workCancel := context.WithTimeout(ctx, 4*time.Minute)
	defer workCancel()

	leaseLost := make(chan error, 1)
	stopRenewal := make(chan struct{})
	renewalDone := make(chan struct{})

	go func() {
		defer close(renewalDone)
		ticker := time.NewTicker(60 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-stopRenewal:
				return
			case <-workCtx.Done():
				return
			case <-ticker.C:
				renewCtx, cancel := context.WithTimeout(workCtx, 20*time.Second)
				_, renewErr := client.HeartbeatAssessment(renewCtx, r.Record.Credential, job.ID)
				cancel()
				if renewErr != nil {
					select {
					case leaseLost <- renewErr:
					default:
					}
					workCancel()
					return
				}
			}
		}
	}()

	result, executeErr := executor.Execute(workCtx, job)
	close(stopRenewal)
	<-renewalDone

	select {
	case renewErr := <-leaseLost:
		r.Log.Warn("assessment lease was lost; discarding unsubmitted results", "job", job.ID, "error", renewErr)
		return time.Minute
	default:
	}

	if executeErr != nil {
		result.Status = "FAILED"
		result.Error = executeErr.Error()
		r.Log.Warn("assessment execution failed", "job", job.ID, "error", executeErr)
	} else {
		result.Status = "COMPLETED"
	}

	submitCtx, submitCancel := context.WithTimeout(ctx, 30*time.Second)
	_, submitErr := client.SubmitAssessmentResult(submitCtx, r.Record.Credential, job.ID, result)
	submitCancel()
	if submitErr != nil {
		r.Log.Error("assessment results could not be submitted", "job", job.ID, "error", submitErr)
		return time.Minute
	}
	if executeErr != nil {
		return time.Minute
	}

	r.Log.Info("assessment results submitted", "job", job.ID, "assets", len(result.Assets), "findings", len(result.Findings))
	return 5 * time.Second
}

func clamp(d, lo, hi time.Duration) time.Duration {
	if d < lo {
		return lo
	}
	if d > hi {
		return hi
	}
	return d
}

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func jitter(d time.Duration) time.Duration {
	delta := int64(d) / 10
	if delta <= 0 {
		return d
	}
	return d + time.Duration(rand.Int63n(2*delta+1)-delta)
}

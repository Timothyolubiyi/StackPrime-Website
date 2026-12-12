package runner

import (
	"context"
	"time"

	"stackprime/agent/internal/api"
)

type MonitoringClient interface {
	ClaimMonitoring(ctx context.Context, credential string) (*api.MonitoringClaimResponse, error)
	HeartbeatMonitoring(ctx context.Context, credential, runID string) (*api.MonitoringLeaseResponse, error)
	SubmitMonitoringResult(ctx context.Context, credential, runID string, result api.MonitoringResultRequest) (*api.MonitoringResultResponse, error)
}

func (r *Runner) runMonitoring(ctx context.Context) time.Duration {
	client, ok := r.Client.(MonitoringClient)
	if !ok {
		r.Log.Error("SP Fast monitoring is enabled but the API client does not support monitoring jobs")
		return time.Minute
	}

	executor := r.MonitoringExecutor
	if executor == nil {
		executor = NewNetworkMonitoringExecutor()
	}

	claimCtx, claimCancel := context.WithTimeout(ctx, 20*time.Second)
	claimed, err := client.ClaimMonitoring(claimCtx, r.Record.Credential)
	claimCancel()
	if err != nil {
		r.Log.Warn("could not claim an SP Fast monitoring run", "error", err)
		return time.Minute
	}
	if claimed == nil || claimed.Run == nil {
		return 15 * time.Second
	}

	run := claimed.Run
	r.Log.Info("SP Fast monitoring run claimed", "run", run.ID)

	leaseCtx, leaseCancel := context.WithTimeout(ctx, 20*time.Second)
	_, err = client.HeartbeatMonitoring(leaseCtx, r.Record.Credential, run.ID)
	leaseCancel()
	if err != nil {
		r.Log.Warn("could not activate the SP Fast monitoring lease", "run", run.ID, "error", err)
		return time.Minute
	}

	workCtx, workCancel := context.WithTimeout(ctx, 4*time.Minute)
	defer workCancel()

	leaseLost := make(chan error, 1)
	renewDone := make(chan struct{})

	go func() {
		defer close(renewDone)
		renewInterval := r.MonitoringRenewInterval
		if renewInterval <= 0 {
			renewInterval = 60 * time.Second
		}
		ticker := time.NewTicker(renewInterval)
		defer ticker.Stop()

		for {
			select {
			case <-workCtx.Done():
				return
			case <-ticker.C:
				renewCtx, renewCancel := context.WithTimeout(workCtx, 20*time.Second)
				_, renewErr := client.HeartbeatMonitoring(renewCtx, r.Record.Credential, run.ID)
				renewCancel()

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

	result, executeErr := executor.Execute(workCtx, run)
	workCancel()
	<-renewDone

	select {
	case leaseErr := <-leaseLost:
		r.Log.Warn("SP Fast monitoring lease was lost; discarding probe result", "run", run.ID, "error", leaseErr)
		return time.Minute
	default:
	}

	if ctx.Err() != nil {
		return time.Minute
	}

	if executeErr != nil {
		result.Status = "FAILED"
		result.ErrorCode = "PROBE_FAILED"
		result.Error = executeErr.Error()
		result.ObservedAt = time.Now().UTC().Format(time.RFC3339)
	}

	submitCtx, submitCancel := context.WithTimeout(ctx, 30*time.Second)
	_, err = client.SubmitMonitoringResult(submitCtx, r.Record.Credential, run.ID, result)
	submitCancel()
	if err != nil {
		r.Log.Warn("could not submit the SP Fast monitoring result", "run", run.ID, "error", err)
		return time.Minute
	}

	r.Log.Info("SP Fast monitoring result submitted", "run", run.ID, "status", result.Status)
	return 5 * time.Second
}

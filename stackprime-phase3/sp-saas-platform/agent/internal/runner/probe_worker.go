package runner

import (
	"context"
	"fmt"
	"log"
	"time"

	"stackprime/agent/internal/api"
	"stackprime/agent/internal/store"
)

type ProbeMonitoringClient interface {
	ClaimMonitoring(ctx context.Context, kind api.ProbeKind, credential string) (*api.ProbeClaimResponse, error)
	HeartbeatMonitoring(ctx context.Context, kind api.ProbeKind, credential, runID string) (*api.ProbeLeaseResponse, error)
	SubmitMonitoringResult(ctx context.Context, kind api.ProbeKind, credential, runID string, result api.ProbeResultRequest) (*api.ProbeResultResponse, error)
}

type ProbeWorker struct {
	client   ProbeMonitoringClient
	record   store.ProbeRecord
	kind     api.ProbeKind
	executor MonitoringExecutor
	poll     time.Duration
	renew    time.Duration
}

func NewProbeWorker(client ProbeMonitoringClient, record store.ProbeRecord, executor MonitoringExecutor) (*ProbeWorker, error) {
	if client == nil {
		return nil, fmt.Errorf("probe API client is required")
	}
	if executor == nil {
		return nil, fmt.Errorf("monitoring executor is required")
	}
	if err := record.Validate(); err != nil {
		return nil, fmt.Errorf("invalid probe configuration: %w", err)
	}

	return &ProbeWorker{
		client:   client,
		record:   record,
		kind:     api.ProbeKind(record.Kind),
		executor: executor,
		poll:     10 * time.Second,
		renew:    60 * time.Second,
	}, nil
}

func (w *ProbeWorker) Run(ctx context.Context) error {
	for {
		if err := ctx.Err(); err != nil {
			return err
		}

		claim, err := w.client.ClaimMonitoring(ctx, w.kind, w.record.Credential)
		if err != nil {
			log.Printf("%s probe claim failed: %v", w.kind, err)
			if !waitProbe(ctx, 5*time.Second) {
				return ctx.Err()
			}
			continue
		}

		if claim == nil || claim.Run == nil {
			if !waitProbe(ctx, w.poll) {
				return ctx.Err()
			}
			continue
		}

		w.executeClaimed(ctx, claim.Run)
	}
}

func (w *ProbeWorker) executeClaimed(ctx context.Context, run *api.MonitoringRun) {
	if run == nil || run.ID == "" {
		log.Printf("%s probe received an invalid monitoring run", w.kind)
		return
	}

	if ctx.Err() != nil {
		return
	}
	execCtx, cancelExecution := context.WithCancel(ctx)
	leaseLost := make(chan error, 1)
	renewDone := make(chan struct{})

	go func() {
		defer close(renewDone)
		ticker := time.NewTicker(w.renew)
		defer ticker.Stop()

		for {
			select {
			case <-execCtx.Done():
				return
			case <-ticker.C:
				_, err := w.client.HeartbeatMonitoring(
					execCtx, w.kind, w.record.Credential, run.ID,
				)
				if err != nil {
					select {
					case leaseLost <- err:
					default:
					}
					cancelExecution()
					return
				}
			}
		}
	}()

	result, executionErr := w.executor.Execute(execCtx, run)

	cancelExecution()
	<-renewDone

	select {
	case err := <-leaseLost:
		log.Printf("%s probe lease lost for run %s; result discarded: %v", w.kind, run.ID, err)
		return
	default:
	}

	if ctx.Err() != nil {
		return
	}

	if executionErr != nil {
		result.Status = "FAILED"
		result.Error = executionErr.Error()
		if result.ErrorCode == "" {
			result.ErrorCode = "PROBE_EXECUTION_FAILED"
		}
	}

	if result.Status != "SUCCEEDED" && result.Status != "FAILED" {
		result.Status = "FAILED"
		if result.Error == "" {
			result.Error = "Monitoring executor returned an invalid result status"
		}
	}

	observedAt := result.ObservedAt
	if observedAt == "" {
		observedAt = time.Now().UTC().Format(time.RFC3339Nano)
	}

	request := api.ProbeResultRequest{
		Status:          result.Status,
		LatencyMs:       result.LatencyMs,
		JitterMs:        result.JitterMs,
		PacketLossPct:   result.PacketLossPct,
		AvailabilityPct: result.AvailabilityPct,
		ErrorCode:       result.ErrorCode,
		Error:           result.Error,
		ObservedAt:      observedAt,
	}

	// The existing network executor does not yet measure throughput.
	// DownloadMbps and UploadMbps remain unset rather than fabricated.

	if _, err := w.client.SubmitMonitoringResult(
		ctx, w.kind, w.record.Credential, run.ID, request,
	); err != nil {
		log.Printf("%s probe result submission failed for run %s: %v", w.kind, run.ID, err)
	}
}

func waitProbe(ctx context.Context, duration time.Duration) bool {
	timer := time.NewTimer(duration)
	defer timer.Stop()

	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

package runner

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"stackprime/agent/internal/api"
	"stackprime/agent/internal/store"
)

type probeFakeClient struct {
	mu            sync.Mutex
	run           *api.MonitoringRun
	claims        int
	heartbeats    int
	submissions   int
	result        api.ProbeResultRequest
	heartbeatErr  error
	heartbeatSeen chan struct{}
}

func (f *probeFakeClient) ClaimMonitoring(
	_ context.Context,
	_ api.ProbeKind,
	_ string,
) (*api.ProbeClaimResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.claims++
	return &api.ProbeClaimResponse{Run: f.run}, nil
}

func (f *probeFakeClient) HeartbeatMonitoring(
	_ context.Context,
	_ api.ProbeKind,
	_ string,
	_ string,
) (*api.ProbeLeaseResponse, error) {
	f.mu.Lock()
	f.heartbeats++
	err := f.heartbeatErr
	seen := f.heartbeatSeen
	f.mu.Unlock()

	if seen != nil {
		select {
		case seen <- struct{}{}:
		default:
		}
	}

	if err != nil {
		return nil, err
	}

	return &api.ProbeLeaseResponse{
		Status:         "RUNNING",
		LeaseExpiresAt: time.Now().Add(5 * time.Minute),
	}, nil
}

func (f *probeFakeClient) SubmitMonitoringResult(
	_ context.Context,
	_ api.ProbeKind,
	_ string,
	_ string,
	result api.ProbeResultRequest,
) (*api.ProbeResultResponse, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.submissions++
	f.result = result
	return &api.ProbeResultResponse{Status: result.Status}, nil
}

type probeExecutorFunc func(
	context.Context,
	*api.MonitoringRun,
) (api.MonitoringResultRequest, error)

func (f probeExecutorFunc) Execute(
	ctx context.Context,
	run *api.MonitoringRun,
) (api.MonitoringResultRequest, error) {
	return f(ctx, run)
}

func newProbeTestWorker(
	t *testing.T,
	client *probeFakeClient,
	executor MonitoringExecutor,
) *ProbeWorker {
	t.Helper()

	record := store.ProbeRecord{
		Server:       "https://app.stackprimeconsulting.com.ng",
		Kind:         store.RegionalProbe,
		Credential:   "probe-id.probe-secret",
		ConfiguredAt: time.Now().UTC(),
	}

	worker, err := NewProbeWorker(client, record, executor)
	if err != nil {
		t.Fatalf("NewProbeWorker: %v", err)
	}
	return worker
}

func TestProbeWorkerExecutesAndSubmitsSuccessfulResult(t *testing.T) {
	client := &probeFakeClient{run: monitoringTestRun()}

	executor := probeExecutorFunc(func(
		context.Context,
		*api.MonitoringRun,
	) (api.MonitoringResultRequest, error) {
		return api.MonitoringResultRequest{
			Status:          "SUCCEEDED",
			LatencyMs:       18.5,
			AvailabilityPct: 100,
		}, nil
	})

	worker := newProbeTestWorker(t, client, executor)
	worker.executeClaimed(context.Background(), client.run)

	client.mu.Lock()
	defer client.mu.Unlock()

	if client.submissions != 1 {
		t.Fatalf("submissions = %d, want 1", client.submissions)
	}
	if client.result.Status != "SUCCEEDED" {
		t.Fatalf("status = %q, want SUCCEEDED", client.result.Status)
	}
	if client.result.LatencyMs != 18.5 {
		t.Fatalf("latency = %v, want 18.5", client.result.LatencyMs)
	}
	if client.result.ObservedAt == "" {
		t.Fatal("observedAt was not populated")
	}
}

func TestProbeWorkerSubmitsFailedExecution(t *testing.T) {
	client := &probeFakeClient{run: monitoringTestRun()}

	executor := probeExecutorFunc(func(
		context.Context,
		*api.MonitoringRun,
	) (api.MonitoringResultRequest, error) {
		return api.MonitoringResultRequest{}, errors.New("target unavailable")
	})

	worker := newProbeTestWorker(t, client, executor)
	worker.executeClaimed(context.Background(), client.run)

	client.mu.Lock()
	defer client.mu.Unlock()

	if client.submissions != 1 {
		t.Fatalf("submissions = %d, want 1", client.submissions)
	}
	if client.result.Status != "FAILED" {
		t.Fatalf("status = %q, want FAILED", client.result.Status)
	}
	if client.result.Error != "target unavailable" {
		t.Fatalf("error = %q", client.result.Error)
	}
	if client.result.ErrorCode != "PROBE_EXECUTION_FAILED" {
		t.Fatalf("errorCode = %q", client.result.ErrorCode)
	}
}

func TestProbeWorkerDiscardsResultAfterLeaseLoss(t *testing.T) {
	client := &probeFakeClient{
		run:           monitoringTestRun(),
		heartbeatErr:  errors.New("lease lost"),
		heartbeatSeen: make(chan struct{}, 1),
	}

	executor := probeExecutorFunc(func(
		ctx context.Context,
		_ *api.MonitoringRun,
	) (api.MonitoringResultRequest, error) {
		<-ctx.Done()
		return api.MonitoringResultRequest{
			Status: "SUCCEEDED",
		}, ctx.Err()
	})

	worker := newProbeTestWorker(t, client, executor)
	worker.renew = 5 * time.Millisecond

	worker.executeClaimed(context.Background(), client.run)

	client.mu.Lock()
	defer client.mu.Unlock()

	if client.heartbeats == 0 {
		t.Fatal("expected a lease renewal attempt")
	}
	if client.submissions != 0 {
		t.Fatalf("submitted %d results after lease loss; want 0", client.submissions)
	}
}

func TestProbeWorkerDoesNotSubmitAfterParentCancellation(t *testing.T) {
	client := &probeFakeClient{run: monitoringTestRun()}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	executor := probeExecutorFunc(func(
		context.Context,
		*api.MonitoringRun,
	) (api.MonitoringResultRequest, error) {
		t.Fatal("executor ran after parent cancellation")
		return api.MonitoringResultRequest{}, nil
	})

	worker := newProbeTestWorker(t, client, executor)
	worker.executeClaimed(ctx, client.run)

	client.mu.Lock()
	defer client.mu.Unlock()

	if client.submissions != 0 {
		t.Fatalf("submitted %d results after cancellation; want 0", client.submissions)
	}
}

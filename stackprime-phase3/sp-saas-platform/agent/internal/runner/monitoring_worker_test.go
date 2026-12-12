package runner

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"stackprime/agent/internal/api"
	"stackprime/agent/internal/store"
)

type monitoringFakeClient struct {
	run          *api.MonitoringRun
	heartbeat    int
	failRenewal  bool
	submitted    int
	submittedRes api.MonitoringResultRequest
}

func (f *monitoringFakeClient) Heartbeat(context.Context, string, api.HeartbeatRequest) (*api.HeartbeatResponse, error) {
	return &api.HeartbeatResponse{Status: "ok"}, nil
}

func (f *monitoringFakeClient) ClaimMonitoring(context.Context, string) (*api.MonitoringClaimResponse, error) {
	return &api.MonitoringClaimResponse{Run: f.run}, nil
}

func (f *monitoringFakeClient) HeartbeatMonitoring(context.Context, string, string) (*api.MonitoringLeaseResponse, error) {
	f.heartbeat++
	if f.failRenewal && f.heartbeat >= 2 {
		return nil, errors.New("lease lost")
	}
	return &api.MonitoringLeaseResponse{Status: "RUNNING", LeaseExpiresAt: time.Now().Add(5 * time.Minute)}, nil
}

func (f *monitoringFakeClient) SubmitMonitoringResult(_ context.Context, _ string, _ string, result api.MonitoringResultRequest) (*api.MonitoringResultResponse, error) {
	f.submitted++
	f.submittedRes = result
	return &api.MonitoringResultResponse{Status: result.Status}, nil
}

type monitoringExecutorFunc func(context.Context, *api.MonitoringRun) (api.MonitoringResultRequest, error)

func (f monitoringExecutorFunc) Execute(ctx context.Context, run *api.MonitoringRun) (api.MonitoringResultRequest, error) {
	return f(ctx, run)
}

func monitoringTestRun() *api.MonitoringRun {
	return &api.MonitoringRun{
		ID:     "run-test-1",
		Status: "CLAIMED",
		Assignment: api.MonitoringAssignment{
			ID: "assignment-test-1",
			Check: api.MonitoringCheck{
				ID:       "check-test-1",
				Protocol: "HTTP",
				Target: api.MonitoringTarget{
					ID:      "target-test-1",
					Address: "https://example.test",
				},
			},
		},
	}
}

func monitoringTestRunner(client *monitoringFakeClient, executor MonitoringExecutor) *Runner {
	return &Runner{
		Client:             client,
		Record:             store.Record{Credential: "device.secret", Product: "sp-fast"},
		Log:                slog.New(slog.NewTextHandler(io.Discard, nil)),
		MonitoringEnabled:  true,
		MonitoringExecutor: executor,
	}
}

func TestMonitoringWorkerClaimsExecutesAndSubmitsResult(t *testing.T) {
	client := &monitoringFakeClient{run: monitoringTestRun()}
	executor := monitoringExecutorFunc(func(context.Context, *api.MonitoringRun) (api.MonitoringResultRequest, error) {
		return api.MonitoringResultRequest{Status: "SUCCEEDED", LatencyMs: 12.5}, nil
	})

	r := monitoringTestRunner(client, executor)
	delay := r.runMonitoring(context.Background())

	if delay != 5*time.Second {
		t.Fatalf("next delay = %v, want 5s", delay)
	}
	if client.heartbeat != 1 {
		t.Fatalf("heartbeat calls = %d, want initial lease activation", client.heartbeat)
	}
	if client.submitted != 1 || client.submittedRes.Status != "SUCCEEDED" {
		t.Fatalf("result not submitted correctly: count=%d result=%+v", client.submitted, client.submittedRes)
	}
}

func TestMonitoringWorkerSubmitsFailedExecution(t *testing.T) {
	client := &monitoringFakeClient{run: monitoringTestRun()}
	executor := monitoringExecutorFunc(func(context.Context, *api.MonitoringRun) (api.MonitoringResultRequest, error) {
		return api.MonitoringResultRequest{}, errors.New("probe failed")
	})

	r := monitoringTestRunner(client, executor)
	r.runMonitoring(context.Background())

	if client.submitted != 1 {
		t.Fatalf("submitted %d results, want 1", client.submitted)
	}
	if client.submittedRes.Status != "FAILED" || client.submittedRes.ErrorCode != "PROBE_FAILED" {
		t.Fatalf("unexpected failed result: %+v", client.submittedRes)
	}
	if client.submittedRes.Error != "probe failed" || client.submittedRes.ObservedAt == "" {
		t.Fatalf("failure details missing: %+v", client.submittedRes)
	}
}

func TestMonitoringWorkerDiscardsResultAfterLeaseLoss(t *testing.T) {
	client := &monitoringFakeClient{
		run:         monitoringTestRun(),
		failRenewal: true,
	}
	executor := monitoringExecutorFunc(func(ctx context.Context, _ *api.MonitoringRun) (api.MonitoringResultRequest, error) {
		<-ctx.Done()
		return api.MonitoringResultRequest{Status: "SUCCEEDED"}, ctx.Err()
	})

	r := monitoringTestRunner(client, executor)
	r.MonitoringRenewInterval = time.Millisecond
	delay := r.runMonitoring(context.Background())

	if delay != time.Minute {
		t.Fatalf("next delay = %v, want 1m after lease loss", delay)
	}
	if client.heartbeat < 2 {
		t.Fatalf("heartbeat calls = %d, want initial activation and renewal", client.heartbeat)
	}
	if client.submitted != 0 {
		t.Fatalf("submitted %d results after lease loss; want 0", client.submitted)
	}
}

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
	"encoding/json"
	"os"
	"path/filepath"
)

type step struct {
	resp *api.HeartbeatResponse
	err  error
}

type fakeClient struct {
	steps []step
	i     int
}

func (f *fakeClient) Heartbeat(_ context.Context, _ string, _ api.HeartbeatRequest) (*api.HeartbeatResponse, error) {
	s := f.steps[f.i]
	f.i++
	return s.resp, s.err
}

type fakeProbe struct{ runs int }

func (p *fakeProbe) Name() string                { return "fake" }
func (p *fakeProbe) Run(_ context.Context) error { p.runs++; return nil }

// harness runs the loop through the scripted steps with no real waiting, then stops it.
func harness(t *testing.T, steps []step, probes ...Probe) (*Runner, *[]time.Duration, string) {
	t.Helper()
	dir := t.TempDir()
	rec := store.Record{Server: "https://x", DeviceID: "d1", Credential: "d1.secret", Product: "sp-fast"}
	data, err := json.Marshal(rec)
	if err != nil {
    	t.Fatal(err)
	}

	if err := os.WriteFile(filepath.Join(dir, "agent.json"), data, 0o600); err != nil {
 		t.Fatal(err)
	}
	waits := &[]time.Duration{}
	r := &Runner{
		Client: &fakeClient{steps: steps}, Record: rec, Dir: dir, Version: "1.0.0", Probes: probes,
		Log:    slog.New(slog.NewTextHandler(io.Discard, nil)),
		Jitter: func(d time.Duration) time.Duration { return d },
		Sleep: func(_ context.Context, d time.Duration) error {
			*waits = append(*waits, d)
			if len(*waits) >= len(steps) {
				return context.Canceled // the script is finished: stop the loop
			}
			return nil
		},
	}
	return r, waits, dir
}

func ok(interval int) *api.HeartbeatResponse { return &api.HeartbeatResponse{Status: "ok", IntervalSeconds: interval} }

func TestRunsItsChecksWhenAllowedAndWaitsTheRequestedInterval(t *testing.T) {
	p := &fakeProbe{}
	r, waits, _ := harness(t, []step{{resp: ok(120)}}, p)
	if err := r.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	if p.runs != 1 {
		t.Errorf("probe ran %d times, want 1", p.runs)
	}
	if (*waits)[0] != 120*time.Second {
		t.Errorf("waited %v, want 2m", (*waits)[0])
	}
}

func TestDoesNothingWhenThePlanHasLapsed(t *testing.T) {
	p := &fakeProbe{}
	r, waits, _ := harness(t, []step{{resp: &api.HeartbeatResponse{Status: "suspended", Reason: "no_active_plan", IntervalSeconds: 3600}}}, p)
	if err := r.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	if p.runs != 0 {
		t.Errorf("a suspended agent must not run checks")
	}
	if (*waits)[0] != time.Hour {
		t.Errorf("waited %v, want 1h", (*waits)[0])
	}
}

func TestPausesWhenThisVersionIsTooOld(t *testing.T) {
	p := &fakeProbe{}
	min := "1.1.0"
	r, _, _ := harness(t, []step{{resp: &api.HeartbeatResponse{Status: "ok", IntervalSeconds: 300, UpdateRequired: true, UpdateAvailable: true, MinSupportedVersion: &min}}}, p)
	if err := r.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	if p.runs != 0 {
		t.Errorf("an agent that must update must not run checks")
	}
}

func TestStopsAndForgetsItsCredentialWhenRemoved(t *testing.T) {
	r, _, dir := harness(t, []step{{err: api.ErrRevoked}})
	err := r.Run(context.Background())
	if !errors.Is(err, api.ErrRevoked) {
		t.Fatalf("expected ErrRevoked, got %v", err)
	}
	if _, err := store.Load(dir); !errors.Is(err, store.ErrNotEnrolled) {
		t.Errorf("the credential should have been deleted, got %v", err)
	}
}

func TestBacksOffWhileThePlatformIsUnreachableThenRecovers(t *testing.T) {
	boom := errors.New("network down")
	r, waits, _ := harness(t, []step{{err: boom}, {err: boom}, {err: boom}, {resp: ok(300)}, {err: boom}})
	if err := r.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	want := []time.Duration{30 * time.Second, time.Minute, 2 * time.Minute, 300 * time.Second, 30 * time.Second}
	for i, w := range want {
		if (*waits)[i] != w {
			t.Errorf("wait %d = %v, want %v", i, (*waits)[i], w)
		}
	}
}

func TestGivesUpWhenTheCredentialIsKeptBeingRefused(t *testing.T) {
	denied := &api.Error{Status: 401, Code: "UNAUTHENTICATED", Message: "no"}
	steps := make([]step, 6)
	for i := range steps {
		steps[i] = step{err: denied}
	}
	r, _, _ := harness(t, steps)
	r.Sleep = func(context.Context, time.Duration) error { return nil }
	if err := r.Run(context.Background()); !errors.Is(err, ErrRejected) {
		t.Fatalf("expected ErrRejected, got %v", err)
	}
}

func TestBackoffIsCappedAtFifteenMinutes(t *testing.T) {
	if got := Backoff(1); got != 30*time.Second {
		t.Errorf("Backoff(1) = %v", got)
	}
	if got := Backoff(50); got != 15*time.Minute {
		t.Errorf("Backoff(50) = %v, want 15m", got)
	}
}

func TestIntervalsFromThePlatformAreKeptWithinSaneLimits(t *testing.T) {
	r, waits, _ := harness(t, []step{{resp: ok(5)}, {resp: ok(99999)}})
	if err := r.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	if (*waits)[0] != time.Minute || (*waits)[1] != time.Hour {
		t.Errorf("waits = %v, want [1m 1h]", *waits)
	}
}

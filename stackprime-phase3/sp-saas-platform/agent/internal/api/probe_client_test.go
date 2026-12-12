package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestProbeClientUsesSeparateAuthorizationAndRoutes(t *testing.T) {
	requests := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests++
		if r.Header.Get("Authorization") != "RegionalProbe regional-id.secret" {
			t.Errorf("unexpected authorization header")
		}
		switch r.URL.Path {
		case "/v1/probe/monitoring/claim":
			_ = json.NewEncoder(w).Encode(ProbeClaimResponse{})
		case "/v1/probe/monitoring/run-1/heartbeat":
			_ = json.NewEncoder(w).Encode(ProbeLeaseResponse{Status: "RUNNING"})
		case "/v1/probe/monitoring/run-1/results":
			_ = json.NewEncoder(w).Encode(ProbeResultResponse{Status: "SUCCEEDED"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	client, err := NewProbeClient(server.URL, "test-agent")
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if _, err := client.ClaimMonitoring(ctx, RegionalProbe, "regional-id.secret"); err != nil {
		t.Fatal(err)
	}
	if _, err := client.HeartbeatMonitoring(ctx, RegionalProbe, "regional-id.secret", "run-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := client.SubmitMonitoringResult(ctx, RegionalProbe, "regional-id.secret", "run-1", ProbeResultRequest{Status: "SUCCEEDED"}); err != nil {
		t.Fatal(err)
	}
	if requests != 3 {
		t.Fatalf("requests = %d, want 3", requests)
	}
}

func TestProbeClientUsesPrivateProbeAuthorization(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Authorization"); got != "PrivateProbe private-id.secret" {
			t.Errorf("unexpected authorization header")
		}
		_ = json.NewEncoder(w).Encode(ProbeClaimResponse{})
	}))
	defer server.Close()

	client, err := NewProbeClient(server.URL, "test-agent")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.ClaimMonitoring(context.Background(), PrivateProbe, "private-id.secret"); err != nil {
		t.Fatal(err)
	}
}

func TestProbeClientRejectsMalformedCredentials(t *testing.T) {
	client, err := NewProbeClient("https://app.example", "test-agent")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.ClaimMonitoring(context.Background(), RegionalProbe, "not-a-credential"); err == nil {
		t.Fatal("malformed credential was accepted")
	}
}

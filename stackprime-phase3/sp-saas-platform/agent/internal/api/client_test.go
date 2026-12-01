package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEnrolSendsTheRequestAndParsesTheAnswer(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/agent/enrol" {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		if r.Header.Get("Authorization") != "" {
			t.Errorf("enrolment must not send a credential")
		}
		var got EnrolRequest
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		if got.Token != "spe_abc" || got.Platform != "windows" || got.Arch != "x64" || got.Hostname != "pc-01" {
			t.Errorf("unexpected body: %+v", got)
		}
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"deviceId":"d1","credential":"d1.secret","heartbeatIntervalSeconds":300}`))
	}))
	defer srv.Close()

	res, err := New(srv.URL+"/", "test/1.0").Enrol(context.Background(), EnrolRequest{Token: "spe_abc", Hostname: "pc-01", Platform: "windows", Arch: "x64", AgentVersion: "1.0.0"})
	if err != nil {
		t.Fatal(err)
	}
	if res.DeviceID != "d1" || res.Credential != "d1.secret" {
		t.Errorf("unexpected answer: %+v", res)
	}
}

func TestHeartbeatSendsTheDeviceCredential(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Authorization"); got != "Device d1.secret" {
			t.Errorf("Authorization = %q", got)
		}
		if got := r.Header.Get("User-Agent"); got != "test/1.0" {
			t.Errorf("User-Agent = %q", got)
		}
		_, _ = w.Write([]byte(`{"status":"ok","intervalSeconds":300,"latestVersion":"1.2.0","minSupportedVersion":null,"updateAvailable":true,"updateRequired":false}`))
	}))
	defer srv.Close()

	res, err := New(srv.URL, "test/1.0").Heartbeat(context.Background(), "d1.secret", HeartbeatRequest{AgentVersion: "1.0.0"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != "ok" || !res.UpdateAvailable || res.UpdateRequired || res.LatestVersion == nil || *res.LatestVersion != "1.2.0" || res.MinSupportedVersion != nil {
		t.Errorf("unexpected answer: %+v", res)
	}
}

func TestErrorAnswersBecomeTypedErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusConflict)
		_, _ = w.Write([]byte(`{"code":"ENDPOINT_LIMIT_REACHED","message":"Your plan allows 5 devices and all of them are in use."}`))
	}))
	defer srv.Close()

	_, err := New(srv.URL, "t").Enrol(context.Background(), EnrolRequest{})
	var apiErr *Error
	if !errors.As(err, &apiErr) {
		t.Fatalf("expected *Error, got %T: %v", err, err)
	}
	if apiErr.Status != 409 || apiErr.Code != "ENDPOINT_LIMIT_REACHED" || !strings.Contains(apiErr.Message, "5 devices") {
		t.Errorf("unexpected error: %+v", apiErr)
	}
}

func TestARemovedDeviceIsRecognised(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"code":"DEVICE_REVOKED","message":"This device was removed."}`))
	}))
	defer srv.Close()

	_, err := New(srv.URL, "t").Heartbeat(context.Background(), "d1.s", HeartbeatRequest{AgentVersion: "1.0.0"})
	if !errors.Is(err, ErrRevoked) {
		t.Fatalf("expected ErrRevoked, got %v", err)
	}
}

func TestAnUnreachableServerIsReportedPlainly(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close() // nothing is listening any more

	_, err := New(url, "t").Heartbeat(context.Background(), "d1.s", HeartbeatRequest{AgentVersion: "1.0.0"})
	if err == nil || !strings.Contains(err.Error(), "could not reach") {
		t.Fatalf("unexpected error: %v", err)
	}
}

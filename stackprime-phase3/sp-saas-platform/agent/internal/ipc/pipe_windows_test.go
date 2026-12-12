//go:build windows

package ipc

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

func TestStatusPipeNameForProduct(t *testing.T) {
	tests := []struct {
		product string
		want    string
	}{
		{product: "sp-vas", want: statusPipeName},
		{product: "sp-fast", want: spFastStatusPipeName},
	}

	for _, tt := range tests {
		t.Run(tt.product, func(t *testing.T) {
			got, err := pipeNameForProduct(tt.product)
			if err != nil {
				t.Fatalf("pipeNameForProduct(%q): %v", tt.product, err)
			}
			if got != tt.want {
				t.Fatalf("got %q, want %q", got, tt.want)
			}
		})
	}

	if _, err := pipeNameForProduct("unknown"); err == nil {
		t.Fatal("expected unsupported product error")
	}
}
func TestStatusPipeRuntimeRoundTrip(t *testing.T) {
	expected := Snapshot{
		Product:        "sp-vas",
		DeviceID:       "ipc-test-device",
		Version:        "1.0.0-test",
		Server:         "https://example.invalid",
		Enrolled:       true,
		Connection:     "online",
		PlatformStatus: "ok",
		LastHeartbeat:  "2026-11-26T12:00:00Z",
	}

	store := NewStore(expected)
	testPipeName := statusPipeName + "-test-" + time.Now().Format("150405.000000000")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	serverDone := make(chan error, 1)
	go func() {
		serverDone <- serveWithPipeName(ctx, store, testPipeName)
	}()

	name, err := windows.UTF16PtrFromString(testPipeName)
	if err != nil {
		t.Fatal(err)
	}

	var pipe windows.Handle
	deadline := time.Now().Add(5 * time.Second)

	for {
		pipe, err = windows.CreateFile(
			name,
			windows.GENERIC_READ|windows.GENERIC_WRITE,
			0,
			nil,
			windows.OPEN_EXISTING,
			windows.FILE_ATTRIBUTE_NORMAL,
			0,
		)

		if err == nil {
			break
		}

		if time.Now().After(deadline) {
			cancel()
			t.Fatalf("could not connect to status pipe within 5 seconds: %v", err)
		}

		time.Sleep(25 * time.Millisecond)
	}
	defer windows.CloseHandle(pipe)

	request := []byte("status")
	var written uint32
	if err := windows.WriteFile(pipe, request, &written, nil); err != nil {
		t.Fatalf("write status request: %v", err)
	}
	if written != uint32(len(request)) {
		t.Fatalf("incomplete request: wrote %d of %d bytes", written, len(request))
	}

	buffer := make([]byte, 8192)
	var read uint32
	if err := windows.ReadFile(pipe, buffer, &read, nil); err != nil {
		t.Fatalf("read status response: %v", err)
	}
	if read == 0 {
		t.Fatal("agent returned an empty status response")
	}

	var actual Snapshot
	if err := json.Unmarshal(buffer[:read], &actual); err != nil {
		t.Fatalf("decode status response: %v", err)
	}

	if actual != expected {
		t.Fatalf("status mismatch:\nexpected: %#v\nactual:   %#v", expected, actual)
	}

	cancel()

	select {
	case err := <-serverDone:
		if err != nil {
			t.Fatalf("status server shutdown failed: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("status server did not stop after context cancellation")
	}
}

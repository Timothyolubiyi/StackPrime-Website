package runner

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"stackprime/agent/internal/api"
)

type MonitoringExecutor interface {
	Execute(ctx context.Context, run *api.MonitoringRun) (api.MonitoringResultRequest, error)
}

type NetworkMonitoringExecutor struct{}

func NewNetworkMonitoringExecutor() *NetworkMonitoringExecutor {
	return &NetworkMonitoringExecutor{}
}

func (e *NetworkMonitoringExecutor) Execute(ctx context.Context, run *api.MonitoringRun) (api.MonitoringResultRequest, error) {
	if run == nil {
		return api.MonitoringResultRequest{}, fmt.Errorf("monitoring run is missing")
	}

	check := run.Assignment.Check
	target := check.Target
	address := strings.TrimSpace(target.Address)
	if address == "" {
		return api.MonitoringResultRequest{}, fmt.Errorf("monitoring target address is empty")
	}

	timeout := time.Duration(check.TimeoutMs) * time.Millisecond
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	workCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	started := time.Now()
	var probeErr error

	switch strings.ToUpper(check.Protocol) {
	case "HTTP", "HTTPS":
		probeErr = checkHTTP(workCtx, address, check.Protocol, check.Config)
	case "TCP":
		probeErr = checkTCP(workCtx, address)
	case "DNS":
		_, probeErr = net.DefaultResolver.LookupHost(workCtx, address)
	case "ICMP":
		probeErr = checkICMP(workCtx, address)
	default:
		probeErr = fmt.Errorf("unsupported monitoring protocol: %s", check.Protocol)
	}

	latency := float64(time.Since(started).Microseconds()) / 1000
	result := api.MonitoringResultRequest{
		LatencyMs:       latency,
		AvailabilityPct: 100,
		ObservedAt:      time.Now().UTC().Format(time.RFC3339Nano),
	}

	if probeErr != nil {
		result.Status = "FAILED"
		result.AvailabilityPct = 0
		result.ErrorCode = monitoringErrorCode(probeErr)
		result.Error = probeErr.Error()
	} else {
		result.Status = "SUCCEEDED"
	}

	return result, nil
}

func checkHTTP(ctx context.Context, address, protocol string, raw json.RawMessage) error {
	if !strings.Contains(address, "://") {
		address = strings.ToLower(protocol) + "://" + address
	}
	u, err := url.Parse(address)
	if err != nil || u.Host == "" {
		return fmt.Errorf("invalid HTTP monitoring URL")
	}

	method := "GET"
	expectedStatus := 0
	var config struct {
		Method         string `json:"method"`
		ExpectedStatus int    `json:"expectedStatus"`
	}
	_ = json.Unmarshal(raw, &config)
	if strings.TrimSpace(config.Method) != "" {
		method = strings.ToUpper(strings.TrimSpace(config.Method))
	}
	expectedStatus = config.ExpectedStatus

	req, err := http.NewRequestWithContext(ctx, method, u.String(), nil)
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: time.Until(deadline(ctx))}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if expectedStatus > 0 && resp.StatusCode != expectedStatus {
		return fmt.Errorf("HTTP status %d; expected %d", resp.StatusCode, expectedStatus)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 400 {
		return fmt.Errorf("HTTP endpoint returned status %d", resp.StatusCode)
	}
	return nil
}

func checkTCP(ctx context.Context, address string) error {
	d := net.Dialer{}
	conn, err := d.DialContext(ctx, "tcp", address)
	if err != nil {
		return err
	}
	return conn.Close()
}

func checkICMP(ctx context.Context, address string) error {
	if strings.HasPrefix(address, "-") || strings.ContainsAny(address, " \t\r\n") {
		return fmt.Errorf("invalid ICMP target")
	}
	var args []string
	if runtime.GOOS == "windows" {
		args = []string{"-n", "1", address}
	} else {
		args = []string{"-c", "1", address}
	}
	output, err := exec.CommandContext(ctx, "ping", args...).CombinedOutput()
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		message := strings.TrimSpace(string(output))
		if message == "" {
			return err
		}
		return fmt.Errorf("ICMP probe failed: %s", message)
	}
	return nil
}

func deadline(ctx context.Context) time.Time {
	if value, ok := ctx.Deadline(); ok {
		return value
	}
	return time.Now().Add(5 * time.Second)
}

func monitoringErrorCode(err error) string {
	if err == nil {
		return ""
	}
	if ctxErr := err.Error(); strings.Contains(strings.ToLower(ctxErr), "deadline exceeded") {
		return "TIMEOUT"
	}
	return "PROBE_FAILED"
}

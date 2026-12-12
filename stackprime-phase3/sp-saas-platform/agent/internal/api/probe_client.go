package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type ProbeKind string

const (
	RegionalProbe ProbeKind = "REGIONAL"
	PrivateProbe  ProbeKind = "PRIVATE"
)

type ProbeClient struct {
	server     string
	userAgent  string
	httpClient *http.Client
}

func NewProbeClient(server, userAgent string) (*ProbeClient, error) {
	u, err := url.Parse(strings.TrimSpace(server))
	if err != nil || u.Host == "" || (u.Scheme != "https" && !(u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"))) {
		return nil, errors.New("Probe server must use HTTPS (HTTP is allowed only for localhost)")
	}
	return &ProbeClient{
		server:    strings.TrimRight(u.String(), "/"),
		userAgent: userAgent,
		httpClient: &http.Client{
			Timeout: 30 * time.Second,
		},
	}, nil
}

func (c *ProbeClient) authorization(kind ProbeKind, credential string) (string, error) {
	credential = strings.TrimSpace(credential)
	if kind != RegionalProbe && kind != PrivateProbe {
		return "", errors.New("invalid Probe kind")
	}
	parts := strings.Split(credential, ".")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" || strings.ContainsAny(credential, " \t\r\n") {
		return "", errors.New("Probe credential must have the format ID.SECRET")
	}
	prefix := ""
	switch kind {
	case RegionalProbe:
		prefix = "RegionalProbe "
	case PrivateProbe:
		prefix = "PrivateProbe "
	}
	return prefix + credential, nil
}

func (c *ProbeClient) post(ctx context.Context, path, authorization string, input, output any) error {
	body, err := json.Marshal(input)
	if err != nil {
		return fmt.Errorf("encode Probe request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.server+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", authorization)
	if c.userAgent != "" {
		req.Header.Set("User-Agent", c.userAgent)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("Probe API request failed: %w", err)
	}
	defer resp.Body.Close()

	data, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("read Probe API response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		message := strings.TrimSpace(string(data))
		if len(message) > 1000 {
			message = message[:1000]
		}
		return fmt.Errorf("Probe API returned HTTP %d: %s", resp.StatusCode, message)
	}
	if output == nil {
		return nil
	}
	if err := json.Unmarshal(data, output); err != nil {
		return fmt.Errorf("decode Probe API response: %w", err)
	}
	return nil
}

type ProbeClaimResponse struct {
	Run *MonitoringRun `json:"run"`
}

type ProbeLeaseResponse struct {
	Status         string    `json:"status"`
	LeaseExpiresAt time.Time `json:"leaseExpiresAt"`
}

type ProbeResultRequest struct {
	Status          string  `json:"status"`
	LatencyMs       float64 `json:"latencyMs,omitempty"`
	JitterMs        float64 `json:"jitterMs,omitempty"`
	PacketLossPct   float64 `json:"packetLossPct,omitempty"`
	AvailabilityPct float64 `json:"availabilityPct,omitempty"`
	DownloadMbps    float64 `json:"downloadMbps,omitempty"`
	UploadMbps      float64 `json:"uploadMbps,omitempty"`
	ErrorCode       string  `json:"errorCode,omitempty"`
	Error           string  `json:"error,omitempty"`
	ObservedAt      string  `json:"observedAt,omitempty"`
}

type ProbeResultResponse struct {
	Status string `json:"status"`
}

func (c *ProbeClient) ClaimMonitoring(ctx context.Context, kind ProbeKind, credential string) (*ProbeClaimResponse, error) {
	auth, err := c.authorization(kind, credential)
	if err != nil {
		return nil, err
	}
	var result ProbeClaimResponse
	if err := c.post(ctx, "/v1/probe/monitoring/claim", auth, struct{}{}, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

func (c *ProbeClient) HeartbeatMonitoring(ctx context.Context, kind ProbeKind, credential, runID string) (*ProbeLeaseResponse, error) {
	auth, err := c.authorization(kind, credential)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(runID) == "" {
		return nil, errors.New("run ID is required")
	}
	var result ProbeLeaseResponse
	path := "/v1/probe/monitoring/" + url.PathEscape(runID) + "/heartbeat"
	if err := c.post(ctx, path, auth, struct{}{}, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

func (c *ProbeClient) SubmitMonitoringResult(ctx context.Context, kind ProbeKind, credential, runID string, result ProbeResultRequest) (*ProbeResultResponse, error) {
	auth, err := c.authorization(kind, credential)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(runID) == "" {
		return nil, errors.New("run ID is required")
	}
	if result.Status != "SUCCEEDED" && result.Status != "FAILED" {
		return nil, errors.New("Probe result status must be SUCCEEDED or FAILED")
	}
	var response ProbeResultResponse
	path := "/v1/probe/monitoring/" + url.PathEscape(runID) + "/results"
	if err := c.post(ctx, path, auth, result, &response); err != nil {
		return nil, err
	}
	return &response, nil
}

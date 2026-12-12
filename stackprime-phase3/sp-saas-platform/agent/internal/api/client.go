// Package api talks to the StackPrime platform. It only ever calls two endpoints: enrol and heartbeat.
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

// ErrRevoked means the organisation removed this device. The agent must stop and forget its credential.
var ErrRevoked = errors.New("this device was removed from the organisation")

// Error is an error answer from the platform, such as "your plan allows 5 devices and all are in use".
type Error struct {
	Status  int
	Code    string
	Message string
}

func (e *Error) Error() string { return fmt.Sprintf("%s (HTTP %d, %s)", e.Message, e.Status, e.Code) }

type Client struct {
	BaseURL   string
	UserAgent string
	HTTP      *http.Client
}

func New(baseURL, userAgent string) *Client {
	return &Client{
		BaseURL:   strings.TrimRight(baseURL, "/"),
		UserAgent: userAgent,
		HTTP:      &http.Client{Timeout: 30 * time.Second},
	}
}

type EnrolRequest struct {
	Token        string `json:"token"`
	Hostname     string `json:"hostname"`
	Platform     string `json:"platform"`
	Arch         string `json:"arch"`
	AgentVersion string `json:"agentVersion"`
}

type EnrolResponse struct {
	DeviceID                string `json:"deviceId"`
	Credential              string `json:"credential"`
	HeartbeatIntervalSecond int    `json:"heartbeatIntervalSeconds"`
}

type HeartbeatRequest struct {
	AgentVersion string `json:"agentVersion"`
	Hostname     string `json:"hostname,omitempty"`
}

type HeartbeatResponse struct {
	Status              string  `json:"status"` // "ok" or "suspended"
	Reason              string  `json:"reason"`
	IntervalSeconds     int     `json:"intervalSeconds"`
	LatestVersion       *string `json:"latestVersion"`
	MinSupportedVersion *string `json:"minSupportedVersion"`
	UpdateAvailable     bool    `json:"updateAvailable"`
	UpdateRequired      bool    `json:"updateRequired"`
}

func (c *Client) Enrol(ctx context.Context, req EnrolRequest) (*EnrolResponse, error) {
	var out EnrolResponse
	if err := c.post(ctx, "/v1/agent/enrol", "", req, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) Heartbeat(ctx context.Context, credential string, req HeartbeatRequest) (*HeartbeatResponse, error) {
	var out HeartbeatResponse
	if err := c.post(ctx, "/v1/agent/heartbeat", "Device "+credential, req, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// AssessmentJob is work explicitly authorised by an organisation administrator.
type AssessmentJob struct {
	ID             string          `json:"id"`
	AssessmentID   string          `json:"assessmentId"`
	Profile        string          `json:"profile"`
	Scope          json.RawMessage `json:"scope"`
	Attempts       int             `json:"attempts"`
	LeaseExpiresAt time.Time       `json:"leaseExpiresAt"`
	LeaseSeconds   int             `json:"leaseSeconds"`
}

type AssessmentClaimResponse struct {
	Job              *AssessmentJob `json:"job"`
	PollAfterSeconds int            `json:"pollAfterSeconds"`
}

type AssessmentLeaseResponse struct {
	Status         string    `json:"status"`
	LeaseExpiresAt time.Time `json:"leaseExpiresAt"`
	LeaseSeconds   int       `json:"leaseSeconds"`
}

type AssessmentAssetResult struct {
	Kind       string          `json:"kind"`
	Identifier string          `json:"identifier"`
	Hostname   string          `json:"hostname,omitempty"`
	IPAddress  string          `json:"ipAddress,omitempty"`
	Metadata   json.RawMessage `json:"metadata,omitempty"`
}

type AssessmentFindingResult struct {
	Title       string          `json:"title"`
	Description string          `json:"description"`
	Severity    string          `json:"severity"`
	Validation  string          `json:"validation"`
	CVSSScore   *float64        `json:"cvssScore,omitempty"`
	CVE         string          `json:"cve,omitempty"`
	Evidence    json.RawMessage `json:"evidence,omitempty"`
	Remediation string          `json:"remediation,omitempty"`
	Asset       string          `json:"asset,omitempty"`
}

type AssessmentResultRequest struct {
	Status   string                    `json:"status"`
	Assets   []AssessmentAssetResult   `json:"assets"`
	Findings []AssessmentFindingResult `json:"findings"`
	Error    string                    `json:"error,omitempty"`
}

type AssessmentResultResponse struct {
	Status           string `json:"status"`
	AssessmentID     string `json:"assessmentId"`
	AssetsRecorded   int    `json:"assetsRecorded"`
	FindingsRecorded int    `json:"findingsRecorded"`
}

// ClaimAssessment claims one queued job for this authenticated device.
func (c *Client) ClaimAssessment(ctx context.Context, credential string) (*AssessmentClaimResponse, error) {
	var out AssessmentClaimResponse
	if err := c.post(ctx, "/v1/agent/assessments/claim", "Device "+credential, struct{}{}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// HeartbeatAssessment renews the lease for a job owned by this device.
func (c *Client) HeartbeatAssessment(ctx context.Context, credential, jobID string) (*AssessmentLeaseResponse, error) {
	var out AssessmentLeaseResponse
	path := "/v1/agent/assessments/" + url.PathEscape(jobID) + "/heartbeat"
	if err := c.post(ctx, path, "Device "+credential, struct{}{}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// SubmitAssessmentResult submits the completed result for a claimed job.
func (c *Client) SubmitAssessmentResult(ctx context.Context, credential, jobID string, result AssessmentResultRequest) (*AssessmentResultResponse, error) {
	var out AssessmentResultResponse
	path := "/v1/agent/assessments/" + url.PathEscape(jobID) + "/results"
	if err := c.post(ctx, path, "Device "+credential, result, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

type MonitoringTarget struct {
	ID      string          `json:"id"`
	Name    string          `json:"name"`
	Type    string          `json:"type"`
	Address string          `json:"address"`
	Config  json.RawMessage `json:"config"`
}

type MonitoringCheck struct {
	ID              string           `json:"id"`
	Protocol        string           `json:"protocol"`
	IntervalSeconds int              `json:"intervalSeconds"`
	TimeoutMs       int              `json:"timeoutMs"`
	Config          json.RawMessage  `json:"config"`
	Target          MonitoringTarget `json:"target"`
}

type MonitoringAssignment struct {
	ID    string          `json:"id"`
	Check MonitoringCheck `json:"check"`
}

type MonitoringRun struct {
	ID             string               `json:"id"`
	Status         string               `json:"status"`
	Attempts       int                  `json:"attempts"`
	LeaseExpiresAt *time.Time           `json:"leaseExpiresAt"`
	Assignment     MonitoringAssignment `json:"assignment"`
}

type MonitoringClaimResponse struct {
	Run *MonitoringRun `json:"run"`
}

type MonitoringLeaseResponse struct {
	Status         string    `json:"status"`
	LeaseExpiresAt time.Time `json:"leaseExpiresAt"`
}

type MonitoringResultRequest struct {
	Status          string  `json:"status"`
	LatencyMs       float64 `json:"latencyMs,omitempty"`
	JitterMs        float64 `json:"jitterMs,omitempty"`
	PacketLossPct   float64 `json:"packetLossPct,omitempty"`
	AvailabilityPct float64 `json:"availabilityPct,omitempty"`
	ErrorCode       string  `json:"errorCode,omitempty"`
	Error           string  `json:"error,omitempty"`
	ObservedAt      string  `json:"observedAt,omitempty"`
}

type MonitoringResultResponse struct {
	Status string `json:"status"`
}

func (c *Client) ClaimMonitoring(ctx context.Context, credential string) (*MonitoringClaimResponse, error) {
	var out MonitoringClaimResponse
	if err := c.post(ctx, "/v1/agent/monitoring/claim", "Device "+credential, struct{}{}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) HeartbeatMonitoring(ctx context.Context, credential, runID string) (*MonitoringLeaseResponse, error) {
	var out MonitoringLeaseResponse
	path := "/v1/agent/monitoring/" + url.PathEscape(runID) + "/heartbeat"
	if err := c.post(ctx, path, "Device "+credential, struct{}{}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (c *Client) SubmitMonitoringResult(ctx context.Context, credential, runID string, result MonitoringResultRequest) (*MonitoringResultResponse, error) {
	var out MonitoringResultResponse
	path := "/v1/agent/monitoring/" + url.PathEscape(runID) + "/results"
	if err := c.post(ctx, path, "Device "+credential, result, &out); err != nil {
		return nil, err
	}
	return &out, nil
}
func (c *Client) post(ctx context.Context, path, authorization string, in, out any) error {
	body, err := json.Marshal(in)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", c.UserAgent)
	if authorization != "" {
		req.Header.Set("Authorization", authorization)
	}

	res, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("could not reach the platform: %w", err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("could not read the platform's answer: %w", err)
	}

	if res.StatusCode >= 400 {
		var e struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		}
		_ = json.Unmarshal(data, &e)
		if e.Code == "DEVICE_REVOKED" {
			return ErrRevoked
		}
		msg := e.Message
		if msg == "" {
			msg = res.Status
		}
		return &Error{Status: res.StatusCode, Code: e.Code, Message: msg}
	}
	if err := json.Unmarshal(data, out); err != nil {
		return fmt.Errorf("the platform sent an answer this agent does not understand: %w", err)
	}
	return nil
}

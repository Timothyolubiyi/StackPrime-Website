package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

type PlatformService struct {
	mu          sync.RWMutex
	baseURL     string
	accessToken string
	client      *http.Client
}

func (s *PlatformService) Login(baseURL, email, password, totp string) (map[string]any, error) {
	base, err := normalizePlatformURL(baseURL)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(email) == "" || password == "" {
		return nil, errors.New("Enter your StackPrime account email and password.")
	}
	jar, err := cookiejar.New(nil)
	if err != nil {
		return nil, err
	}
	client := &http.Client{Timeout: 30 * time.Second, Jar: jar}
	body := map[string]any{"email": strings.TrimSpace(email), "password": password}
	if strings.TrimSpace(totp) != "" {
		body["totp"] = strings.TrimSpace(totp)
	}
	result, status, err := doJSON(client, http.MethodPost, base+"/v1/auth/login", base, "", body)
	if err != nil {
		return nil, fmt.Errorf("Could not connect to StackPrime: %w", err)
	}
	if status < 200 || status >= 300 {
		return nil, responseError(status, result)
	}
	token := stringValue(result["accessToken"])
	if token == "" {
		return nil, errors.New("Sign-in response did not contain an access token.")
	}
	s.mu.Lock()
	s.baseURL, s.accessToken, s.client = base, token, client
	s.mu.Unlock()
	return map[string]any{
		"authenticated": true,
		"baseURL": base,
		"user": result["user"],
		"mfaEnrolmentRequired": result["mfaEnrolmentRequired"],
	}, nil
}

func (s *PlatformService) Logout() map[string]any {
	_, _ = s.apiRequest(http.MethodPost, "/v1/auth/logout", map[string]any{}, false)
	s.mu.Lock()
	s.baseURL, s.accessToken, s.client = "", "", nil
	s.mu.Unlock()
	return map[string]any{"authenticated": false}
}

func (s *PlatformService) GetSession() map[string]any {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return map[string]any{
		"authenticated": s.baseURL != "" && s.accessToken != "",
		"baseURL": s.baseURL,
	}
}

func (s *PlatformService) GetWorkspace(slaTarget float64) (map[string]any, error) {
	if slaTarget <= 0 || slaTarget > 100 {
		slaTarget = 99.9
	}
	query := url.Values{}
	query.Set("targetAvailability", fmt.Sprintf("%.3f", slaTarget))
	query.Set("take", "200")
	endpoints := map[string]string{
		"targets":       "/v1/monitoring/targets",
		"measurements":  "/v1/monitoring/measurements?take=200",
		"reports":       "/v1/monitoring/reports",
		"alertPolicies": "/v1/monitoring/alerts/policies",
		"incidents":     "/v1/monitoring/incidents?take=100",
		"assignments":   "/v1/monitoring/assignments",
		"probes":        "/v1/monitoring/probes",
		"devices":       "/v1/devices",
		"downloads":     "/v1/downloads",
		"downloadsHistory": "/v1/downloads/history",
		"auditLogs":     "/v1/monitoring/audit-logs?take=100",
		"sla":           "/v1/monitoring/sla?" + query.Encode(),
	}
	workspace := make(map[string]any, len(endpoints))
	for key, endpoint := range endpoints {
		data, err := s.apiRequest(http.MethodGet, endpoint, nil, true)
		if err != nil {
			workspace[key] = map[string]any{"error": err.Error()}
		} else {
			workspace[key] = data
		}
	}
	return workspace, nil
}

func (s *PlatformService) CreateTarget(name, targetType, address string) (map[string]any, error) {
	return s.apiRequest(http.MethodPost, "/v1/monitoring/targets", map[string]any{
		"name": strings.TrimSpace(name),
		"type": strings.ToUpper(strings.TrimSpace(targetType)),
		"address": strings.TrimSpace(address),
	}, true)
}

func (s *PlatformService) CreateCheck(targetID, protocol string, intervalSeconds, timeoutMs int) (map[string]any, error) {
	if strings.TrimSpace(targetID) == "" {
		return nil, errors.New("Select a monitoring target.")
	}
	return s.apiRequest(http.MethodPost, "/v1/monitoring/targets/"+url.PathEscape(targetID)+"/checks", map[string]any{
		"protocol": strings.ToUpper(strings.TrimSpace(protocol)),
		"intervalSeconds": intervalSeconds,
		"timeoutMs": timeoutMs,
	}, true)
}

func (s *PlatformService) CreateDeviceEnrolmentToken(productSlug string) (map[string]any, error) {
	return s.apiRequest(http.MethodPost, "/v1/devices/enrol-tokens", map[string]any{"productSlug": productSlug}, true)
}

func (s *PlatformService) RevokeDevice(deviceID string) (map[string]any, error) {
	if strings.TrimSpace(deviceID) == "" {
		return nil, errors.New("Device ID is required.")
	}
	return s.apiRequest(http.MethodDelete, "/v1/devices/"+url.PathEscape(deviceID), nil, true)
}

func (s *PlatformService) CreateAlertPolicy(targetID, metric, operator string, threshold float64, durationSeconds int) (map[string]any, error) {
	body := map[string]any{
		"metric": strings.ToUpper(metric),
		"operator": strings.ToUpper(operator),
		"threshold": threshold,
		"durationSeconds": durationSeconds,
	}
	if strings.TrimSpace(targetID) != "" {
		body["targetId"] = strings.TrimSpace(targetID)
	}
	return s.apiRequest(http.MethodPost, "/v1/monitoring/alerts/policies", body, true)
}

func (s *PlatformService) SetAlertPolicyEnabled(policyID string, enabled bool) (map[string]any, error) {
	if strings.TrimSpace(policyID) == "" {
		return nil, errors.New("Alert policy ID is required.")
	}
	return s.apiRequest(http.MethodPatch, "/v1/monitoring/alerts/policies/"+url.PathEscape(policyID), map[string]any{"enabled": enabled}, true)
}

func (s *PlatformService) AcknowledgeIncident(incidentID string) (map[string]any, error) {
	if strings.TrimSpace(incidentID) == "" {
		return nil, errors.New("Incident ID is required.")
	}
	return s.apiRequest(http.MethodPost, "/v1/monitoring/incidents/"+url.PathEscape(incidentID)+"/acknowledge", map[string]any{}, true)
}

func (s *PlatformService) ResolveIncident(incidentID string) (map[string]any, error) {
	if strings.TrimSpace(incidentID) == "" {
		return nil, errors.New("Incident ID is required.")
	}
	return s.apiRequest(http.MethodPost, "/v1/monitoring/incidents/"+url.PathEscape(incidentID)+"/resolve", map[string]any{}, true)
}

func (s *PlatformService) CreateAssignment(checkID, sourceType, executorID string) (map[string]any, error) {
	if strings.TrimSpace(checkID) == "" || strings.TrimSpace(executorID) == "" {
		return nil, errors.New("Select a check and executor.")
	}
	body := map[string]any{"checkId": strings.TrimSpace(checkID)}
	switch strings.ToUpper(strings.TrimSpace(sourceType)) {
	case "AGENT":
		body["deviceId"] = strings.TrimSpace(executorID)
	case "REGIONAL_PROBE":
		body["probeNodeId"] = strings.TrimSpace(executorID)
	case "PRIVATE_PROBE":
		body["privateProbeNodeId"] = strings.TrimSpace(executorID)
	default:
		return nil, errors.New("Choose an Agent, Regional Probe, or Private Probe executor.")
	}
	return s.apiRequest(http.MethodPost, "/v1/monitoring/assignments", body, true)
}

func (s *PlatformService) UpdateAssignment(assignmentID, status string) (map[string]any, error) {
	if strings.TrimSpace(assignmentID) == "" {
		return nil, errors.New("Assignment ID is required.")
	}
	return s.apiRequest(http.MethodPatch, "/v1/monitoring/assignments/"+url.PathEscape(assignmentID), map[string]any{
		"status": strings.ToUpper(strings.TrimSpace(status)),
	}, true)
}

func (s *PlatformService) EnrollPrivateProbe(name, hostname, platform, arch, agentVersion string) (map[string]any, error) {
	return s.apiRequest(http.MethodPost, "/v1/monitoring/private-probes/enrol", map[string]any{
		"name": strings.TrimSpace(name),
		"hostname": strings.TrimSpace(hostname),
		"platform": strings.ToUpper(strings.TrimSpace(platform)),
		"arch": strings.ToUpper(strings.TrimSpace(arch)),
		"agentVersion": strings.TrimSpace(agentVersion),
	}, true)
}

func (s *PlatformService) RevokePrivateProbe(probeID string) (map[string]any, error) {
	if strings.TrimSpace(probeID) == "" {
		return nil, errors.New("Private Probe ID is required.")
	}
	return s.apiRequest(http.MethodPost, "/v1/monitoring/private-probes/"+url.PathEscape(probeID)+"/revoke", map[string]any{}, true)
}

func (s *PlatformService) GenerateMonitoringReport(from, to, targetID string) (map[string]any, error) {
	body := map[string]any{}
	if strings.TrimSpace(from) != "" {
		body["from"] = from
	}
	if strings.TrimSpace(to) != "" {
		body["to"] = to
	}
	if strings.TrimSpace(targetID) != "" {
		body["targetId"] = targetID
	}
	return s.apiRequest(http.MethodPost, "/v1/monitoring/reports", body, true)
}

func (s *PlatformService) GenerateSLAReport(from, to, targetID string, targetAvailability float64) (map[string]any, error) {
	body := map[string]any{"targetAvailability": targetAvailability}
	if strings.TrimSpace(from) != "" {
		body["from"] = from
	}
	if strings.TrimSpace(to) != "" {
		body["to"] = to
	}
	if strings.TrimSpace(targetID) != "" {
		body["targetId"] = targetID
	}
	return s.apiRequest(http.MethodPost, "/v1/monitoring/sla/reports", body, true)
}

func (s *PlatformService) DownloadArtifact(artifactID string) (map[string]any, error) {
	if strings.TrimSpace(artifactID) == "" {
		return nil, errors.New("Select a release artifact.")
	}
	issued, err := s.apiRequest(http.MethodPost, "/v1/downloads", map[string]any{"artifactId": artifactID}, true)
	if err != nil {
		return nil, err
	}
	return s.downloadToUserFolder(stringValue(issued["url"]), stringValue(issued["filename"]))
}

func (s *PlatformService) DownloadReport(downloadURL, filename string) (map[string]any, error) {
	if strings.TrimSpace(downloadURL) == "" {
		return nil, errors.New("This report has no downloadable URL.")
	}
	return s.downloadToUserFolder(downloadURL, filename)
}

func (s *PlatformService) OpenDownloadFolder() error {
	dir, err := stackPrimeDownloadFolder()
	if err != nil {
		return err
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("explorer.exe", dir)
	case "darwin":
		cmd = exec.Command("open", dir)
	default:
		cmd = exec.Command("xdg-open", dir)
	}
	return cmd.Start()
}

func (s *PlatformService) apiRequest(method, path string, payload any, retry bool) (map[string]any, error) {
	s.mu.RLock()
	base, token, client := s.baseURL, s.accessToken, s.client
	s.mu.RUnlock()
	if base == "" || client == nil || token == "" {
		return nil, errors.New("Sign in to your StackPrime workspace first.")
	}
	var reader io.Reader
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		reader = strings.NewReader(string(encoded))
	}
	req, err := http.NewRequest(method, base+path, reader)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Origin", base)
	req.Header.Set("Authorization", "Bearer "+token)
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("StackPrime API request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized && retry {
		if err := s.refreshAccessToken(); err == nil {
			return s.apiRequest(method, path, payload, false)
		}
	}
	result := map[string]any{}
	if resp.StatusCode == http.StatusNoContent {
		return result, nil
	}
	_ = json.NewDecoder(resp.Body).Decode(&result)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, responseError(resp.StatusCode, result)
	}
	return result, nil
}

func (s *PlatformService) refreshAccessToken() error {
	s.mu.RLock()
	base, client := s.baseURL, s.client
	s.mu.RUnlock()
	if base == "" || client == nil {
		return errors.New("No active session.")
	}
	req, err := http.NewRequest(http.MethodPost, base+"/v1/auth/refresh", nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Origin", base)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	result := map[string]any{}
	_ = json.NewDecoder(resp.Body).Decode(&result)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return responseError(resp.StatusCode, result)
	}
	token := stringValue(result["accessToken"])
	if token == "" {
		return errors.New("Session refresh did not return an access token.")
	}
	s.mu.Lock()
	s.accessToken = token
	s.mu.Unlock()
	return nil
}

func (s *PlatformService) downloadToUserFolder(rawURL, filename string) (map[string]any, error) {
	s.mu.RLock()
	base, token, client := s.baseURL, s.accessToken, s.client
	s.mu.RUnlock()
	if base == "" || client == nil || token == "" {
		return nil, errors.New("Sign in to your StackPrime workspace first.")
	}
	baseURL, _ := url.Parse(base)
	target, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return nil, err
	}
	if !target.IsAbs() {
		target = baseURL.ResolveReference(target)
	}
	if target.Scheme != "https" && target.Scheme != "http" {
		return nil, errors.New("Invalid download URL scheme.")
	}
	if !strings.EqualFold(target.Host, baseURL.Host) {
		return nil, errors.New("Download host does not match the signed-in StackPrime workspace.")
	}
	req, err := http.NewRequest(http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Origin", base)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("Download failed (HTTP %d).", resp.StatusCode)
	}
	if filename == "" {
		filename = filepath.Base(target.Path)
	}
	filename = filepath.Base(strings.TrimSpace(filename))
	if filename == "" || filename == "." {
		filename = "stackprime-download.bin"
	}
	dir, err := stackPrimeDownloadFolder()
	if err != nil {
		return nil, err
	}
	output := filepath.Join(dir, filename)
	if _, err := os.Stat(output); err == nil {
		ext := filepath.Ext(filename)
		stem := strings.TrimSuffix(filename, ext)
		output = filepath.Join(dir, stem+"-"+time.Now().Format("20060102-150405")+ext)
	}
	file, err := os.Create(output)
	if err != nil {
		return nil, err
	}
	_, copyErr := io.Copy(file, resp.Body)
	closeErr := file.Close()
	if copyErr != nil {
		_ = os.Remove(output)
		return nil, copyErr
	}
	if closeErr != nil {
		_ = os.Remove(output)
		return nil, closeErr
	}
	info, _ := os.Stat(output)
	var size int64
	if info != nil {
		size = info.Size()
	}
	return map[string]any{"path": output, "filename": filepath.Base(output), "bytes": size}, nil
}

func stackPrimeDownloadFolder() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(home, "Downloads", "StackPrime")
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	return dir, nil
}

func normalizePlatformURL(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Host == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return "", errors.New("Enter a valid StackPrime workspace URL.")
	}
	if u.Scheme != "https" && u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1" && u.Hostname() != "::1" {
		return "", errors.New("Use HTTPS for StackPrime credentials.")
	}
	u.RawQuery, u.Fragment = "", ""
	return strings.TrimRight(u.String(), "/"), nil
}

func doJSON(client *http.Client, method, endpoint, origin, bearer string, payload any) (map[string]any, int, error) {
	var reader io.Reader
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return nil, 0, err
		}
		reader = strings.NewReader(string(encoded))
	}
	req, err := http.NewRequest(method, endpoint, reader)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Origin", origin)
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	result := map[string]any{}
	if resp.StatusCode != http.StatusNoContent {
		_ = json.NewDecoder(resp.Body).Decode(&result)
	}
	return result, resp.StatusCode, nil
}

func responseError(status int, data map[string]any) error {
	for _, key := range []string{"message", "error", "detail"} {
		if message := stringValue(data[key]); message != "" {
			return fmt.Errorf("%s (HTTP %d)", message, status)
		}
	}
	return fmt.Errorf("StackPrime request failed (HTTP %d).", status)
}

func stringValue(value any) string {
	result, _ := value.(string)
	return result
}

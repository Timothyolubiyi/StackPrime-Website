package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"sync"
	"time"
)

type AssessmentService struct {
	mu          sync.Mutex
	baseURL     string
	client      *http.Client
	accessToken string
	user        map[string]any
}

func NewAssessmentService() *AssessmentService {
	jar, _ := cookiejar.New(nil)
	return &AssessmentService{
		baseURL: "https://app.stackprimeconsulting.com.ng",
		client:  &http.Client{Timeout: 30 * time.Second, Jar: jar},
	}
}

func (s *AssessmentService) ConfigureAPI(baseURL string) error {
	parsed, err := url.Parse(strings.TrimRight(strings.TrimSpace(baseURL), "/"))
	if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return fmt.Errorf("enter a valid API URL")
	}
	if parsed.Scheme != "https" && parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" {
		return fmt.Errorf("HTTP is allowed only for localhost; use HTTPS for remote APIs")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	jar, _ := cookiejar.New(nil)
	s.baseURL = strings.TrimRight(baseURL, "/")
	s.client = &http.Client{Timeout: 30 * time.Second, Jar: jar}
	s.accessToken = ""
	s.user = nil
	return nil
}

func (s *AssessmentService) APIBaseURL() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.baseURL
}

func (s *AssessmentService) Session() map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.user == nil {
		return map[string]any{"authenticated": false}
	}
	return map[string]any{"authenticated": true, "user": s.user}
}

func (s *AssessmentService) Login(email, password, totp, recoveryCode string) (map[string]any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	body := map[string]string{"email": email, "password": password}
	if strings.TrimSpace(totp) != "" {
		body["totp"] = strings.TrimSpace(totp)
	}
	if strings.TrimSpace(recoveryCode) != "" {
		body["recoveryCode"] = strings.TrimSpace(recoveryCode)
	}

	result, status, err := s.sendLocked(http.MethodPost, "/v1/auth/login", body, false)
	if err != nil {
		return nil, err
	}
	if status < 200 || status >= 300 {
		return nil, responseError(result, status)
	}

	token, ok := result["accessToken"].(string)
	if !ok || token == "" {
		return nil, fmt.Errorf("sign-in response did not contain an access token")
	}
	user, ok := result["user"].(map[string]any)
	if !ok {
		return nil, fmt.Errorf("sign-in response did not contain user information")
	}

	s.accessToken = token
	s.user = user
	return map[string]any{
		"user":                 user,
		"expiresIn":            result["expiresIn"],
		"mfaEnrolmentRequired": result["mfaEnrolmentRequired"],
	}, nil
}

func (s *AssessmentService) Logout() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.accessToken != "" {
		_, _, _ = s.sendLocked(http.MethodPost, "/v1/auth/logout", map[string]any{}, true)
	}
	jar, _ := cookiejar.New(nil)
	s.client.Jar = jar
	s.accessToken = ""
	s.user = nil
	return nil
}

func (s *AssessmentService) ListAssessments() (map[string]any, error) {
	return s.request(http.MethodGet, "/v1/assessments", nil)
}

func (s *AssessmentService) GetAssessment(id string) (map[string]any, error) {
	return s.request(http.MethodGet, "/v1/assessments/"+url.PathEscape(id), nil)
}

func (s *AssessmentService) CreateAssessment(title, description string, targets, exclusions []string, notes string) (map[string]any, error) {
	body := map[string]any{
		"title":       title,
		"description": description,
		"profile":     "SAFE_DISCOVERY",
		"scope": map[string]any{
			"targets":    targets,
			"exclusions": exclusions,
			"notes":      notes,
		},
	}
	return s.request(http.MethodPost, "/v1/assessments", body)
}

func (s *AssessmentService) AuthorizeAssessment(id, reference string, confirm bool) (map[string]any, error) {
	return s.request(http.MethodPost, "/v1/assessments/"+url.PathEscape(id)+"/authorize", map[string]any{
		"authorizationReference": reference,
		"confirmAuthorization":   confirm,
	})
}

func (s *AssessmentService) QueueAssessment(id string) (map[string]any, error) {
	return s.request(http.MethodPost, "/v1/assessments/"+url.PathEscape(id)+"/queue", map[string]any{})
}

func (s *AssessmentService) CancelAssessment(id string) (map[string]any, error) {
	return s.request(http.MethodPost, "/v1/assessments/"+url.PathEscape(id)+"/cancel", map[string]any{})
}

func (s *AssessmentService) ListFindings() (map[string]any, error) {
	return s.request(http.MethodGet, "/v1/assessments/findings", nil)
}

func (s *AssessmentService) ListReports() (map[string]any, error) {
	return s.request(http.MethodGet, "/v1/assessments/reports", nil)
}

func (s *AssessmentService) GenerateAssessmentReport(id string) (map[string]any, error) {
	if strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("assessment ID is required")
	}

	path := "/v1/assessments/" + url.PathEscape(id) + "/reports"
	return s.request(http.MethodPost, path, map[string]any{})
}

func (s *AssessmentService) GetAssessmentReportDownload(id, reportID string) (map[string]any, error) {
	if strings.TrimSpace(id) == "" || strings.TrimSpace(reportID) == "" {
		return nil, fmt.Errorf("assessment ID and report ID are required")
	}

	path := "/v1/assessments/" + url.PathEscape(id) +
		"/reports/" + url.PathEscape(reportID) + "/download"

	return s.request(http.MethodGet, path, nil)
}
func (s *AssessmentService) request(method, path string, body any) (map[string]any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.accessToken == "" {
		return nil, fmt.Errorf("sign in to your StackPrime account first")
	}

	result, status, err := s.sendLocked(method, path, body, true)
	if err != nil {
		return nil, err
	}

	if status == http.StatusUnauthorized {
		if err := s.refreshLocked(); err != nil {
			s.accessToken = ""
			s.user = nil
			return nil, fmt.Errorf("your session has expired; sign in again")
		}
		result, status, err = s.sendLocked(method, path, body, true)
		if err != nil {
			return nil, err
		}
	}

	if status < 200 || status >= 300 {
		return nil, responseError(result, status)
	}
	return result, nil
}

func (s *AssessmentService) refreshLocked() error {
	result, status, err := s.sendLocked(http.MethodPost, "/v1/auth/refresh", map[string]any{}, false)
	if err != nil {
		return err
	}
	if status < 200 || status >= 300 {
		return fmt.Errorf("refresh rejected")
	}
	token, ok := result["accessToken"].(string)
	if !ok || token == "" {
		return fmt.Errorf("refresh response missing access token")
	}
	s.accessToken = token
	if user, ok := result["user"].(map[string]any); ok {
		s.user = user
	}
	return nil
}

func (s *AssessmentService) sendLocked(method, path string, body any, authenticated bool) (map[string]any, int, error) {
	var payload io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			return nil, 0, err
		}
		payload = bytes.NewReader(encoded)
	}

	req, err := http.NewRequest(method, s.baseURL+path, payload)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if authenticated && s.accessToken != "" {
		req.Header.Set("Authorization", "Bearer "+s.accessToken)
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("cannot reach StackPrime API: %w", err)
	}
	defer resp.Body.Close()

	data, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, resp.StatusCode, err
	}
	if len(data) == 0 {
		return map[string]any{}, resp.StatusCode, nil
	}

	var result map[string]any
	if err := json.Unmarshal(data, &result); err != nil {
		return nil, resp.StatusCode, fmt.Errorf("API returned an unreadable response")
	}
	return result, resp.StatusCode, nil
}

func responseError(result map[string]any, status int) error {
	message, _ := result["message"].(string)
	if message == "" {
		message = http.StatusText(status)
	}
	return fmt.Errorf("%s", message)
}

package runner

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/netip"
	"sort"
	"strings"
	"sync"
	"time"

	"stackprime/agent/internal/api"
)

type SafeDiscoveryExecutor struct {
	Ports       []int
	Timeout     time.Duration
	MaxHosts    int
	Concurrency int
}

func NewSafeDiscoveryExecutor() *SafeDiscoveryExecutor {
	return &SafeDiscoveryExecutor{
		Ports:       []int{22, 53, 80, 443, 445, 3389, 8080, 8443, 3306, 5432, 6379, 27017},
		Timeout:     700 * time.Millisecond,
		MaxHosts:    256,
		Concurrency: 32,
	}
}

type assessmentScope struct {
	Targets    []string `json:"targets"`
	Exclusions []string `json:"exclusions"`
}

func (s *SafeDiscoveryExecutor) Execute(ctx context.Context, job *api.AssessmentJob) (api.AssessmentResultRequest, error) {
	if job == nil {
		return api.AssessmentResultRequest{}, fmt.Errorf("assessment job is missing")
	}

	var scope assessmentScope
	if err := json.Unmarshal(job.Scope, &scope); err != nil {
		return api.AssessmentResultRequest{}, fmt.Errorf("invalid assessment scope: %w", err)
	}
	if len(scope.Targets) == 0 {
		return api.AssessmentResultRequest{}, fmt.Errorf("assessment scope contains no targets")
	}

	maxHosts := s.MaxHosts
	if maxHosts <= 0 {
		maxHosts = 256
	}

	ports := s.Ports
	if len(ports) == 0 {
		ports = NewSafeDiscoveryExecutor().Ports
	}
	timeout := s.Timeout
	if timeout <= 0 {
		timeout = 700 * time.Millisecond
	}
	concurrency := s.Concurrency
	if concurrency <= 0 {
		concurrency = 32
	}

	result := api.AssessmentResultRequest{
		Status:   "COMPLETED",
		Assets:   []api.AssessmentAssetResult{},
		Findings: []api.AssessmentFindingResult{},
	}

	excluded := make(map[string]bool)
	for _, value := range scope.Exclusions {
		excluded[strings.ToLower(strings.TrimSpace(value))] = true
	}

	targets := make([]string, 0, len(scope.Targets))
	seen := make(map[string]bool)
	for _, target := range scope.Targets {
		target = strings.TrimSpace(target)
		if target == "" {
			continue
		}
		key := strings.ToLower(target)
		if excluded[key] || seen[key] {
			continue
		}
		seen[key] = true
		targets = append(targets, target)
	}
	if len(targets) == 0 {
		return result, fmt.Errorf("no assessable targets remain after exclusions")
	}

	hosts := make([]string, 0)
	for _, target := range targets {
		if err := ctx.Err(); err != nil {
			return result, err
		}

		if excluded[strings.ToLower(target)] {
			continue
		}

		if prefix, err := netip.ParsePrefix(target); err == nil {
			prefix = prefix.Masked()
			if prefix.Addr().Is4() && prefix.Bits() < 31 {
				// Skip network and broadcast addresses.
				addr := prefix.Addr().Next()
				for prefix.Contains(addr) && addr.Next() != prefix.Addr().Next() {
					if len(hosts) >= maxHosts {
						return result, fmt.Errorf("scope exceeds the safe discovery limit of %d hosts", maxHosts)
					}
					if !isExcludedIP(addr, scope.Exclusions) {
						hosts = append(hosts, addr.String())
					}
					next := addr.Next()
					if !prefix.Contains(next) {
						break
					}
					addr = next
				}
			} else {
				for addr := prefix.Addr(); prefix.Contains(addr); addr = addr.Next() {
					if len(hosts) >= maxHosts {
						return result, fmt.Errorf("scope exceeds the safe discovery limit of %d hosts", maxHosts)
					}
					if !isExcludedIP(addr, scope.Exclusions) {
						hosts = append(hosts, addr.String())
					}
				}
			}
			continue
		}

		if addr, err := netip.ParseAddr(target); err == nil {
			if !isExcludedIP(addr, scope.Exclusions) {
				hosts = append(hosts, addr.String())
			}
			continue
		}

		ips, err := net.LookupIP(target)
		if err != nil || len(ips) == 0 {
			result.Assets = append(result.Assets, api.AssessmentAssetResult{
				Kind:       "UNREACHABLE_TARGET",
				Identifier: target,
				Hostname:   target,
				Metadata:   jsonData(map[string]string{"reason": "DNS resolution failed"}),
			})
			continue
		}

		result.Assets = append(result.Assets, api.AssessmentAssetResult{
			Kind:       "HOST",
			Identifier: target,
			Hostname:   target,
			Metadata:   jsonData(map[string]string{"discovery": "DNS resolution"}),
		})

		for _, ip := range ips {
			addr, ok := netip.ParseAddr(ip.String())
			if ok == nil && !isExcludedIP(addr, scope.Exclusions) {
				hosts = append(hosts, addr.String())
			}
		}
	}

	uniqueHosts := make(map[string]bool)
	cleanHosts := make([]string, 0, len(hosts))
	for _, host := range hosts {
		if !uniqueHosts[host] {
			uniqueHosts[host] = true
			cleanHosts = append(cleanHosts, host)
		}
	}
	sort.Strings(cleanHosts)

	if len(cleanHosts) > maxHosts {
		return result, fmt.Errorf("scope expands to more than %d hosts", maxHosts)
	}

	sem := make(chan struct{}, concurrency)
	var wg sync.WaitGroup
	var mu sync.Mutex

	for _, host := range cleanHosts {
		if err := ctx.Err(); err != nil {
			return result, err
		}

		host := host
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()

			asset := api.AssessmentAssetResult{
				Kind:       "IP",
				Identifier: host,
				IPAddress:  host,
				Metadata:   jsonData(map[string]string{"discovery": "authorised target"}),
			}

			reachable := false
			for _, port := range ports {
				if err := ctx.Err(); err != nil {
					return
				}
				address := net.JoinHostPort(host, fmt.Sprintf("%d", port))
				dialer := net.Dialer{Timeout: timeout}
				conn, err := dialer.DialContext(ctx, "tcp", address)
				if err != nil {
					continue
				}
				reachable = true
				_ = conn.Close()

				service := serviceName(port)
				serviceAsset := api.AssessmentAssetResult{
					Kind:       "NETWORK_SERVICE",
					Identifier: fmt.Sprintf("%s:%d", host, port),
					IPAddress:  host,
					Metadata: jsonData(map[string]any{
						"port":      port,
						"protocol":  "tcp",
						"service":   service,
						"discovery": "TCP connection check",
					}),
				}

				finding := api.AssessmentFindingResult{
					Title:       fmt.Sprintf("Reachable network service: %s", service),
					Description: fmt.Sprintf("TCP port %d on %s accepted a connection. This confirms network reachability only; it does not establish that the service is vulnerable.", port, host),
					Severity:    "INFO",
					Validation:  "UNVERIFIED",
					Evidence: jsonData(map[string]any{
						"ip":         host,
						"port":       port,
						"protocol":   "tcp",
						"connection": "accepted",
					}),
					Remediation: "Confirm that this service is required. Restrict access to authorised sources and apply the organisation's hardening standards.",
					Asset:       fmt.Sprintf("%s:%d", host, port),
				}

				mu.Lock()
				result.Assets = append(result.Assets, serviceAsset)
				result.Findings = append(result.Findings, finding)
				mu.Unlock()
			}

			mu.Lock()
			if reachable {
				result.Assets = append(result.Assets, asset)
			} else {
				result.Assets = append(result.Assets, api.AssessmentAssetResult{
					Kind:       "UNREACHABLE_TARGET",
					Identifier: host,
					IPAddress:  host,
					Metadata: jsonData(map[string]string{
						"reason":         "No configured TCP discovery port accepted a connection",
						"interpretation": "Unreachable does not mean secure",
					}),
				})
			}
			mu.Unlock()
		}()
	}
	wg.Wait()

	if err := ctx.Err(); err != nil {
		return result, err
	}

	// Record exclusions separately so coverage reporting can explain why they were skipped.
	for _, value := range scope.Exclusions {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		result.Assets = append(result.Assets, api.AssessmentAssetResult{
			Kind:       "EXCLUDED_TARGET",
			Identifier: value,
			Metadata:   jsonData(map[string]string{"reason": "Explicitly excluded from assessment scope"}),
		})
	}

	return result, nil
}

func isExcludedIP(addr netip.Addr, exclusions []string) bool {
	for _, item := range exclusions {
		item = strings.TrimSpace(item)
		if excluded, err := netip.ParseAddr(item); err == nil && excluded == addr {
			return true
		}
		if prefix, err := netip.ParsePrefix(item); err == nil && prefix.Contains(addr) {
			return true
		}
	}
	return false
}

func serviceName(port int) string {
	switch port {
	case 22:
		return "SSH"
	case 53:
		return "DNS"
	case 80:
		return "HTTP"
	case 443:
		return "HTTPS"
	case 445:
		return "SMB"
	case 3389:
		return "RDP"
	case 8080:
		return "HTTP alternate"
	case 8443:
		return "HTTPS alternate"
	case 3306:
		return "MySQL"
	case 5432:
		return "PostgreSQL"
	case 6379:
		return "Redis"
	case 27017:
		return "MongoDB"
	default:
		return "Unknown TCP service"
	}
}

func jsonData(value any) json.RawMessage {
	data, err := json.Marshal(value)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return data
}

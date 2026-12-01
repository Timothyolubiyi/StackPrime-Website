package ipc

import "sync"

type Snapshot struct {
	Product             string `json:"product"`
	DeviceID            string `json:"deviceId"`
	Version             string `json:"version"`
	Server              string `json:"server"`
	Enrolled            bool   `json:"enrolled"`
	Connection          string `json:"connection"`
	PlatformStatus      string `json:"platformStatus"`
	Reason              string `json:"reason,omitempty"`
	LastHeartbeat       string `json:"lastHeartbeat,omitempty"`
	LastCheck           string `json:"lastCheck,omitempty"`
	LastError           string `json:"lastError,omitempty"`
	LatestVersion       string `json:"latestVersion,omitempty"`
	MinSupportedVersion string `json:"minSupportedVersion,omitempty"`
	UpdateAvailable     bool   `json:"updateAvailable"`
	UpdateRequired      bool   `json:"updateRequired"`
}

type Store struct {
	mu       sync.RWMutex
	snapshot Snapshot
}

func NewStore(initial Snapshot) *Store {
	return &Store{snapshot: initial}
}

func (s *Store) Set(snapshot Snapshot) {
	s.mu.Lock()
	s.snapshot = snapshot
	s.mu.Unlock()
}

func (s *Store) Get() Snapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.snapshot
}

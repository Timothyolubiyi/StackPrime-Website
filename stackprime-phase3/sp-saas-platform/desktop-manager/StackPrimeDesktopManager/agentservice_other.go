//go:build !windows

package main

type AgentStatus struct {
	ServiceName         string `json:"serviceName"`
	Installed           bool   `json:"installed"`
	Running             bool   `json:"running"`
	State               string `json:"state"`
	Message             string `json:"message"`
	IPCConnected        bool   `json:"ipcConnected"`
	IPCMessage          string `json:"ipcMessage"`
	Product             string `json:"product"`
	DeviceID            string `json:"deviceId"`
	AgentVersion        string `json:"version"`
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

type AgentService struct{}

func (s *AgentService) GetStatus() AgentStatus {
	return AgentStatus{
		ServiceName: vasAgentServiceName,
		State:       "unsupported",
		Message:     "Windows service discovery is not available on this operating system.",
		IPCMessage:  "Named-pipe status integration is Windows-only.",
	}
}

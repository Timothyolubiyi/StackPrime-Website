//go:build windows

package main

import (
	"encoding/json"
	"errors"
	"fmt"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

const (
	vasAgentServiceName = "spvas-agent"
	vasStatusPipeName   = `\\.\pipe\StackPrime\SPVAS\Status`
)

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
	result := AgentStatus{
		ServiceName: vasAgentServiceName,
		State:       "unknown",
	}

	scmHandle, err := windows.OpenSCManager(nil, nil, windows.SC_MANAGER_CONNECT)
	if err != nil {
		result.Message = fmt.Sprintf("Cannot connect to Windows Service Control Manager: %v", err)
		return result
	}
	defer windows.CloseServiceHandle(scmHandle)

	serviceName, err := windows.UTF16PtrFromString(vasAgentServiceName)
	if err != nil {
		result.Message = fmt.Sprintf("Invalid SP VAS agent service name: %v", err)
		return result
	}

	serviceHandle, err := windows.OpenService(scmHandle, serviceName, windows.SERVICE_QUERY_STATUS)
	if err != nil {
		if errors.Is(err, windows.ERROR_SERVICE_DOES_NOT_EXIST) {
			result.State = "not_installed"
			result.Message = "SP VAS agent service is not installed."
			return result
		}

		result.Message = fmt.Sprintf("Could not query SP VAS agent service: %v", err)
		return result
	}
	service := &mgr.Service{Handle: serviceHandle}
	defer service.Close()
	result.Installed = true

	status, err := service.Query()
	if err != nil {
		result.Message = fmt.Sprintf("Could not retrieve service status: %v", err)
		return result
	}

	switch status.State {
	case svc.Running:
		result.State = "running"
		result.Running = true
	case svc.Stopped:
		result.State = "stopped"
	case svc.StartPending:
		result.State = "starting"
	case svc.StopPending:
		result.State = "stopping"
	case svc.PausePending:
		result.State = "pausing"
	case svc.ContinuePending:
		result.State = "resuming"
	case svc.Paused:
		result.State = "paused"
	default:
		result.State = "unknown"
	}

	result.Message = "SP VAS agent service status retrieved."

	if result.Running {
		if err := readAgentSnapshot(&result); err != nil {
			result.IPCMessage = err.Error()
		}
	}

	return result
}

func readAgentSnapshot(result *AgentStatus) error {
	name, err := windows.UTF16PtrFromString(vasStatusPipeName)
	if err != nil {
		return fmt.Errorf("invalid agent status pipe name: %w", err)
	}

	pipe, err := windows.CreateFile(
		name,
		windows.GENERIC_READ|windows.GENERIC_WRITE,
		0,
		nil,
		windows.OPEN_EXISTING,
		windows.FILE_ATTRIBUTE_NORMAL,
		0,
	)
	if err != nil {
		return fmt.Errorf("agent status IPC unavailable: %w", err)
	}
	defer windows.CloseHandle(pipe)

	request := []byte("status")
	var written uint32
	if err := windows.WriteFile(pipe, request, &written, nil); err != nil {
		return fmt.Errorf("could not request agent status: %w", err)
	}

	buffer := make([]byte, 8192)
	var read uint32
	if err := windows.ReadFile(pipe, buffer, &read, nil); err != nil {
		return fmt.Errorf("could not read agent status: %w", err)
	}

	if read == 0 {
		return fmt.Errorf("agent returned an empty status response")
	}

	if err := json.Unmarshal(buffer[:read], result); err != nil {
		return fmt.Errorf("could not decode agent status: %w", err)
	}

	result.IPCConnected = true
	result.IPCMessage = "Live agent status retrieved."
	return nil
}

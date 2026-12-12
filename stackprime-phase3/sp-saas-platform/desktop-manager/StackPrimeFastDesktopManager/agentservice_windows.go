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

const spFastStatusPipeName = `\\.\pipe\StackPrime\SPFAST\Status`

type AgentService struct{}

func (s *AgentService) GetStatus() AgentStatus {
	result := AgentStatus{
		ServiceName: spFastAgentServiceName,
		State:       "unknown",
		Product:     "sp-fast",
	}

	scm, err := windows.OpenSCManager(nil, nil, windows.SC_MANAGER_CONNECT)
	if err != nil {
		result.Message = fmt.Sprintf("Cannot connect to Windows Service Control Manager: %v", err)
		return result
	}
	defer windows.CloseServiceHandle(scm)

	name, err := windows.UTF16PtrFromString(spFastAgentServiceName)
	if err != nil {
		result.Message = fmt.Sprintf("Invalid SP Fast service name: %v", err)
		return result
	}

	handle, err := windows.OpenService(scm, name, windows.SERVICE_QUERY_STATUS|windows.SERVICE_START|windows.SERVICE_STOP)
	if err != nil {
		if errors.Is(err, windows.ERROR_SERVICE_DOES_NOT_EXIST) {
			result.State = "not_installed"
			result.Message = "SP Fast Agent is not installed."
			return result
		}
		result.Message = fmt.Sprintf("Could not query SP Fast Agent service: %v", err)
		return result
	}

	service := &mgr.Service{Handle: handle}
	defer service.Close()
	result.Installed = true

	status, err := service.Query()
	if err != nil {
		result.Message = fmt.Sprintf("Could not retrieve Agent service status: %v", err)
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

	result.Message = "SP Fast Agent service status retrieved."

	if result.Running {
		if err := readSPFastAgentSnapshot(&result); err != nil {
			result.IPCMessage = err.Error()
		}
	}

	return result
}

func (s *AgentService) StartAgent() (map[string]any, error) {
	return s.controlAgent(svc.Start)
}

func (s *AgentService) StopAgent() (map[string]any, error) {
	return s.controlAgent(svc.Stop)
}

func (s *AgentService) controlAgent(command svc.Cmd) (map[string]any, error) {
	scm, err := mgr.Connect()
	if err != nil {
		return nil, fmt.Errorf("Cannot connect to Windows Service Control Manager: %w", err)
	}
	defer scm.Disconnect()

	service, err := scm.OpenService(spFastAgentServiceName)
	if err != nil {
		return nil, fmt.Errorf("Could not open SP Fast Agent service: %w", err)
	}
	defer service.Close()

	if command == svc.Start {
		if err := service.Start(); err != nil {
			return nil, fmt.Errorf("Could not start SP Fast Agent: %w", err)
		}
		return map[string]any{"state": "start_requested"}, nil
	}

	status, err := service.Control(svc.Stop)
	if err != nil {
		return nil, fmt.Errorf("Could not stop SP Fast Agent: %w", err)
	}
	return map[string]any{"state": fmt.Sprintf("control_state_%d", status.State)}, nil
}

func readSPFastAgentSnapshot(result *AgentStatus) error {
	name, err := windows.UTF16PtrFromString(spFastStatusPipeName)
	if err != nil {
		return fmt.Errorf("invalid SP Fast status pipe name: %w", err)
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
		return fmt.Errorf("SP Fast Agent status IPC unavailable: %w", err)
	}
	defer windows.CloseHandle(pipe)

	request := []byte("status")
	var written uint32
	if err := windows.WriteFile(pipe, request, &written, nil); err != nil {
		return fmt.Errorf("could not request SP Fast Agent status: %w", err)
	}

	buffer := make([]byte, 8192)
	var read uint32
	if err := windows.ReadFile(pipe, buffer, &read, nil); err != nil {
		return fmt.Errorf("could not read SP Fast Agent status: %w", err)
	}
	if read == 0 {
		return fmt.Errorf("SP Fast Agent returned an empty status response")
	}

	if err := json.Unmarshal(buffer[:read], result); err != nil {
		return fmt.Errorf("could not decode SP Fast Agent status: %w", err)
	}

	result.IPCConnected = true
	result.IPCMessage = "Live SP Fast Agent status retrieved."
	return nil
}

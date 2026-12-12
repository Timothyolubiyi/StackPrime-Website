//go:build !windows

package main

import "errors"

type AgentService struct{}

func (s *AgentService) GetStatus() AgentStatus {
	return AgentStatus{
		ServiceName: spFastAgentServiceName,
		State:       "unsupported",
		Product:     "sp-fast",
		Message:     "Windows service discovery is not available on this operating system.",
		IPCMessage:  "SP Fast named-pipe status integration is Windows-only.",
	}
}


func (s *AgentService) StartAgent() (map[string]any, error) {
	return nil, errors.New("Agent service controls are currently supported on Windows only.")
}

func (s *AgentService) StopAgent() (map[string]any, error) {
	return nil, errors.New("Agent service controls are currently supported on Windows only.")
}

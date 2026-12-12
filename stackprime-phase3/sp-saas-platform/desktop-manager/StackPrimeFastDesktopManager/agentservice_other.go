//go:build !windows

package main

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

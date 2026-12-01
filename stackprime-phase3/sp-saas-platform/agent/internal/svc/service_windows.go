//go:build windows

package svc

import (
	"context"
	"errors"
	"fmt"
	"time"

	winsvc "golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

// IsService reports whether Windows started this process as a service.
func IsService() bool {
	ok, err := winsvc.IsWindowsService()
	return err == nil && ok
}

func Install(name, display, exePath string, args ...string) error {
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("could not open the service manager (run as administrator): %w", err)
	}
	defer m.Disconnect()

	if existing, err := m.OpenService(name); err == nil {
		existing.Close()
		return fmt.Errorf("the service %q is already installed", name)
	}
	s, err := m.CreateService(name, exePath, mgr.Config{
		DisplayName: display,
		Description: "Reports this computer to the StackPrime platform and runs its checks.",
		StartType:   mgr.StartAutomatic,
	}, args...)
	if err != nil {
		return err
	}
	defer s.Close()

	// If it ever stops unexpectedly, Windows restarts it after a minute, then after five.
	_ = s.SetRecoveryActions([]mgr.RecoveryAction{
		{Type: mgr.ServiceRestart, Delay: time.Minute},
		{Type: mgr.ServiceRestart, Delay: 5 * time.Minute},
	}, 86400)
	return s.Start()
}

func Uninstall(name string) error {
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("could not open the service manager (run as administrator): %w", err)
	}
	defer m.Disconnect()
	s, err := m.OpenService(name)
	if err != nil {
		return fmt.Errorf("the service %q is not installed", name)
	}
	defer s.Close()
	if status, err := s.Control(winsvc.Stop); err == nil {
		deadline := time.Now().Add(15 * time.Second)
		for status.State != winsvc.Stopped && time.Now().Before(deadline) {
			time.Sleep(300 * time.Millisecond)
			if status, err = s.Query(); err != nil {
				break
			}
		}
	}
	return s.Delete()
}

type handler struct {
	run func(ctx context.Context) error
}

func (h *handler) Execute(_ []string, requests <-chan winsvc.ChangeRequest, status chan<- winsvc.Status) (bool, uint32) {
	status <- winsvc.Status{State: winsvc.StartPending}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- h.run(ctx) }()
	status <- winsvc.Status{State: winsvc.Running, Accepts: winsvc.AcceptStop | winsvc.AcceptShutdown}

	for {
		select {
		case req := <-requests:
			switch req.Cmd {
			case winsvc.Interrogate:
				status <- req.CurrentStatus
			case winsvc.Stop, winsvc.Shutdown:
				status <- winsvc.Status{State: winsvc.StopPending}
				cancel()
				select {
				case <-done:
				case <-time.After(20 * time.Second):
				}
				return false, 0
			}
		case err := <-done:
			if err != nil && !errors.Is(err, context.Canceled) {
				return false, 1 // a non-zero exit makes Windows apply the restart policy
			}
			return false, 0
		}
	}
}

// RunAsService hands control to Windows when started as a service. It returns false when run from a console.
func RunAsService(name string, run func(ctx context.Context) error) (bool, error) {
	if !IsService() {
		return false, nil
	}
	return true, winsvc.Run(name, &handler{run: run})
}

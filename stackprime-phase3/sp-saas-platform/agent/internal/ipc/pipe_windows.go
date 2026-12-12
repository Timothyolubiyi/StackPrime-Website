//go:build windows

package ipc

import (
	"context"
	"encoding/json"
	"fmt"
	"runtime"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	statusPipeName       = `\\.\pipe\StackPrime\SPVAS\Status`
	spFastStatusPipeName = `\\.\pipe\StackPrime\SPFAST\Status`
)

func pipeNameForProduct(product string) (string, error) {
	switch product {
	case "sp-vas":
		return statusPipeName, nil
	case "sp-fast":
		return spFastStatusPipeName, nil
	default:
		return "", fmt.Errorf("unsupported product for status IPC: %q", product)
	}
}

func Serve(ctx context.Context, state *Store, product string) error {
	pipeName, err := pipeNameForProduct(product)
	if err != nil {
		return err
	}
	return serveWithPipeName(ctx, state, pipeName)
}

func serveWithPipeName(ctx context.Context, state *Store, pipeName string) error {
	for ctx.Err() == nil {
		name, err := windows.UTF16PtrFromString(pipeName)
		if err != nil {
			return err
		}

		sd, err := windows.SecurityDescriptorFromString("D:P(A;;GA;;;SY)(A;;GRGW;;;IU)")
		if err != nil {
			return fmt.Errorf("create status pipe security descriptor: %w", err)
		}

		sa := &windows.SecurityAttributes{
			Length:             uint32(unsafe.Sizeof(windows.SecurityAttributes{})),
			SecurityDescriptor: sd,
		}

		pipe, err := windows.CreateNamedPipe(
			name,
			0x00000003|0x40000000,
			0x00000008,
			4,
			8192,
			128,
			0,
			sa,
		)
		runtime.KeepAlive(sd)

		if err != nil {
			return fmt.Errorf("create status pipe: %w", err)
		}

		connected, err := connectStatusClient(ctx, pipe)
		if err != nil {
			_ = windows.CloseHandle(pipe)
			if ctx.Err() != nil {
				return nil
			}
			return err
		}

		if !connected {
			_ = windows.CloseHandle(pipe)
			return nil
		}

		go serveStatusClient(pipe, state)
	}

	return nil
}

func connectStatusClient(ctx context.Context, pipe windows.Handle) (bool, error) {
	event, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return false, fmt.Errorf("create pipe connection event: %w", err)
	}
	defer windows.CloseHandle(event)

	overlapped := windows.Overlapped{HEvent: event}

	err = windows.ConnectNamedPipe(pipe, &overlapped)
	if err == nil || err == windows.ERROR_PIPE_CONNECTED {
		return ctx.Err() == nil, nil
	}
	if err != windows.ERROR_IO_PENDING {
		return false, fmt.Errorf("connect status pipe: %w", err)
	}

	for {
		if ctx.Err() != nil {
			_ = windows.CancelIoEx(pipe, &overlapped)
			_, _ = windows.WaitForSingleObject(event, windows.INFINITE)
			return false, nil
		}

		wait, waitErr := windows.WaitForSingleObject(event, 100)
		if waitErr != nil {
			_ = windows.CancelIoEx(pipe, &overlapped)
			return false, fmt.Errorf("wait for status pipe connection: %w", waitErr)
		}

		if wait == windows.WAIT_OBJECT_0 {
			var transferred uint32
			err := windows.GetOverlappedResult(pipe, &overlapped, &transferred, false)
			if err != nil {
				if ctx.Err() != nil || err == windows.ERROR_OPERATION_ABORTED {
					return false, nil
				}
				return false, fmt.Errorf("complete status pipe connection: %w", err)
			}
			return ctx.Err() == nil, nil
		}
	}
}

func serveStatusClient(pipe windows.Handle, state *Store) {
	defer windows.CloseHandle(pipe)

	request := make([]byte, 128)
	read, err := overlappedPipeIO(pipe, request, false)
	if err != nil || read == 0 {
		return
	}

	if strings.TrimSpace(string(request[:read])) != "status" {
		return
	}

	response, err := json.Marshal(state.Get())
	if err != nil {
		return
	}

	response = append(response, '\n')
	_, _ = overlappedPipeIO(pipe, response, true)
}

func overlappedPipeIO(pipe windows.Handle, buffer []byte, write bool) (uint32, error) {
	event, err := windows.CreateEvent(nil, 1, 0, nil)
	if err != nil {
		return 0, fmt.Errorf("create pipe I/O event: %w", err)
	}
	defer windows.CloseHandle(event)

	overlapped := windows.Overlapped{HEvent: event}

	if write {
		err = windows.WriteFile(pipe, buffer, nil, &overlapped)
	} else {
		err = windows.ReadFile(pipe, buffer, nil, &overlapped)
	}

	if err != nil && err != windows.ERROR_IO_PENDING {
		return 0, err
	}

	if err == windows.ERROR_IO_PENDING {
		wait, waitErr := windows.WaitForSingleObject(event, windows.INFINITE)
		if waitErr != nil {
			_ = windows.CancelIoEx(pipe, &overlapped)
			return 0, fmt.Errorf("wait for pipe I/O: %w", waitErr)
		}
		if wait != windows.WAIT_OBJECT_0 {
			return 0, fmt.Errorf("unexpected pipe I/O wait result: %d", wait)
		}
	}

	var transferred uint32
	if err := windows.GetOverlappedResult(pipe, &overlapped, &transferred, false); err != nil {
		return 0, err
	}

	return transferred, nil
}

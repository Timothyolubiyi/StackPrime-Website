//go:build !windows

package svc

import "context"

// Only Windows has a special "started as a service" mode; elsewhere the init system just runs the program.
func IsService() bool { return false }

func RunAsService(_ string, _ func(ctx context.Context) error) (bool, error) { return false, nil }

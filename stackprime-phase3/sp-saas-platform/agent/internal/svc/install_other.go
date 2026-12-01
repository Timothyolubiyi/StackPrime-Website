//go:build !windows && !linux && !darwin

package svc

import "errors"

func Install(_, _, _ string, _ ...string) error {
	return errors.New("installing as a service is not supported on this operating system")
}

func Uninstall(_ string) error {
	return errors.New("removing the service is not supported on this operating system")
}

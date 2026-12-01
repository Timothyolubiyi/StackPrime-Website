//go:build linux

package svc

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

func systemctl(args ...string) error {
	out, err := exec.Command("systemctl", args...).CombinedOutput()
	if err != nil {
		return fmt.Errorf("systemctl %s: %v: %s", strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return nil
}

func Install(name, display, exePath string, args ...string) error {
	if os.Geteuid() != 0 {
		return errors.New("run this as root (for example with sudo)")
	}
	unit := fmt.Sprintf(`[Unit]
Description=%s
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=%s %s
Restart=on-failure
RestartSec=30
NoNewPrivileges=yes
ProtectHome=yes
PrivateTmp=yes
ProtectSystem=full
ReadWritePaths=/etc/stackprime

[Install]
WantedBy=multi-user.target
`, display, exePath, strings.Join(args, " "))
	path := "/etc/systemd/system/" + name + ".service"
	if err := os.WriteFile(path, []byte(unit), 0o644); err != nil {
		return err
	}
	if err := systemctl("daemon-reload"); err != nil {
		return err
	}
	return systemctl("enable", "--now", name+".service")
}

func Uninstall(name string) error {
	if os.Geteuid() != 0 {
		return errors.New("run this as root (for example with sudo)")
	}
	_ = systemctl("disable", "--now", name+".service")
	if err := os.Remove("/etc/systemd/system/" + name + ".service"); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return systemctl("daemon-reload")
}

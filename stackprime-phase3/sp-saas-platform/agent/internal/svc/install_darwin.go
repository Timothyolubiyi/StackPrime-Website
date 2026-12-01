//go:build darwin

package svc

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

func label(name string) string { return "com.stackprime." + name }

func Install(name, display, exePath string, args ...string) error {
	if os.Geteuid() != 0 {
		return errors.New("run this as root (for example with sudo)")
	}
	var argXML strings.Builder
	for _, a := range append([]string{exePath}, args...) {
		argXML.WriteString("    <string>" + a + "</string>\n")
	}
	plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>%s</string>
  <key>ProgramArguments</key>
  <array>
%s  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardErrorPath</key><string>/var/log/%s.log</string>
  <key>StandardOutPath</key><string>/var/log/%s.log</string>
</dict>
</plist>
`, label(name), argXML.String(), name, name)
	path := "/Library/LaunchDaemons/" + label(name) + ".plist"
	if err := os.WriteFile(path, []byte(plist), 0o644); err != nil {
		return err
	}
	if out, err := exec.Command("launchctl", "bootstrap", "system", path).CombinedOutput(); err != nil {
		return fmt.Errorf("launchctl bootstrap: %v: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func Uninstall(name string) error {
	if os.Geteuid() != 0 {
		return errors.New("run this as root (for example with sudo)")
	}
	_ = exec.Command("launchctl", "bootout", "system/"+label(name)).Run()
	if err := os.Remove("/Library/LaunchDaemons/" + label(name) + ".plist"); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

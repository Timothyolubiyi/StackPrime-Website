// Package store keeps the device credential on disk, readable only by administrators.
package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

var ErrNotEnrolled = errors.New("this computer is not enrolled yet. Run the enrol command first")

type Record struct {
	Server     string    `json:"server"`
	DeviceID   string    `json:"deviceId"`
	Credential string    `json:"credential"`
	Product    string    `json:"product"`
	EnrolledAt time.Time `json:"enrolledAt"`
}

// Dir is where this product's agent keeps its data: a system folder that ordinary users cannot read.
func Dir(product string) string {
	switch runtime.GOOS {
	case "windows":
		base := os.Getenv("ProgramData")
		if base == "" {
			base = `C:\ProgramData`
		}
		return filepath.Join(base, "StackPrime", product)
	case "darwin":
		return filepath.Join("/Library/Application Support/StackPrime", product)
	default:
		return filepath.Join("/etc/stackprime", product)
	}
}

func path(dir string) string { return filepath.Join(dir, "agent.json") }

// Save writes the record atomically and restricts who can read it.
func Save(dir string, r Record) error {
	return save(dir, r, lockDown)
}

// save writes the record atomically using the supplied file permission function.
func save(dir string, r Record, restrict func(string) error) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}

	data, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return err
	}

	tmp := path(dir) + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}

	if err := restrict(tmp); err != nil {
		_ = os.Remove(tmp)
		return err
	}

	if err := os.Rename(tmp, path(dir)); err != nil {
		_ = os.Remove(tmp)
		return err
	}

	return nil
}

func Load(dir string) (Record, error) {
	var r Record
	data, err := os.ReadFile(path(dir))
	if errors.Is(err, os.ErrNotExist) {
		return r, ErrNotEnrolled
	}
	if err != nil {
		return r, err
	}
	if err := json.Unmarshal(data, &r); err != nil {
		return r, fmt.Errorf("the saved enrolment is damaged: %w", err)
	}
	if r.Server == "" || r.Credential == "" {
		return r, ErrNotEnrolled
	}
	return r, nil
}

func Delete(dir string) error {
	err := os.Remove(path(dir))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// lockDown limits the file to administrators. On Windows that means removing inherited permissions and
// granting only SYSTEM (S-1-5-18) and Administrators (S-1-5-32-544).
func lockDown(file string) error {
	if runtime.GOOS != "windows" {
		return os.Chmod(file, 0o600)
	}
	out, err := exec.Command("icacls", file, "/inheritance:r", "/grant:r", "*S-1-5-18:F", "*S-1-5-32-544:F").CombinedOutput()
	if err != nil {
		return fmt.Errorf("could not restrict access to %s (run as administrator): %v: %s", file, err, out)
	}
	return nil
}

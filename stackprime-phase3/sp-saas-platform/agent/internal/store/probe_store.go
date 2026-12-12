package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var ErrProbeNotConfigured = errors.New("Probe identity is not configured")

type ProbeKind string

const (
	RegionalProbe ProbeKind = "REGIONAL"
	PrivateProbe  ProbeKind = "PRIVATE"
)

type ProbeRecord struct {
	Server       string    `json:"server"`
	Kind         ProbeKind `json:"kind"`
	Credential   string    `json:"credential"`
	ConfiguredAt time.Time `json:"configuredAt"`
}

func (r ProbeRecord) Validate() error {
	if r.Kind != RegionalProbe && r.Kind != PrivateProbe {
		return errors.New("Probe kind must be REGIONAL or PRIVATE")
	}
	if strings.TrimSpace(r.Server) == "" {
		return errors.New("Probe server is required")
	}
	if strings.ContainsAny(r.Credential, " \t\r\n") {
		return errors.New("Probe credential contains whitespace")
	}
	parts := strings.Split(r.Credential, ".")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return errors.New("Probe credential must have the format ID.SECRET")
	}
	return nil
}

func SaveProbe(dir string, record ProbeRecord) error {
	if err := record.Validate(); err != nil {
		return err
	}
	if record.ConfiguredAt.IsZero() {
		record.ConfiguredAt = time.Now().UTC()
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create Probe data directory: %w", err)
	}

	data, err := json.MarshalIndent(record, "", "  ")
	if err != nil {
		return err
	}

	path := filepath.Join(dir, "probe.json")
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("create Probe credential file: %w", err)
	}
	if _, err = f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err = f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err = f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err = os.Chmod(tmp, 0o600); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err = os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("install Probe credential file: %w", err)
	}
	if err = lockDown(path); err != nil {
		_ = os.Remove(path)
		return fmt.Errorf("secure Probe credential file: %w", err)
	}
	return nil
}
func LoadProbe(dir string) (ProbeRecord, error) {
	var record ProbeRecord
	data, err := os.ReadFile(filepath.Join(dir, "probe.json"))
	if errors.Is(err, os.ErrNotExist) {
		return record, ErrProbeNotConfigured
	}
	if err != nil {
		return record, err
	}
	if err := json.Unmarshal(data, &record); err != nil {
		return record, fmt.Errorf("Probe credential file is damaged: %w", err)
	}
	if err := record.Validate(); err != nil {
		return record, fmt.Errorf("Probe credential file is invalid: %w", err)
	}
	return record, nil
}

func DeleteProbe(dir string) error {
	err := os.Remove(filepath.Join(dir, "probe.json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

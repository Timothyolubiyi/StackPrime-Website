package store

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestProbeCredentialSaveAndLoad(t *testing.T) {
	dir := t.TempDir()
	want := ProbeRecord{
		Server:     "https://app.example",
		Kind:       RegionalProbe,
		Credential: "probe-id.probe-secret",
	}
	if err := SaveProbe(dir, want); err != nil {
		t.Fatal(err)
	}
	got, err := LoadProbe(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got.Server != want.Server || got.Kind != want.Kind || got.Credential != want.Credential {
		t.Fatalf("loaded Probe record does not match saved record")
	}
	if _, err := os.Stat(filepath.Join(dir, "probe.json.tmp")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("temporary credential file remains")
	}
}

func TestProbeCredentialFilePermissions(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows permissions are applied through the existing ACL lockdown")
	}
	dir := t.TempDir()
	if err := SaveProbe(dir, ProbeRecord{
		Server: "https://app.example", Kind: PrivateProbe, Credential: "id.secret",
	}); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(dir, "probe.json"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("permissions = %o, want 600", info.Mode().Perm())
	}
}

func TestProbeCredentialValidationAndMissingRecord(t *testing.T) {
	dir := t.TempDir()
	if _, err := LoadProbe(dir); !errors.Is(err, ErrProbeNotConfigured) {
		t.Fatalf("expected ErrProbeNotConfigured, got %v", err)
	}
	if err := SaveProbe(dir, ProbeRecord{
		Server: "https://app.example", Kind: RegionalProbe, Credential: "invalid",
	}); err == nil {
		t.Fatal("invalid credential was accepted")
	}
}

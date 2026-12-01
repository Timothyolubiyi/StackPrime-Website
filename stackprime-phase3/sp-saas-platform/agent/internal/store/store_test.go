package store

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func saveForTest(dir string, r Record) error {
	return save(dir, r, func(string) error {
		return nil
	})
}

func TestSaveThenLoad(t *testing.T) {
	dir := t.TempDir()
	want := Record{Server: "https://app.example", DeviceID: "d1", Credential: "d1.secret", Product: "sp-fast", EnrolledAt: time.Now().UTC().Truncate(time.Second)}
	if err := saveForTest(dir, want); err != nil {
		t.Fatal(err)
	}
	got, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got.Server != want.Server || got.DeviceID != want.DeviceID || got.Credential != want.Credential || !got.EnrolledAt.Equal(want.EnrolledAt) {
		t.Errorf("got %+v, want %+v", got, want)
	}
	if _, err := os.Stat(filepath.Join(dir, "agent.json.tmp")); err == nil {
		t.Errorf("the temporary file should not be left behind")
	}
}

func TestTheCredentialFileIsNotReadableByOthers(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows permissions are set with icacls, not file modes")
	}
	dir := t.TempDir()
	if err := Save(dir, Record{Server: "https://x", Credential: "c"}); err != nil {
		t.Fatal(err)
	}
	st, err := os.Stat(filepath.Join(dir, "agent.json"))
	if err != nil {
		t.Fatal(err)
	}
	if st.Mode().Perm() != 0o600 {
		t.Errorf("mode = %v, want 0600", st.Mode().Perm())
	}
}

func TestNotEnrolledAndDelete(t *testing.T) {
	dir := t.TempDir()
	if _, err := Load(dir); !errors.Is(err, ErrNotEnrolled) {
		t.Errorf("expected ErrNotEnrolled, got %v", err)
	}
	if err := Delete(dir); err != nil {
		t.Errorf("deleting nothing should not fail: %v", err)
	}
	if err := saveForTest(dir, Record{Server: "https://x", Credential: "c"}); err != nil {
		t.Fatal(err)
	}
	if err := Delete(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(dir); !errors.Is(err, ErrNotEnrolled) {
		t.Errorf("expected ErrNotEnrolled after delete, got %v", err)
	}
}

func TestADamagedFileIsNotMistakenForNoEnrolment(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "agent.json"), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := Load(dir)
	if err == nil || errors.Is(err, ErrNotEnrolled) {
		t.Errorf("expected a 'damaged' error, got %v", err)
	}
}

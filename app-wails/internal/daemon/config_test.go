package daemon

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestSaveAndLoadConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nested", "config.json")
	cfg := Config{ServerURL: "http://127.0.0.1:4010/", Token: "wp_daemon_abcdefghijklmnop", RuntimeName: "rt", MaxConcurrent: 4}
	if err := SaveConfig(cfg, path); err != nil {
		t.Fatalf("SaveConfig: %v", err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatalf("stat: %v", err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("expected 0600 permissions, got %o", info.Mode().Perm())
	}
	raw, _ := os.ReadFile(path)
	var onDisk map[string]any
	_ = json.Unmarshal(raw, &onDisk)
	if onDisk["serverUrl"] != "http://127.0.0.1:4010" {
		t.Fatalf("expected normalized serverUrl, got %v", onDisk["serverUrl"])
	}
	loaded, err := LoadConfig(path)
	if err != nil {
		t.Fatalf("LoadConfig: %v", err)
	}
	if loaded.Token != cfg.Token || loaded.RuntimeName != "rt" || loaded.MaxConcurrent != 4 {
		t.Fatalf("unexpected loaded config: %+v", loaded)
	}
}

func TestLoadConfigRejectsIncompleteAndClamps(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "config.json")
	_ = os.WriteFile(path, []byte(`{"serverUrl":"http://x"}`), 0o600)
	if _, err := LoadConfig(path); err == nil {
		t.Fatal("expected error for config missing token")
	}
	_ = os.WriteFile(path, []byte(`{"serverUrl":"http://x","token":"wp_daemon_1234567890abcdef","maxConcurrent":99}`), 0o600)
	loaded, err := LoadConfig(path)
	if err != nil {
		t.Fatalf("LoadConfig: %v", err)
	}
	if loaded.MaxConcurrent != 10 {
		t.Fatalf("expected clamped maxConcurrent 10, got %d", loaded.MaxConcurrent)
	}
	if _, err := LoadConfig(filepath.Join(dir, "missing.json")); err == nil {
		t.Fatal("expected error for missing config")
	}
}

func TestResolveEnvOverrides(t *testing.T) {
	cfg := &Config{ServerURL: "http://file:4000/", Token: "file-token"}
	t.Setenv("WORKING_PLANE_SERVER_URL", " http://env:5000/// ")
	t.Setenv("WORKING_PLANE_DAEMON_TOKEN", " env-token ")
	if got := ResolveServerURL(cfg); got != "http://env:5000" {
		t.Fatalf("unexpected server url %q", got)
	}
	if got := ResolveToken(cfg); got != "env-token" {
		t.Fatalf("unexpected token %q", got)
	}
	t.Setenv("WORKING_PLANE_SERVER_URL", "")
	t.Setenv("WORKING_PLANE_DAEMON_TOKEN", "")
	if got := ResolveServerURL(cfg); got != "http://file:4000" {
		t.Fatalf("unexpected fallback server url %q", got)
	}
	if got := ResolveToken(cfg); got != "file-token" {
		t.Fatalf("unexpected fallback token %q", got)
	}
	if got := ResolveServerURL(nil); got != DefaultServerURL {
		t.Fatalf("unexpected default server url %q", got)
	}
}

func TestClampMaxConcurrent(t *testing.T) {
	cases := map[int]int{-1: 2, 0: 2, 1: 1, 5: 5, 10: 10, 11: 10}
	for in, want := range cases {
		if got := ClampMaxConcurrent(in); got != want {
			t.Fatalf("ClampMaxConcurrent(%d)=%d want %d", in, got, want)
		}
	}
}

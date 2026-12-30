package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestParseServerURL(t *testing.T) {
	valid := map[string]string{
		"https://example.ts.net:8443":      "https://example.ts.net:8443/",
		"  http://127.0.0.1:4100  ":        "http://127.0.0.1:4100/",
		"example.ts.net:8443/":             "https://example.ts.net:8443/",
		"https://host/\u200bpath":          "https://host/path",
		"HTTPS://Host.TS.net:8443/app?a=1": "https://Host.TS.net:8443/app?a=1",
	}
	for raw, want := range valid {
		got, err := parseServerURL(raw)
		if err != nil {
			t.Fatalf("parseServerURL(%q) error: %v", raw, err)
		}
		if got != want {
			t.Fatalf("parseServerURL(%q)=%q want %q", raw, got, want)
		}
	}
	for _, raw := range []string{"", "   ", "ftp://host/", "https://", "http:///nohost"} {
		if _, err := parseServerURL(raw); err == nil {
			t.Fatalf("expected error for %q", raw)
		}
	}
}

func TestProbeURL(t *testing.T) {
	okServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer okServer.Close()
	result, err := probeURL(okServer.URL+"/", 2000)
	if err != nil {
		t.Fatalf("probe ok: %v", err)
	}
	if result.Status != 200 || result.URL != okServer.URL+"/" {
		t.Fatalf("unexpected probe result: %+v", result)
	}

	badServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer badServer.Close()
	if _, err := probeURL(badServer.URL+"/", 2000); err == nil || !strings.Contains(err.Error(), "HTTP 502") {
		t.Fatalf("expected HTTP 502 error, got %v", err)
	}

	slowServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(250 * time.Millisecond)
	}))
	defer slowServer.Close()
	if _, err := probeURL(slowServer.URL+"/", 50); err == nil || !strings.Contains(err.Error(), "连接超时") {
		t.Fatalf("expected timeout error, got %v", err)
	}
}

func TestStoreAndSecretFile(t *testing.T) {
	dir := t.TempDir()
	storePath := filepath.Join(dir, "store.json")
	secretPath := filepath.Join(dir, "secret-token")
	t.Setenv("WORKING_PLANE_WAILS_STORE", storePath)
	t.Setenv("WORKING_PLANE_WAILS_SECRET_FILE", secretPath)

	store := loadStore()
	if store.serverURL() != "" || !store.daemonEnabled() {
		t.Fatalf("unexpected default store state")
	}
	if err := store.setServerURL("http://127.0.0.1:4000/"); err != nil {
		t.Fatal(err)
	}
	if err := store.setDaemonEnabled(false); err != nil {
		t.Fatal(err)
	}
	if err := store.setMaxConcurrent(4); err != nil {
		t.Fatal(err)
	}
	reloaded := loadStore()
	if reloaded.serverURL() != "http://127.0.0.1:4000/" || reloaded.daemonEnabled() {
		t.Fatalf("store did not persist: %+v", reloaded)
	}
	if n, ok := reloaded.maxConcurrent(); !ok || n != 4 {
		t.Fatalf("expected maxConcurrent 4, got %d", n)
	}
	info, err := os.Stat(storePath)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("expected store 0600, got %o", info.Mode().Perm())
	}

	token := "wp_daemon_abcdefghijklmnop"
	if err := storeDaemonToken(token); err != nil {
		t.Fatalf("storeDaemonToken: %v", err)
	}
	if got := storedDaemonToken(); got != token {
		t.Fatalf("storedDaemonToken=%q want %q", got, token)
	}
}

func TestFetchServerRuntimes(t *testing.T) {
	var gotAuth string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("authorization")
		w.Header().Set("content-type", "application/json")
		_, _ = w.Write([]byte(`{"data":{"localRuntimes":[{"id":"rt-1","name":"dev","os":"darwin","arch":"arm64","online":true,"activeRunCount":2,"lastHeartbeatAt":"2026-01-01T00:00:00Z","tools":[{"tool":"pi","version":"1.2.3","available":true}]}]}}`))
	}))
	defer server.Close()
	runtimes, errMsg := fetchServerRuntimes(server.URL, "wp_daemon_tok")
	if errMsg != nil {
		t.Fatalf("unexpected error %v", *errMsg)
	}
	if gotAuth != "Bearer wp_daemon_tok" {
		t.Fatalf("unexpected auth header %q", gotAuth)
	}
	if len(runtimes) != 1 || runtimes[0].Name != "dev" || !runtimes[0].Online || runtimes[0].ActiveRunCount != 2 {
		t.Fatalf("unexpected runtimes: %+v", runtimes)
	}
	if len(runtimes[0].Tools) != 1 || runtimes[0].Tools[0].Tool != "pi" || runtimes[0].Tools[0].Version == nil || *runtimes[0].Tools[0].Version != "1.2.3" {
		t.Fatalf("unexpected tools: %+v", runtimes[0].Tools)
	}

	errorServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("content-type", "application/json")
		_, _ = w.Write([]byte(`{"errors":[{"message":"unauthorized"}]}`))
	}))
	defer errorServer.Close()
	if _, errMsg := fetchServerRuntimes(errorServer.URL, "tok"); errMsg == nil || *errMsg != "unauthorized" {
		t.Fatalf("expected unauthorized error, got %v", errMsg)
	}
}

func TestDaemonManagerResolveTargetAndConfigure(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("WORKING_PLANE_WAILS_STORE", filepath.Join(dir, "store.json"))
	t.Setenv("WORKING_PLANE_WAILS_SECRET_FILE", filepath.Join(dir, "secret-token"))
	configPath := filepath.Join(dir, "daemon-config.json")
	t.Setenv("WORKING_PLANE_DAEMON_CONFIG", configPath)
	t.Setenv("WORKING_PLANE_SERVER_URL", "")
	t.Setenv("WORKING_PLANE_DAEMON_TOKEN", "")

	store := loadStore()
	_ = store.setServerURL("http://saved:4000/")
	_ = store.setDaemonEnabled(false)
	_ = os.WriteFile(configPath, []byte(`{"serverUrl":"http://config:5000","token":"config-token","maxConcurrent":4,"runtimeId":"rt-saved","runtimeName":"cfg-rt"}`), 0o600)
	_ = storeDaemonToken("wp_daemon_testsavedtoken1234")

	manager := newDaemonManager(store)
	target := manager.resolveTarget()
	if target.serverURL != "http://saved:4000/" {
		t.Fatalf("expected saved URL to win, got %q", target.serverURL)
	}
	if target.token != "wp_daemon_testsavedtoken1234" || target.tokenSource != "keychain" {
		t.Fatalf("unexpected token source: %+v", target)
	}
	if target.enabled || !target.configured || target.maxConcurrent != 4 {
		t.Fatalf("unexpected target: %+v", target)
	}
	if target.runtimeID != "rt-saved" || target.runtimeName != "cfg-rt" {
		t.Fatalf("expected config metadata, got %+v", target)
	}

	// Fallback to config token when no keychain secret exists.
	t.Setenv("WORKING_PLANE_WAILS_SECRET_FILE", filepath.Join(dir, "missing-secret"))
	target = manager.resolveTarget()
	if target.token != "config-token" || target.tokenSource != "config" || target.configured {
		t.Fatalf("expected config token fallback, got %+v", target)
	}

	// ConfigureDaemon validates inputs and saves to store/secret without starting daemon.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("content-type", "application/json")
		_, _ = w.Write([]byte(`{"data":{"localRuntimes":[]}}`))
	}))
	defer server.Close()
	t.Setenv("WORKING_PLANE_WAILS_SECRET_FILE", filepath.Join(dir, "secret-token2"))
	if _, err := manager.configure("bad-token", server.URL, false, 0); err == nil {
		t.Fatal("expected invalid token error")
	}
	if _, err := manager.configure("wp_daemon_validtoken12345678", server.URL, false, 99); err == nil {
		t.Fatal("expected concurrency validation error")
	}
	status, err := manager.configure("wp_daemon_validtoken12345678", server.URL, false, 5)
	if err != nil {
		t.Fatalf("configure: %v", err)
	}
	if status.Enabled || !status.Configured || status.Running || status.MaxConcurrent != 5 {
		t.Fatalf("unexpected status: %+v", status)
	}
	if status.ServerURL != server.URL+"/" {
		t.Fatalf("unexpected server URL %q", status.ServerURL)
	}
	if !status.Embedded || !status.ExeAvailable {
		t.Fatalf("expected embedded daemon flags, got %+v", status)
	}
	if err := manager.start(false); err != nil {
		t.Fatalf("auto-start disabled should be no-op: %v", err)
	}
	if manager.runningState() {
		t.Fatal("daemon must not start when auto-start is disabled")
	}
}

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// Store persists desktop shell settings (server URL, daemon auto-start,
// concurrency) in a 0600 JSON file.
type Store struct {
	mu   sync.Mutex
	path string
	data storeData
}

type storeData struct {
	ServerURL           string `json:"serverUrl,omitempty"`
	DaemonEnabled       *bool  `json:"daemonEnabled,omitempty"`
	DaemonMaxConcurrent *int   `json:"daemonMaxConcurrent,omitempty"`
}

func defaultStorePath() string {
	if custom := strings.TrimSpace(os.Getenv("WORKING_PLANE_WAILS_STORE")); custom != "" {
		return custom
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		home = "."
	}
	return filepath.Join(home, ".workingplane-wails", "store.json")
}

func loadStore() *Store {
	store := &Store{path: defaultStorePath()}
	raw, err := os.ReadFile(store.path)
	if err == nil {
		_ = json.Unmarshal(raw, &store.data)
	}
	return store
}

func (s *Store) saveLocked() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return err
	}
	payload, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	payload = append(payload, '\n')
	if err := os.WriteFile(s.path, payload, 0o600); err != nil {
		return err
	}
	_ = os.Chmod(s.path, 0o600)
	return nil
}

func (s *Store) serverURL() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return strings.TrimSpace(s.data.ServerURL)
}

func (s *Store) setServerURL(url string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.ServerURL = url
	return s.saveLocked()
}

func (s *Store) daemonEnabled() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.DaemonEnabled == nil {
		return true
	}
	return *s.data.DaemonEnabled
}

func (s *Store) setDaemonEnabled(enabled bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	value := enabled
	s.data.DaemonEnabled = &value
	return s.saveLocked()
}

func (s *Store) maxConcurrent() (int, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.DaemonMaxConcurrent == nil {
		return 0, false
	}
	return *s.data.DaemonMaxConcurrent, true
}

func (s *Store) setMaxConcurrent(n int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	value := n
	s.data.DaemonMaxConcurrent = &value
	return s.saveLocked()
}

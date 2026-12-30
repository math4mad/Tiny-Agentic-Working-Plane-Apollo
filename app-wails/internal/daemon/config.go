// Package daemon implements the Working Plane local CLI daemon in Go.
//
// It is embedded in the Wails desktop backend and can also be run as a CLI
// (`Working Plane start|login|status`). Config lives in
// ~/.workingplane-daemon/config.json (0600) so it is interchangeable with the
// TypeScript daemon's CLI login flow.
package daemon

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

// DefaultServerURL is used when neither env nor config specifies a server.
const DefaultServerURL = "http://127.0.0.1:4000"

// Config is the persisted daemon configuration. It only holds the server URL,
// daemon token and non-sensitive runtime metadata; CLI tools keep their own
// credentials.
type Config struct {
	ServerURL     string `json:"serverUrl"`
	Token         string `json:"token"`
	WorkspaceID   string `json:"workspaceId,omitempty"`
	RuntimeID     string `json:"runtimeId,omitempty"`
	RuntimeName   string `json:"runtimeName,omitempty"`
	PollMs        int    `json:"pollMs,omitempty"`
	MaxConcurrent int    `json:"maxConcurrent,omitempty"`
}

// DefaultConfigPath returns WORKING_PLANE_DAEMON_CONFIG or
// ~/.workingplane-daemon/config.json.
func DefaultConfigPath() string {
	if custom := strings.TrimSpace(os.Getenv("WORKING_PLANE_DAEMON_CONFIG")); custom != "" {
		return custom
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		home = "."
	}
	return filepath.Join(home, ".workingplane-daemon", "config.json")
}

// NormalizeServerURL strips surrounding whitespace and trailing slashes.
func NormalizeServerURL(raw string) string {
	return strings.TrimRight(strings.TrimSpace(raw), "/")
}

// ClampMaxConcurrent clamps a concurrency value to 1..10 (default 2 when n<=0).
func ClampMaxConcurrent(n int) int {
	if n <= 0 {
		return 2
	}
	if n > 10 {
		return 10
	}
	return n
}

// LoadConfig reads and parses a daemon config file.
func LoadConfig(path string) (*Config, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var cfg Config
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return nil, err
	}
	if cfg.ServerURL == "" || cfg.Token == "" {
		return nil, os.ErrInvalid
	}
	cfg.ServerURL = NormalizeServerURL(cfg.ServerURL)
	if cfg.MaxConcurrent > 0 {
		cfg.MaxConcurrent = ClampMaxConcurrent(cfg.MaxConcurrent)
	}
	return &cfg, nil
}

// SaveConfig writes the config with 0700 directory / 0600 file permissions.
func SaveConfig(cfg Config, path string) error {
	cfg.ServerURL = NormalizeServerURL(cfg.ServerURL)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	payload, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	payload = append(payload, '\n')
	if err := os.WriteFile(path, payload, 0o600); err != nil {
		return err
	}
	_ = os.Chmod(path, 0o600)
	return nil
}

// ResolveServerURL returns the env override, then config, then default.
func ResolveServerURL(cfg *Config) string {
	if env := strings.TrimSpace(os.Getenv("WORKING_PLANE_SERVER_URL")); env != "" {
		return NormalizeServerURL(env)
	}
	if cfg != nil && cfg.ServerURL != "" {
		return NormalizeServerURL(cfg.ServerURL)
	}
	return DefaultServerURL
}

// ResolveToken returns the env override, then config, then empty.
func ResolveToken(cfg *Config) string {
	if env := strings.TrimSpace(os.Getenv("WORKING_PLANE_DAEMON_TOKEN")); env != "" {
		return env
	}
	if cfg != nil {
		return strings.TrimSpace(cfg.Token)
	}
	return ""
}

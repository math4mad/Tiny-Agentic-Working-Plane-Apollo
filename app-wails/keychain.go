package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

const (
	keychainService = "com.workingplane.desktop"
	keychainAccount = "workingPlaneDaemonToken"
)

// secretFilePathOverride lets tests redirect secret storage to a temp file:
// WORKING_PLANE_WAILS_SECRET_FILE=/path/to/file.
func secretFilePathOverride() string {
	return strings.TrimSpace(os.Getenv("WORKING_PLANE_WAILS_SECRET_FILE"))
}

func fallbackSecretPath() string {
	if path := secretFilePathOverride(); path != "" {
		return path
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		home = "."
	}
	return filepath.Join(home, ".workingplane-wails", "secret-token")
}

// storedDaemonToken reads the daemon token from the system keychain. On macOS
// this uses the built-in `security` CLI (generic password item); on other
// platforms it falls back to a 0600 file under the app data directory.
func storedDaemonToken() string {
	if path := secretFilePathOverride(); path != "" {
		raw, err := os.ReadFile(path)
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(raw))
	}
	if runtime.GOOS == "darwin" {
		out, err := exec.Command("security", "find-generic-password", "-s", keychainService, "-a", keychainAccount, "-w").Output()
		if err != nil {
			return ""
		}
		return strings.TrimSpace(string(out))
	}
	raw, err := os.ReadFile(fallbackSecretPath())
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

// storeDaemonToken saves the daemon token in the system keychain.
func storeDaemonToken(token string) error {
	if path := secretFilePathOverride(); path != "" {
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			return err
		}
		if err := os.WriteFile(path, []byte(token+"\n"), 0o600); err != nil {
			return err
		}
		return os.Chmod(path, 0o600)
	}
	if runtime.GOOS == "darwin" {
		cmd := exec.Command(
			"security", "add-generic-password", "-U",
			"-s", keychainService,
			"-a", keychainAccount,
			"-w", token,
		)
		if out, err := cmd.CombinedOutput(); err != nil {
			msg := strings.TrimSpace(string(out))
			if msg == "" {
				msg = err.Error()
			}
			return fmt.Errorf("%s", msg)
		}
		return nil
	}
	path := fallbackSecretPath()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(path, []byte(token+"\n"), 0o600); err != nil {
		return err
	}
	return os.Chmod(path, 0o600)
}

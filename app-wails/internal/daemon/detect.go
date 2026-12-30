package daemon

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// LocalCliToolInfo mirrors the GraphQL LocalCliToolInput type.
type LocalCliToolInfo struct {
	Tool      string  `json:"tool"`
	Version   *string `json:"version"`
	Available bool    `json:"available"`
}

func isExecutable(path string) bool {
	info, err := os.Stat(path)
	if err != nil || info.IsDir() {
		return false
	}
	if runtime.GOOS == "windows" {
		return true
	}
	return info.Mode().Perm()&0o111 != 0
}

// FindExecutable resolves a binary name/path on PATH.
func FindExecutable(name string) string {
	if strings.ContainsAny(name, `/\`) || filepath.IsAbs(name) {
		if isExecutable(name) {
			return name
		}
		return ""
	}
	pathEnv := os.Getenv("PATH")
	extensions := []string{""}
	if runtime.GOOS == "windows" {
		pathExt := os.Getenv("PATHEXT")
		if pathExt == "" {
			pathExt = ".EXE;.CMD;.BAT;.COM"
		}
		extensions = extensions[:0]
		for _, ext := range strings.Split(pathExt, ";") {
			if ext != "" {
				extensions = append(extensions, ext)
			}
		}
	}
	for _, dir := range filepath.SplitList(pathEnv) {
		if dir == "" {
			continue
		}
		for _, ext := range extensions {
			candidateName := name
			if runtime.GOOS == "windows" && ext != "" && !strings.HasSuffix(strings.ToLower(name), strings.ToLower(ext)) {
				candidateName = name + ext
			}
			candidate := filepath.Join(dir, candidateName)
			if isExecutable(candidate) {
				return candidate
			}
		}
	}
	return ""
}

func readVersion(binary string) *string {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, binary, "--version")
	configureProcessGroup(cmd)
	out, err := cmd.CombinedOutput()
	raw := strings.TrimSpace(string(out))
	if raw == "" && err != nil {
		return nil
	}
	for _, line := range strings.Split(raw, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if len(trimmed) > 80 {
			trimmed = trimmed[:80]
		}
		return &trimmed
	}
	return nil
}

// DetectLocalCliTools detects pi and opencode and their versions.
func DetectLocalCliTools() []LocalCliToolInfo {
	tools := []struct {
		tool       string
		env        string
		defaultBin string
	}{
		{"pi", "WORKING_PLANE_PI_BIN", "pi"},
		{"opencode", "WORKING_PLANE_OPENCODE_BIN", "opencode"},
	}
	result := make([]LocalCliToolInfo, 0, len(tools))
	for _, item := range tools {
		configured := strings.TrimSpace(os.Getenv(item.env))
		if configured == "" {
			configured = item.defaultBin
		}
		binary := FindExecutable(configured)
		if binary == "" {
			result = append(result, LocalCliToolInfo{Tool: item.tool, Version: nil, Available: false})
			continue
		}
		result = append(result, LocalCliToolInfo{Tool: item.tool, Version: readVersion(binary), Available: true})
	}
	return result
}

// AugmentPath adds common user CLI directories to PATH so pi/opencode/git can
// be found when launched from Finder or a desktop environment.
func AugmentPath() {
	if runtime.GOOS == "windows" {
		return
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		home = "."
	}
	extras := []string{
		filepath.Join(home, ".local", "bin"),
		filepath.Join(home, ".opencode", "bin"),
		filepath.Join(home, ".bun", "bin"),
		filepath.Join(home, ".npm-global", "bin"),
		"/opt/homebrew/bin",
		"/usr/local/bin",
	}
	seen := map[string]bool{}
	merged := make([]string, 0, len(extras)+8)
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		if dir == "" || seen[dir] {
			continue
		}
		seen[dir] = true
		merged = append(merged, dir)
	}
	for _, dir := range extras {
		if !seen[dir] {
			seen[dir] = true
			merged = append(merged, dir)
		}
	}
	_ = os.Setenv("PATH", strings.Join(merged, string(os.PathListSeparator)))
}

package daemon

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeScript(t *testing.T, dir, name, content string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
		t.Fatalf("write script: %v", err)
	}
	return path
}

func TestDetectLocalCliTools(t *testing.T) {
	dir := t.TempDir()
	piBin := writeScript(t, dir, "pi", "#!/bin/sh\necho 'pi 9.9.9'\n")
	t.Setenv("WORKING_PLANE_PI_BIN", piBin)
	t.Setenv("WORKING_PLANE_OPENCODE_BIN", filepath.Join(dir, "missing-opencode"))
	t.Setenv("PATH", dir)

	tools := DetectLocalCliTools()
	if len(tools) != 2 {
		t.Fatalf("expected 2 tools, got %d", len(tools))
	}
	byTool := map[string]LocalCliToolInfo{}
	for _, item := range tools {
		byTool[item.Tool] = item
	}
	pi := byTool["pi"]
	if !pi.Available || pi.Version == nil || *pi.Version != "pi 9.9.9" {
		t.Fatalf("unexpected pi info: %+v", pi)
	}
	oc := byTool["opencode"]
	if oc.Available || oc.Version != nil {
		t.Fatalf("unexpected opencode info: %+v", oc)
	}
}

func TestFindExecutable(t *testing.T) {
	dir := t.TempDir()
	bin := writeScript(t, dir, "demo-cli", "#!/bin/sh\nexit 0\n")
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	if got := FindExecutable("demo-cli"); got != bin {
		t.Fatalf("FindExecutable=demo-cli %q want %q", got, bin)
	}
	if got := FindExecutable(bin); got != bin {
		t.Fatalf("FindExecutable(abs) %q want %q", got, bin)
	}
	if got := FindExecutable("definitely-not-a-real-binary-xyz"); got != "" {
		t.Fatalf("expected empty, got %q", got)
	}
}

func TestAugmentPath(t *testing.T) {
	t.Setenv("PATH", "/usr/bin")
	AugmentPath()
	path := os.Getenv("PATH")
	if !strings.Contains(path, "/opt/homebrew/bin") || !strings.Contains(path, ".local") {
		t.Fatalf("expected augmented PATH, got %q", path)
	}
	if strings.Count(path, "/usr/bin") != 1 {
		t.Fatalf("expected deduped PATH, got %q", path)
	}
}

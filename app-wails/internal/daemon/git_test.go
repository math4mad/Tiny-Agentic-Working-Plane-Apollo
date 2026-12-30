package daemon

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func runGitCmd(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func initTestRepo(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not available")
	}
	repo := filepath.Join(t.TempDir(), "demo-repo")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	runGitCmd(t, repo, "init", "-b", "main")
	runGitCmd(t, repo, "config", "user.email", "test@example.com")
	runGitCmd(t, repo, "config", "user.name", "Test")
	if err := os.WriteFile(filepath.Join(repo, "Readme.md"), []byte("init\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGitCmd(t, repo, "add", ".")
	runGitCmd(t, repo, "commit", "-m", "init")
	return repo
}

func TestPrepareAndFinalizeWorktree(t *testing.T) {
	repo := initTestRepo(t)
	prepared, err := PrepareWorktree(PrepareWorktreeInput{
		RepoURL:       "https://example.com/demo.git",
		LocalPath:     repo,
		DefaultBranch: "main",
		BranchName:    "wp/task-1",
		RunID:         "run-12345678",
	})
	if err != nil {
		t.Fatalf("PrepareWorktree: %v", err)
	}
	defer func() {
		_ = exec.Command("git", "-C", repo, "worktree", "remove", "--force", prepared.WorktreePath).Run()
	}()
	wantParent := filepath.Join(filepath.Dir(repo), filepath.Base(repo)+"-worktrees")
	if filepath.Dir(prepared.WorktreePath) != wantParent {
		t.Fatalf("unexpected worktree parent: %s want %s", filepath.Dir(prepared.WorktreePath), wantParent)
	}
	if prepared.Branch != "wp/task-1" || prepared.StartCommit == "" {
		t.Fatalf("unexpected prepared worktree: %+v", prepared)
	}
	if prepared.FetchWarning == "" {
		t.Log("note: fetch warning empty because local repo has no origin (or fetch succeeded)")
	}
	if err := os.WriteFile(filepath.Join(prepared.WorktreePath, "new.txt"), []byte("hello\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	noPush := false
	finalized, err := FinalizeWorktree(FinalizeWorktreeInput{
		WorktreePath: prepared.WorktreePath,
		Branch:       prepared.Branch,
		StartCommit:  prepared.StartCommit,
		TaskTitle:    "测试任务",
		RunID:        "run-12345678",
		Push:         &noPush,
	})
	if err != nil {
		t.Fatalf("FinalizeWorktree: %v", err)
	}
	if finalized.CommitHash == nil || *finalized.CommitHash == "" {
		t.Fatalf("expected commit hash, got %+v", finalized)
	}
	foundNew := false
	for _, file := range finalized.ChangedFiles {
		if file == "new.txt" {
			foundNew = true
		}
	}
	if !foundNew {
		t.Fatalf("expected new.txt in changed files, got %v", finalized.ChangedFiles)
	}
	if finalized.Pushed {
		t.Fatalf("expected pushed=false")
	}
	status := runGitCmd(t, prepared.WorktreePath, "status", "--porcelain")
	if status != "" {
		t.Fatalf("expected clean worktree after commit, got %q", status)
	}
	// Base repo checkout must remain untouched.
	baseStatus := runGitCmd(t, repo, "status", "--porcelain")
	if baseStatus != "" {
		t.Fatalf("expected base repo untouched, got %q", baseStatus)
	}
	baseHead := runGitCmd(t, repo, "rev-parse", "HEAD")
	if baseHead != prepared.StartCommit {
		t.Fatalf("base repo HEAD changed: %s vs %s", baseHead, prepared.StartCommit)
	}
}

func TestEnsureBaseRepoRejectsNonGitDir(t *testing.T) {
	dir := t.TempDir()
	_, err := EnsureBaseRepo("https://example.com/x.git", dir)
	if err == nil || !strings.Contains(err.Error(), "不是 Git 工作树") {
		t.Fatalf("expected non-git error, got %v", err)
	}
}

func TestClonedBaseRepoFromLocalRemote(t *testing.T) {
	repo := initTestRepo(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("WORKING_PLANE_DAEMON_CONFIG", filepath.Join(home, "daemon-config.json"))
	prepared, err := PrepareWorktree(PrepareWorktreeInput{
		RepoURL:       repo,
		LocalPath:     "",
		DefaultBranch: "main",
		BranchName:    "wp/clone-task",
		RunID:         "run-clone-1",
	})
	if err != nil {
		t.Fatalf("PrepareWorktree(clone): %v", err)
	}
	defer func() {
		_ = exec.Command("git", "-C", prepared.BaseDir, "worktree", "remove", "--force", prepared.WorktreePath).Run()
	}()
	if !strings.Contains(prepared.BaseDir, filepath.Join(home, ".workingplane-daemon", "repos")) {
		t.Fatalf("unexpected clone dir %s", prepared.BaseDir)
	}
	if prepared.StartCommit == "" {
		t.Fatalf("expected start commit")
	}
	// name collision handling: second worktree with same branch gets a run suffix.
	second, err := PrepareWorktree(PrepareWorktreeInput{
		RepoURL:       repo,
		LocalPath:     "",
		DefaultBranch: "main",
		BranchName:    "wp/clone-task",
		RunID:         "run-clone-2",
	})
	if err != nil {
		t.Fatalf("second PrepareWorktree: %v", err)
	}
	defer func() {
		_ = exec.Command("git", "-C", second.BaseDir, "worktree", "remove", "--force", second.WorktreePath).Run()
	}()
	if second.Branch == prepared.Branch {
		t.Fatalf("expected second branch to be uniquified, both %s", second.Branch)
	}
	if second.WorktreePath == prepared.WorktreePath {
		t.Fatalf("expected distinct worktree paths")
	}
}

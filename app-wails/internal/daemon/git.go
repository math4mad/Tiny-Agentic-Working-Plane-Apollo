package daemon

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// GitResult is the outcome of a git command.
type GitResult struct {
	Code     int
	Stdout   string
	Stderr   string
	TimedOut bool
}

func truncateTail(s string, limit int) string {
	if len(s) <= limit {
		return s
	}
	return s[len(s)-limit:]
}

func runGit(args []string, cwd string, timeout time.Duration) GitResult {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", args...)
	if cwd != "" {
		cmd.Dir = cwd
	}
	cmd.Env = os.Environ()
	configureProcessGroup(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return GitResult{Code: -1, Stderr: err.Error()}
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	var waitErr error
	timedOut := false
	select {
	case waitErr = <-done:
	case <-ctx.Done():
		timedOut = true
		killProcessTree(cmd)
		select {
		case waitErr = <-done:
		case <-time.After(3 * time.Second):
		}
	}
	code := 0
	if waitErr != nil {
		var exitErr *exec.ExitError
		if errors.As(waitErr, &exitErr) {
			code = exitErr.ExitCode()
		} else {
			code = -1
		}
	}
	return GitResult{
		Code:     code,
		Stdout:   truncateTail(stdout.String(), 512_000),
		Stderr:   truncateTail(stderr.String(), 256_000),
		TimedOut: timedOut,
	}
}

var (
	urlCredentialRE = regexp.MustCompile(`(\b[a-zA-Z][a-zA-Z0-9+.-]*://)([^/\s:@]+):([^/\s@]+)@`)
	bearerRE        = regexp.MustCompile(`(?i)Bearer\s+\S+`)
	whitespaceRE    = regexp.MustCompile(`\s+`)
)

func sanitizeGitNote(text string) string {
	text = urlCredentialRE.ReplaceAllString(text, "$1[redacted]@")
	text = bearerRE.ReplaceAllString(text, "Bearer [redacted]")
	text = whitespaceRE.ReplaceAllString(text, " ")
	text = strings.TrimSpace(text)
	runes := []rune(text)
	if len(runes) > 600 {
		text = string(runes[:600])
	}
	return text
}

func failMessage(prefix string, result GitResult) string {
	detail := sanitizeGitNote(result.Stderr)
	if detail == "" {
		detail = sanitizeGitNote(result.Stdout)
	}
	if detail == "" {
		return prefix
	}
	return fmt.Sprintf("%s：%s", prefix, detail)
}

func isDirectory(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// BaseRepoInfo is the resolved base repository.
type BaseRepoInfo struct {
	BaseDir      string
	FetchWarning string
}

// EnsureBaseRepo resolves or clones the base repository without touching its worktree.
func EnsureBaseRepo(repoURL, localPath string) (BaseRepoInfo, error) {
	var baseDir string
	if strings.TrimSpace(localPath) != "" {
		baseDir = strings.TrimSpace(localPath)
		if !isDirectory(baseDir) {
			return BaseRepoInfo{}, fmt.Errorf("本地仓库路径不存在：%s", baseDir)
		}
		check := runGit([]string{"rev-parse", "--is-inside-work-tree"}, baseDir, 10*time.Second)
		if check.Code != 0 || strings.TrimSpace(check.Stdout) != "true" {
			return BaseRepoInfo{}, fmt.Errorf("本地路径不是 Git 工作树：%s", baseDir)
		}
	} else {
		home, err := os.UserHomeDir()
		if err != nil || home == "" {
			home = "."
		}
		repoRoot := filepath.Join(home, ".workingplane-daemon", "repos")
		if err := os.MkdirAll(repoRoot, 0o700); err != nil {
			return BaseRepoInfo{}, err
		}
		sum := sha256.Sum256([]byte(repoURL))
		hash := hex.EncodeToString(sum[:])[:16]
		baseDir = filepath.Join(repoRoot, hash)
		if !isDirectory(baseDir) {
			clone := runGit([]string{"clone", repoURL, baseDir}, "", 180*time.Second)
			if clone.Code != 0 {
				return BaseRepoInfo{}, errors.New(failMessage("git clone 失败", clone))
			}
		} else {
			probe := runGit([]string{"rev-parse", "--is-inside-work-tree"}, baseDir, 10*time.Second)
			if probe.Code != 0 {
				return BaseRepoInfo{}, errors.New(failMessage("本地缓存仓库无效", probe))
			}
		}
	}
	fetchWarning := ""
	fetch := runGit([]string{"fetch", "origin", "--prune"}, baseDir, 90*time.Second)
	if fetch.Code != 0 {
		detail := sanitizeGitNote(fetch.Stderr)
		if detail == "" {
			detail = sanitizeGitNote(fetch.Stdout)
		}
		fetchWarning = fmt.Sprintf("git fetch 失败（继续使用本地已有提交）：%s", detail)
	}
	return BaseRepoInfo{BaseDir: baseDir, FetchWarning: fetchWarning}, nil
}

func resolveStartRef(baseDir, defaultBranch string) (string, error) {
	candidates := []string{
		fmt.Sprintf("refs/remotes/origin/%s^{commit}", defaultBranch),
		fmt.Sprintf("refs/heads/%s^{commit}", defaultBranch),
		"HEAD^{commit}",
	}
	for _, ref := range candidates {
		result := runGit([]string{"rev-parse", "--verify", "--quiet", ref}, baseDir, 10*time.Second)
		if result.Code == 0 && strings.TrimSpace(result.Stdout) != "" {
			return strings.TrimSpace(result.Stdout), nil
		}
	}
	return "", fmt.Errorf("无法在仓库中解析基线分支：%s", defaultBranch)
}

// PrepareWorktreeInput describes one run's worktree.
type PrepareWorktreeInput struct {
	RepoURL       string
	LocalPath     string
	DefaultBranch string
	BranchName    string
	RunID         string
}

// PreparedWorktree is the ready worktree for a run.
type PreparedWorktree struct {
	WorktreePath string
	StartCommit  string
	Branch       string
	FetchWarning string
	BaseDir      string
}

var branchSlugRE = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)
var trimDashRE = regexp.MustCompile(`^-+|-+$`)

func branchSlug(branchName, runID string) string {
	slug := trimDashRE.ReplaceAllString(branchSlugRE.ReplaceAllString(branchName, "-"), "")
	if len(slug) > 80 {
		slug = slug[:80]
	}
	if slug == "" {
		short := runID
		if len(short) > 8 {
			short = short[:8]
		}
		slug = "run-" + short
	}
	return slug
}

// PrepareWorktree creates an isolated git worktree for a run.
func PrepareWorktree(input PrepareWorktreeInput) (PreparedWorktree, error) {
	base, err := EnsureBaseRepo(input.RepoURL, input.LocalPath)
	if err != nil {
		return PreparedWorktree{}, err
	}
	startCommit, err := resolveStartRef(base.BaseDir, input.DefaultBranch)
	if err != nil {
		return PreparedWorktree{}, err
	}
	parent := filepath.Join(filepath.Dir(base.BaseDir), filepath.Base(base.BaseDir)+"-worktrees")
	if err := os.MkdirAll(parent, 0o700); err != nil {
		return PreparedWorktree{}, err
	}
	slug := branchSlug(input.BranchName, input.RunID)
	branchName := input.BranchName
	worktreePath := filepath.Join(parent, slug)
	shortRun := input.RunID
	if len(shortRun) > 8 {
		shortRun = shortRun[:8]
	}
	branchExists := runGit([]string{"show-ref", "--verify", "--quiet", "refs/heads/" + branchName}, base.BaseDir, 10*time.Second)
	if branchExists.Code == 0 {
		branchName = branchName + "-" + shortRun
	}
	if _, err := os.Stat(worktreePath); err == nil {
		worktreePath = worktreePath + "-" + shortRun
	}
	add := runGit([]string{"worktree", "add", "-b", branchName, worktreePath, startCommit}, base.BaseDir, 60*time.Second)
	if add.Code != 0 {
		return PreparedWorktree{}, errors.New(failMessage("创建 git worktree 失败", add))
	}
	return PreparedWorktree{
		WorktreePath: worktreePath,
		StartCommit:  startCommit,
		Branch:       branchName,
		FetchWarning: base.FetchWarning,
		BaseDir:      base.BaseDir,
	}, nil
}

// FinalizeWorktreeInput describes the run's worktree after CLI execution.
type FinalizeWorktreeInput struct {
	WorktreePath string
	Branch       string
	StartCommit  string
	TaskTitle    string
	RunID        string
	Push         *bool
}

// FinalizedWorktree summarizes commit/push state for completeLocalRun.
type FinalizedWorktree struct {
	Branch       string
	CommitHash   *string
	ChangedFiles []string
	Pushed       bool
	GitNote      *string
	WorktreePath string
}

// FinalizeWorktree commits uncommitted changes and best-effort pushes.
func FinalizeWorktree(input FinalizeWorktreeInput) (FinalizedWorktree, error) {
	notes := make([]string, 0, 2)
	status := runGit([]string{"status", "--porcelain"}, input.WorktreePath, 30*time.Second)
	hasUncommitted := status.Code == 0 && strings.TrimSpace(status.Stdout) != ""
	if hasUncommitted {
		add := runGit([]string{"add", "-A"}, input.WorktreePath, 30*time.Second)
		if add.Code != 0 {
			detail := sanitizeGitNote(add.Stderr)
			if detail == "" {
				detail = sanitizeGitNote(add.Stdout)
			}
			notes = append(notes, "git add 失败："+detail)
		} else {
			message := "wp: " + input.TaskTitle
			if runes := []rune(message); len(runes) > 200 {
				message = string(runes[:200])
			}
			commit := runGit([]string{"commit", "-m", message}, input.WorktreePath, 60*time.Second)
			if commit.Code != 0 && regexp.MustCompile(`(?i)identity|user\.name|user\.email`).MatchString(commit.Stderr) {
				commit = runGit([]string{
					"-c", "user.name=Working Plane Daemon",
					"-c", "user.email=daemon@workingplane.local",
					"commit", "-m", message,
				}, input.WorktreePath, 60*time.Second)
			}
			if commit.Code != 0 {
				detail := sanitizeGitNote(commit.Stderr)
				if detail == "" {
					detail = sanitizeGitNote(commit.Stdout)
				}
				notes = append(notes, "git commit 失败："+detail)
			}
		}
	}
	head := runGit([]string{"rev-parse", "HEAD"}, input.WorktreePath, 10*time.Second)
	headCommit := input.StartCommit
	if head.Code == 0 {
		headCommit = strings.TrimSpace(head.Stdout)
	}
	var commitHash *string
	if headCommit != "" && headCommit != input.StartCommit {
		value := headCommit
		commitHash = &value
	}
	var diffNames GitResult
	if commitHash != nil {
		diffNames = runGit([]string{"diff", "--name-only", input.StartCommit + "..HEAD"}, input.WorktreePath, 30*time.Second)
	} else {
		diffNames = runGit([]string{"diff", "--name-only", input.StartCommit}, input.WorktreePath, 30*time.Second)
	}
	untrackedOut := ""
	if commitHash == nil {
		untracked := runGit([]string{"ls-files", "--others", "--exclude-standard"}, input.WorktreePath, 30*time.Second)
		untrackedOut = untracked.Stdout
	}
	seen := map[string]bool{}
	changedFiles := make([]string, 0)
	for _, line := range strings.Split(diffNames.Stdout+"\n"+untrackedOut, "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || seen[trimmed] {
			continue
		}
		seen[trimmed] = true
		changedFiles = append(changedFiles, trimmed)
		if len(changedFiles) >= 500 {
			break
		}
	}

	pushed := false
	shouldPush := input.Push == nil || *input.Push
	if shouldPush && commitHash != nil {
		push := runGit([]string{"push", "-u", "origin", input.Branch}, input.WorktreePath, 90*time.Second)
		if push.Code == 0 {
			pushed = true
		} else {
			detail := sanitizeGitNote(push.Stderr)
			if detail == "" {
				detail = sanitizeGitNote(push.Stdout)
			}
			notes = append(notes, "git push 失败（可稍后手动推送）："+detail)
		}
	}
	var gitNote *string
	if len(notes) > 0 {
		joined := strings.Join(notes, "；")
		if runes := []rune(joined); len(runes) > 1200 {
			joined = string(runes[:1200])
		}
		gitNote = &joined
	}
	return FinalizedWorktree{
		Branch:       input.Branch,
		CommitHash:   commitHash,
		ChangedFiles: changedFiles,
		Pushed:       pushed,
		GitNote:      gitNote,
		WorktreePath: input.WorktreePath,
	}, nil
}

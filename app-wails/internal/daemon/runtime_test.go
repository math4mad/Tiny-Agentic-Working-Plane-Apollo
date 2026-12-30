package daemon

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"
)

type runtimeMock struct {
	mu           sync.Mutex
	claims       []ClaimPayload
	claimed      map[string]bool
	active       map[string]bool
	maxActive    int
	completed    map[string]map[string]any
	failed       []map[string]any
	registerSeen int
	steerFor     string
	steerMsg     string
	steerSent    bool
	eventTypes   map[string][]string
}

func newRuntimeMock(claims []ClaimPayload) *runtimeMock {
	return &runtimeMock{
		claims:     claims,
		claimed:    map[string]bool{},
		active:     map[string]bool{},
		completed:  map[string]map[string]any{},
		eventTypes: map[string][]string{},
	}
}

func writeGraphQL(w http.ResponseWriter, data any) {
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
}

func (m *runtimeMock) handler(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Query     string         `json:"query"`
		Variables map[string]any `json:"variables"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	input, _ := body.Variables["input"].(map[string]any)
	query := body.Query
	m.mu.Lock()
	defer m.mu.Unlock()
	switch {
	case strings.Contains(query, "RegisterLocalRuntime"):
		m.registerSeen++
		writeGraphQL(w, map[string]any{"registerLocalRuntime": map[string]any{
			"id": "rt-1", "name": input["name"],
		}})
	case strings.Contains(query, "HeartbeatLocalRuntime"):
		writeGraphQL(w, map[string]any{"heartbeatLocalRuntime": map[string]any{
			"ok": true, "cancelledRunIds": []string{},
		}})
	case strings.Contains(query, "PollLocalRunCommands"):
		steering := []map[string]any{}
		if m.steerFor != "" && !m.steerSent && m.active[m.steerFor] {
			m.steerSent = true
			steering = append(steering, map[string]any{
				"runId": m.steerFor, "messageId": "msg-1", "message": m.steerMsg,
			})
		}
		writeGraphQL(w, map[string]any{"pollLocalRunCommands": map[string]any{
			"cancelledRunIds":  []string{},
			"steeringMessages": steering,
		}})
	case strings.Contains(query, "ClaimLocalRun"):
		for i := range m.claims {
			claim := &m.claims[i]
			if m.claimed[claim.RunID] {
				continue
			}
			m.claimed[claim.RunID] = true
			m.active[claim.RunID] = true
			if len(m.active) > m.maxActive {
				m.maxActive = len(m.active)
			}
			writeGraphQL(w, map[string]any{"claimLocalRun": map[string]any{
				"runId":          claim.RunID,
				"leaseId":        claim.LeaseID,
				"taskId":         claim.TaskID,
				"taskTitle":      claim.TaskTitle,
				"projectId":      "project-1",
				"cliTool":        claim.CLITool,
				"prompt":         claim.Prompt,
				"repoUrl":        claim.RepoURL,
				"baseBranch":     claim.BaseBranch,
				"worktreeBranch": claim.WorktreeBranch,
				"localPath":      claim.LocalPath,
				"timeoutMs":      claim.TimeoutMs,
			}})
			return
		}
		writeGraphQL(w, map[string]any{"claimLocalRun": nil})
	case strings.Contains(query, "AppendLocalRunEvents"):
		runID, _ := input["runId"].(string)
		events, _ := input["events"].([]any)
		for _, raw := range events {
			if ev, ok := raw.(map[string]any); ok {
				if typ, ok := ev["type"].(string); ok {
					m.eventTypes[runID] = append(m.eventTypes[runID], typ)
				}
			}
		}
		writeGraphQL(w, map[string]any{"appendLocalRunEvents": map[string]any{
			"accepted": len(events), "lastSeq": len(m.eventTypes[runID]),
		}})
	case strings.Contains(query, "CompleteLocalRun"):
		runID, _ := input["runId"].(string)
		m.completed[runID] = input
		delete(m.active, runID)
		writeGraphQL(w, map[string]any{"completeLocalRun": map[string]any{
			"taskId": "task-" + runID, "taskStatus": "review",
			"memoId": "memo-1", "submissionId": "sub-1",
			"run": map[string]any{
				"runId": runID, "lifecycleState": "completed",
				"commitHash": input["commitHash"], "pushed": input["pushed"],
			},
		}})
	case strings.Contains(query, "FailLocalRun"):
		m.failed = append(m.failed, input)
		if runID, ok := input["runId"].(string); ok {
			delete(m.active, runID)
		}
		writeGraphQL(w, map[string]any{"failLocalRun": map[string]any{
			"runId": input["runId"], "lifecycleState": "failed",
		}})
	default:
		http.Error(w, "unknown query", http.StatusBadRequest)
	}
}

func (m *runtimeMock) completedCount() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.completed)
}

func (m *runtimeMock) completedRun(runID string) map[string]any {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.completed[runID]
}

func waitFor(t *testing.T, timeout time.Duration, cond func() bool, message string) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", message)
}

func TestRunDaemonConcurrentRunsAndGit(t *testing.T) {
	repo := initTestRepo(t)
	t.Setenv("WP_FAKE_PI", "1")
	t.Setenv("WP_FAKE_PI_DELAY_MS", "400")
	t.Setenv("WP_FAKE_PI_WRITE_FILE", "agent-output.txt")
	t.Setenv("WORKING_PLANE_PI_BIN", writeSelfWrapper(t))
	t.Setenv("WORKING_PLANE_SERVER_URL", "")
	t.Setenv("WORKING_PLANE_DAEMON_TOKEN", "")

	claims := []ClaimPayload{
		{RunID: "run-1", LeaseID: "lease-1", TaskID: "task-1", TaskTitle: "任务一", CLITool: "pi",
			Prompt: "task one", RepoURL: "https://example.com/demo.git", BaseBranch: "main",
			WorktreeBranch: "wp/task-1", LocalPath: repo, TimeoutMs: 20000},
		{RunID: "run-2", LeaseID: "lease-2", TaskID: "task-2", TaskTitle: "任务二", CLITool: "pi",
			Prompt: "task two", RepoURL: "https://example.com/demo.git", BaseBranch: "main",
			WorktreeBranch: "wp/task-2", LocalPath: repo, TimeoutMs: 20000},
	}
	mock := newRuntimeMock(claims)
	server := httptest.NewServer(http.HandlerFunc(mock.handler))
	defer server.Close()

	configPath := t.TempDir() + "/daemon-config.json"
	var logMu sync.Mutex
	var logs []string
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- RunDaemon(ctx, RunDaemonOptions{
			Name:          "test-runtime",
			PollMs:        200,
			MaxConcurrent: 2,
			ConfigPath:    configPath,
			Config: &Config{
				ServerURL:   server.URL,
				Token:       "wp_daemon_testtoken123456",
				RuntimeName: "test-runtime",
			},
			Log: func(line string) {
				logMu.Lock()
				logs = append(logs, line)
				logMu.Unlock()
			},
		})
	}()

	waitFor(t, 10*time.Second, func() bool { return mock.completedCount() == 2 }, "both runs to complete")
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("RunDaemon returned error: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("RunDaemon did not stop after cancel")
	}

	mock.mu.Lock()
	maxActive := mock.maxActive
	registerSeen := mock.registerSeen
	failed := len(mock.failed)
	mock.mu.Unlock()
	if registerSeen != 1 {
		t.Fatalf("expected 1 register call, got %d", registerSeen)
	}
	if maxActive < 2 {
		t.Fatalf("expected concurrent runs (maxActive=2), got %d", maxActive)
	}
	if failed != 0 {
		logMu.Lock()
		t.Fatalf("unexpected failed runs: %d\nlogs:\n%s", failed, strings.Join(logs, "\n"))
		logMu.Unlock()
	}
	for runID, want := range map[string]string{"run-1": "task one", "run-2": "task two"} {
		completed := mock.completedRun(runID)
		if completed == nil {
			t.Fatalf("missing completion for %s", runID)
		}
		output, _ := completed["output"].(string)
		if !strings.Contains(output, want) {
			t.Fatalf("run %s output %q does not contain %q", runID, output, want)
		}
		if hash, _ := completed["commitHash"].(string); hash == "" {
			t.Fatalf("run %s missing commitHash: %+v", runID, completed)
		}
		files, _ := completed["changedFiles"].([]any)
		sawFile := false
		for _, f := range files {
			if f == "agent-output.txt" {
				sawFile = true
			}
		}
		if !sawFile {
			t.Fatalf("run %s changedFiles missing agent-output.txt: %v", runID, files)
		}
	}
	// Events were flushed before completeLocalRun.
	mock.mu.Lock()
	for _, runID := range []string{"run-1", "run-2"} {
		types := mock.eventTypes[runID]
		if len(types) == 0 {
			t.Fatalf("expected appended events for %s", runID)
		}
	}
	mock.mu.Unlock()
	// Config got runtimeId persisted.
	saved, err := LoadConfig(configPath)
	if err != nil {
		t.Fatalf("LoadConfig: %v", err)
	}
	if saved.RuntimeID != "rt-1" || saved.MaxConcurrent != 2 || saved.RuntimeName != "test-runtime" {
		t.Fatalf("unexpected saved config: %+v", saved)
	}
	// Cleanup worktrees.
	for _, claim := range claims {
		worktree := repo + "-worktrees/" + strings.ReplaceAll(claim.WorktreeBranch, "/", "-")
		_ = runGitCmdSilent(repo, "worktree", "remove", "--force", worktree)
	}
}

func runGitCmdSilent(dir string, args ...string) error {
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	return cmd.Run()
}

func TestRunDaemonSteering(t *testing.T) {
	repo := initTestRepo(t)
	t.Setenv("WP_FAKE_PI", "1")
	t.Setenv("WORKING_PLANE_PI_BIN", writeSelfWrapper(t))
	t.Setenv("WORKING_PLANE_SERVER_URL", "")
	t.Setenv("WORKING_PLANE_DAEMON_TOKEN", "")
	claims := []ClaimPayload{
		{RunID: "run-steer", LeaseID: "lease-steer", TaskID: "task-steer", TaskTitle: "纠偏任务", CLITool: "pi",
			Prompt: "WAIT_STEER task", RepoURL: "https://example.com/demo.git", BaseBranch: "main",
			WorktreeBranch: "wp/steer", LocalPath: repo, TimeoutMs: 20000},
	}
	mock := newRuntimeMock(claims)
	mock.steerFor = "run-steer"
	mock.steerMsg = "focus please"
	server := httptest.NewServer(http.HandlerFunc(mock.handler))
	defer server.Close()

	var logMu sync.Mutex
	var logs []string
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- RunDaemon(ctx, RunDaemonOptions{
			Name:          "steer-runtime",
			PollMs:        200,
			MaxConcurrent: 2,
			ConfigPath:    t.TempDir() + "/config.json",
			Config:        &Config{ServerURL: server.URL, Token: "wp_daemon_testtoken123456"},
			Log: func(line string) {
				logMu.Lock()
				logs = append(logs, line)
				logMu.Unlock()
			},
		})
	}()
	waitFor(t, 10*time.Second, func() bool { return mock.completedCount() == 1 }, "steered run to complete")
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("RunDaemon error: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("RunDaemon did not stop")
	}
	completed := mock.completedRun("run-steer")
	if completed == nil {
		t.Fatal("missing completion")
	}
	output, _ := completed["output"].(string)
	if !strings.Contains(output, "steered:focus please") {
		t.Fatalf("expected steered output, got %q", output)
	}
	logMu.Lock()
	logText := strings.Join(logs, "\n")
	logMu.Unlock()
	if !strings.Contains(logText, "纠偏指令已投递 CLI") {
		t.Fatalf("expected steering log, got:\n%s", logText)
	}
	_ = runGitCmdSilent(repo, "worktree", "remove", "--force", repo+"-worktrees/wp-steer")
}

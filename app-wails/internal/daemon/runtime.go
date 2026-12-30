package daemon

import (
	"context"
	"errors"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

const registerMutation = `
  mutation RegisterLocalRuntime($input: RegisterLocalRuntimeInput!) {
    registerLocalRuntime(input: $input) {
      id
      name
      os
      arch
      online
      lastHeartbeatAt
      createdAt
      activeRunCount
      tools { tool version available }
    }
  }
`

const heartbeatMutation = `
  mutation HeartbeatLocalRuntime($input: HeartbeatLocalRuntimeInput!) {
    heartbeatLocalRuntime(input: $input) {
      ok
      cancelledRunIds
    }
  }
`

const pollCommandsMutation = `
  mutation PollLocalRunCommands($input: PollLocalRunCommandsInput!) {
    pollLocalRunCommands(input: $input) {
      cancelledRunIds
      steeringMessages { runId messageId message }
    }
  }
`

const claimMutation = `
  mutation ClaimLocalRun($input: ClaimLocalRunInput!) {
    claimLocalRun(input: $input) {
      runId
      leaseId
      taskId
      taskTitle
      projectId
      cliTool
      prompt
      repoUrl
      baseBranch
      worktreeBranch
      localPath
      timeoutMs
    }
  }
`

const appendEventsMutation = `
  mutation AppendLocalRunEvents($input: AppendLocalRunEventsInput!) {
    appendLocalRunEvents(input: $input) {
      accepted
      lastSeq
    }
  }
`

const completeMutation = `
  mutation CompleteLocalRun($input: CompleteLocalRunInput!) {
    completeLocalRun(input: $input) {
      taskId
      taskStatus
      memoId
      submissionId
      run { runId lifecycleState commitHash pushed }
    }
  }
`

const failMutation = `
  mutation FailLocalRun($input: FailLocalRunInput!) {
    failLocalRun(input: $input) {
      runId
      lifecycleState
      failureCategory
      errorSummary
    }
  }
`

// RunDaemonOptions configures a daemon run.
type RunDaemonOptions struct {
	Name          string
	PollMs        int
	MaxConcurrent int
	Config        *Config
	ConfigPath    string
	// Log receives plain log lines. When nil, timestamped lines are printed to stdout.
	Log func(string)
}

// ClaimPayload is one run handed out by claimLocalRun.
type ClaimPayload struct {
	RunID          string `json:"runId"`
	LeaseID        string `json:"leaseId"`
	TaskID         string `json:"taskId"`
	TaskTitle      string `json:"taskTitle"`
	ProjectID      string `json:"projectId"`
	CLITool        string `json:"cliTool"`
	Prompt         string `json:"prompt"`
	RepoURL        string `json:"repoUrl"`
	BaseBranch     string `json:"baseBranch"`
	WorktreeBranch string `json:"worktreeBranch"`
	LocalPath      string `json:"localPath"`
	TimeoutMs      int    `json:"timeoutMs"`
}

type activeRunInput struct {
	RunID   string `json:"runId"`
	LeaseID string `json:"leaseId"`
}

type registerInput struct {
	RuntimeID *string            `json:"runtimeId,omitempty"`
	Name      string             `json:"name"`
	OS        string             `json:"os"`
	Arch      string             `json:"arch"`
	Tools     []LocalCliToolInfo `json:"tools"`
}

type registerResponse struct {
	RegisterLocalRuntime struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"registerLocalRuntime"`
}

type heartbeatResponse struct {
	HeartbeatLocalRuntime struct {
		OK              bool     `json:"ok"`
		CancelledRunIDs []string `json:"cancelledRunIds"`
	} `json:"heartbeatLocalRuntime"`
}

type steeringMessage struct {
	RunID     string `json:"runId"`
	MessageID string `json:"messageId"`
	Message   string `json:"message"`
}

type pollCommandsResponse struct {
	PollLocalRunCommands struct {
		CancelledRunIDs  []string          `json:"cancelledRunIds"`
		SteeringMessages []steeringMessage `json:"steeringMessages"`
	} `json:"pollLocalRunCommands"`
}

type claimResponse struct {
	ClaimLocalRun *ClaimPayload `json:"claimLocalRun"`
}

type appendResponse struct {
	AppendLocalRunEvents struct {
		Accepted int `json:"accepted"`
		LastSeq  int `json:"lastSeq"`
	} `json:"appendLocalRunEvents"`
}

type completeInput struct {
	RunID        string   `json:"runId"`
	LeaseID      string   `json:"leaseId"`
	Output       string   `json:"output"`
	ChangedFiles []string `json:"changedFiles"`
	Branch       string   `json:"branch"`
	CommitHash   *string  `json:"commitHash"`
	Pushed       *bool    `json:"pushed"`
	CLIVersion   *string  `json:"cliVersion"`
	WorktreePath string   `json:"worktreePath"`
	DurationMs   int64    `json:"durationMs"`
	GitNote      *string  `json:"gitNote"`
	Usage        *Usage   `json:"usage"`
}

type completeResponse struct {
	CompleteLocalRun struct {
		TaskID       string  `json:"taskId"`
		TaskStatus   string  `json:"taskStatus"`
		MemoID       *string `json:"memoId"`
		SubmissionID *string `json:"submissionId"`
		Run          struct {
			RunID          string  `json:"runId"`
			LifecycleState string  `json:"lifecycleState"`
			CommitHash     *string `json:"commitHash"`
			Pushed         *bool   `json:"pushed"`
		} `json:"run"`
	} `json:"completeLocalRun"`
}

type failInput struct {
	RunID           string  `json:"runId"`
	LeaseID         string  `json:"leaseId"`
	Error           string  `json:"error,omitempty"`
	Cancelled       bool    `json:"cancelled,omitempty"`
	FailureCategory *string `json:"failureCategory,omitempty"`
}

type activeRun struct {
	runID           string
	leaseID         string
	cancel          context.CancelFunc
	mu              sync.Mutex
	steeringHandler func(string) bool
}

func (a *activeRun) setSteeringHandler(handler func(string) bool) {
	a.mu.Lock()
	a.steeringHandler = handler
	a.mu.Unlock()
}

// steer returns (supported, delivered).
func (a *activeRun) steer(message string) (bool, bool) {
	a.mu.Lock()
	handler := a.steeringHandler
	a.mu.Unlock()
	if handler == nil {
		return false, false
	}
	return true, handler(message)
}

type runner struct {
	opts          RunDaemonOptions
	logf          func(string)
	client        *GraphQLClient
	configPath    string
	serverURL     string
	token         string
	runtimeName   string
	pollMs        int
	maxConcurrent int
	workspaceID   string
	config        *Config

	stateMu   sync.RWMutex
	runtimeID string
	tools     []LocalCliToolInfo

	registerMu sync.Mutex

	activeMu sync.Mutex
	active   map[string]*activeRun

	wg sync.WaitGroup
}

func shortID(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}

func defaultLogf(message string) {
	fmt.Printf("[wp-daemon %s] %s\n", time.Now().Format("15:04:05"), message)
}

func sleepCtx(ctx context.Context, ms int) bool {
	timer := time.NewTimer(time.Duration(ms) * time.Millisecond)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func resolveMaxConcurrent(opts RunDaemonOptions, cfg *Config) int {
	if opts.MaxConcurrent > 0 {
		return ClampMaxConcurrent(opts.MaxConcurrent)
	}
	if raw := strings.TrimSpace(os.Getenv("WORKING_PLANE_DAEMON_MAX_CONCURRENT")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			return ClampMaxConcurrent(n)
		}
	}
	if cfg != nil && cfg.MaxConcurrent > 0 {
		return ClampMaxConcurrent(cfg.MaxConcurrent)
	}
	return 2
}

func resolvePollMs(opts RunDaemonOptions, cfg *Config) int {
	pollMs := opts.PollMs
	if pollMs <= 0 && cfg != nil && cfg.PollMs > 0 {
		pollMs = cfg.PollMs
	}
	if pollMs <= 0 {
		pollMs = 1500
	}
	if pollMs < 500 {
		pollMs = 500
	}
	return pollMs
}

// RunDaemon registers the runtime and processes local runs until ctx is cancelled.
func RunDaemon(ctx context.Context, opts RunDaemonOptions) error {
	cfg := opts.Config
	if cfg != nil {
		copied := *cfg
		cfg = &copied
	}
	serverURL := ""
	if cfg != nil {
		serverURL = NormalizeServerURL(cfg.ServerURL)
	}
	if env := strings.TrimSpace(os.Getenv("WORKING_PLANE_SERVER_URL")); env != "" {
		serverURL = NormalizeServerURL(env)
	}
	if serverURL == "" {
		serverURL = DefaultServerURL
	}
	token := ResolveToken(cfg)
	if strings.TrimSpace(token) == "" {
		return errors.New("缺少 daemon Token：请先运行 wp-daemon login --server <url> --token wp_daemon_...")
	}
	runtimeName := strings.TrimSpace(opts.Name)
	if runtimeName == "" {
		runtimeName = strings.TrimSpace(os.Getenv("WORKING_PLANE_DAEMON_NAME"))
	}
	if runtimeName == "" && cfg != nil {
		runtimeName = strings.TrimSpace(cfg.RuntimeName)
	}
	if runtimeName == "" {
		host, _ := os.Hostname()
		runtimeName = host
	}
	configPath := opts.ConfigPath
	if configPath == "" {
		configPath = DefaultConfigPath()
	}
	logf := opts.Log
	if logf == nil {
		logf = defaultLogf
	}
	r := &runner{
		opts: opts,
		logf: logf,
		client: NewGraphQLClient(serverURL, token, func() string {
			if cfg != nil {
				return cfg.WorkspaceID
			}
			return ""
		}()),
		configPath:    configPath,
		serverURL:     serverURL,
		token:         token,
		runtimeName:   runtimeName,
		pollMs:        resolvePollMs(opts, cfg),
		maxConcurrent: resolveMaxConcurrent(opts, cfg),
		workspaceID: func() string {
			if cfg != nil {
				return cfg.WorkspaceID
			}
			return ""
		}(),
		config: cfg,
		active: make(map[string]*activeRun),
	}
	if cfg != nil {
		r.stateMu.Lock()
		r.runtimeID = cfg.RuntimeID
		r.stateMu.Unlock()
	}

	r.registerMu.Lock()
	err := r.registerLocked(ctx)
	r.registerMu.Unlock()
	if err != nil {
		return err
	}

	tickCtx, stopTickers := context.WithCancel(ctx)
	var tickerWG sync.WaitGroup
	tickerWG.Add(2)
	go func() {
		defer tickerWG.Done()
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-tickCtx.Done():
				return
			case <-ticker.C:
				r.heartbeat(tickCtx)
			}
		}
	}()
	go func() {
		defer tickerWG.Done()
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-tickCtx.Done():
				return
			case <-ticker.C:
				r.pollCommands(tickCtx)
			}
		}
	}()

	for ctx.Err() == nil {
		runtimeID := r.getRuntimeID()
		if runtimeID == "" {
			sleepCtx(ctx, r.pollMs)
			continue
		}
		if r.activeCount() >= r.maxConcurrent {
			sleepCtx(ctx, 150)
			continue
		}
		var resp claimResponse
		err := r.client.Request(ctx, claimMutation, map[string]any{
			"input": map[string]any{"runtimeId": runtimeID},
		}, &resp)
		if err != nil {
			if ctx.Err() != nil {
				break
			}
			message := err.Error()
			r.logf(fmt.Sprintf("轮询领取失败：%s", message))
			if strings.Contains(message, "Runtime 不存在") {
				r.clearRuntimeID()
				r.tryReRegister(ctx)
			}
			sleepCtx(ctx, r.pollMs)
			continue
		}
		claim := resp.ClaimLocalRun
		if claim == nil {
			delay := r.pollMs
			if r.activeCount() > 0 && delay > 500 {
				delay = 500
			}
			sleepCtx(ctx, delay)
			continue
		}
		r.launchRun(ctx, *claim)
	}

	stopTickers()
	tickerWG.Wait()
	r.cancelAllActive()
	done := make(chan struct{})
	go func() {
		r.wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
	}
	return nil
}

func (r *runner) getRuntimeID() string {
	r.stateMu.RLock()
	defer r.stateMu.RUnlock()
	return r.runtimeID
}

func (r *runner) clearRuntimeID() {
	r.stateMu.Lock()
	r.runtimeID = ""
	r.stateMu.Unlock()
}

func (r *runner) getTools() []LocalCliToolInfo {
	r.stateMu.RLock()
	defer r.stateMu.RUnlock()
	out := make([]LocalCliToolInfo, len(r.tools))
	copy(out, r.tools)
	return out
}

func (r *runner) toolVersion(tool string) *string {
	for _, item := range r.getTools() {
		if item.Tool == tool && item.Available && item.Version != nil {
			v := *item.Version
			return &v
		}
	}
	return nil
}

func (r *runner) registerLocked(ctx context.Context) error {
	tools := DetectLocalCliTools()
	r.stateMu.Lock()
	r.tools = tools
	runtimeID := r.runtimeID
	r.stateMu.Unlock()
	var runtimeIDPtr *string
	if runtimeID != "" {
		value := runtimeID
		runtimeIDPtr = &value
	}
	input := registerInput{
		RuntimeID: runtimeIDPtr,
		Name:      r.runtimeName,
		OS:        runtime.GOOS,
		Arch:      runtime.GOARCH,
		Tools:     tools,
	}
	var resp registerResponse
	if err := r.client.Request(ctx, registerMutation, map[string]any{"input": input}, &resp); err != nil {
		return err
	}
	newID := resp.RegisterLocalRuntime.ID
	r.stateMu.Lock()
	r.runtimeID = newID
	r.stateMu.Unlock()
	if r.config != nil {
		updated := *r.config
		updated.ServerURL = r.serverURL
		updated.Token = r.token
		updated.RuntimeID = newID
		updated.RuntimeName = r.runtimeName
		updated.MaxConcurrent = r.maxConcurrent
		if err := SaveConfig(updated, r.configPath); err != nil {
			r.logf(fmt.Sprintf("保存 daemon 配置失败：%v", err))
		}
	}
	available := make([]string, 0, len(tools))
	for _, item := range tools {
		if item.Available {
			label := item.Tool
			if item.Version != nil && *item.Version != "" {
				label += " " + *item.Version
			}
			available = append(available, label)
		}
	}
	availableText := "（无可用 pi / opencode）"
	if len(available) > 0 {
		availableText = strings.Join(available, ", ")
	}
	r.logf(fmt.Sprintf("Runtime 已注册：%s (%s)", r.runtimeName, newID))
	r.logf(fmt.Sprintf("检测到本地 CLI：%s · 并发上限 %d", availableText, r.maxConcurrent))
	return nil
}

func (r *runner) tryReRegister(ctx context.Context) {
	r.registerMu.Lock()
	defer r.registerMu.Unlock()
	if r.getRuntimeID() != "" {
		return
	}
	if err := r.registerLocked(ctx); err != nil {
		r.logf(fmt.Sprintf("重新注册失败：%v", err))
	}
}

func (r *runner) snapshotActive() []activeRunInput {
	r.activeMu.Lock()
	defer r.activeMu.Unlock()
	list := make([]activeRunInput, 0, len(r.active))
	for _, state := range r.active {
		list = append(list, activeRunInput{RunID: state.runID, LeaseID: state.leaseID})
	}
	return list
}

func (r *runner) activeCount() int {
	r.activeMu.Lock()
	defer r.activeMu.Unlock()
	return len(r.active)
}

func (r *runner) getActive(runID string) *activeRun {
	r.activeMu.Lock()
	defer r.activeMu.Unlock()
	return r.active[runID]
}

func (r *runner) cancelActive(ids []string) {
	for _, id := range ids {
		state := r.getActive(id)
		if state != nil {
			r.logf(fmt.Sprintf("收到取消指令，终止运行 %s", shortID(id)))
			state.cancel()
		}
	}
}

func (r *runner) cancelAllActive() {
	r.activeMu.Lock()
	states := make([]*activeRun, 0, len(r.active))
	for _, state := range r.active {
		states = append(states, state)
	}
	r.activeMu.Unlock()
	for _, state := range states {
		state.cancel()
	}
}

func (r *runner) heartbeat(ctx context.Context) {
	runtimeID := r.getRuntimeID()
	if runtimeID == "" {
		return
	}
	var resp heartbeatResponse
	err := r.client.Request(ctx, heartbeatMutation, map[string]any{
		"input": map[string]any{
			"runtimeId":  runtimeID,
			"activeRuns": r.snapshotActive(),
		},
	}, &resp)
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		message := err.Error()
		r.logf(fmt.Sprintf("心跳失败：%s", message))
		if strings.Contains(message, "Runtime 不存在") {
			r.clearRuntimeID()
			r.tryReRegister(ctx)
		}
		return
	}
	r.cancelActive(resp.HeartbeatLocalRuntime.CancelledRunIDs)
}

func (r *runner) pollCommands(ctx context.Context) {
	runtimeID := r.getRuntimeID()
	if runtimeID == "" {
		return
	}
	active := r.snapshotActive()
	if len(active) == 0 {
		return
	}
	var resp pollCommandsResponse
	err := r.client.Request(ctx, pollCommandsMutation, map[string]any{
		"input": map[string]any{
			"runtimeId":  runtimeID,
			"activeRuns": active,
		},
	}, &resp)
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		r.logf(fmt.Sprintf("轮询控制命令失败：%s", err.Error()))
		return
	}
	result := resp.PollLocalRunCommands
	r.cancelActive(result.CancelledRunIDs)
	for _, message := range result.SteeringMessages {
		state := r.getActive(message.RunID)
		if state == nil {
			continue
		}
		supported, delivered := state.steer(message.Message)
		if !supported {
			r.logf(fmt.Sprintf("运行 %s 不支持运行中纠偏，忽略指令", shortID(message.RunID)))
			continue
		}
		status := "投递失败"
		if delivered {
			status = "已投递 CLI"
		}
		preview := message.Message
		if runes := []rune(preview); len(runes) > 80 {
			preview = string(runes[:80])
		}
		r.logf(fmt.Sprintf("运行 %s 纠偏指令%s：%s", shortID(message.RunID), status, preview))
	}
}

func (r *runner) launchRun(ctx context.Context, claim ClaimPayload) {
	runCtx, cancel := context.WithCancel(ctx)
	state := &activeRun{
		runID:   claim.RunID,
		leaseID: claim.LeaseID,
		cancel:  cancel,
	}
	r.activeMu.Lock()
	r.active[claim.RunID] = state
	r.activeMu.Unlock()
	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		defer cancel()
		defer func() {
			r.activeMu.Lock()
			delete(r.active, claim.RunID)
			r.activeMu.Unlock()
		}()
		if err := r.executeRun(runCtx, claim, state); err != nil {
			r.logf(fmt.Sprintf("运行 %s 异常：%v", shortID(claim.RunID), err))
		}
	}()
}

type eventQueue struct {
	runner   *runner
	runID    string
	leaseID  string
	short    string
	mu       sync.Mutex
	pending  []AdapterEvent
	signal   chan struct{}
	stopCh   chan struct{}
	doneCh   chan struct{}
	stopOnce sync.Once
}

func newEventQueue(r *runner, runID, leaseID string) *eventQueue {
	return &eventQueue{
		runner:  r,
		runID:   runID,
		leaseID: leaseID,
		short:   shortID(runID),
		signal:  make(chan struct{}, 1),
		stopCh:  make(chan struct{}),
		doneCh:  make(chan struct{}),
	}
}

func (q *eventQueue) start() {
	go func() {
		defer close(q.doneCh)
		ticker := time.NewTicker(200 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				q.flush()
			case <-q.signal:
				q.flush()
			case <-q.stopCh:
				q.flush()
				return
			}
		}
	}()
}

func (q *eventQueue) emit(event AdapterEvent) {
	q.mu.Lock()
	q.pending = append(q.pending, event)
	n := len(q.pending)
	q.mu.Unlock()
	if n >= 20 {
		select {
		case q.signal <- struct{}{}:
		default:
		}
	}
}

func (q *eventQueue) take() []AdapterEvent {
	q.mu.Lock()
	defer q.mu.Unlock()
	if len(q.pending) == 0 {
		return nil
	}
	batch := q.pending
	q.pending = nil
	return batch
}

func (q *eventQueue) requeue(batch []AdapterEvent) {
	q.mu.Lock()
	defer q.mu.Unlock()
	merged := append(batch, q.pending...)
	if len(merged) > 200 {
		merged = merged[len(merged)-200:]
	}
	q.pending = merged
}

func (q *eventQueue) flush() {
	batch := q.take()
	if len(batch) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	var resp appendResponse
	err := q.runner.client.Request(ctx, appendEventsMutation, map[string]any{
		"input": map[string]any{
			"runId":   q.runID,
			"leaseId": q.leaseID,
			"events":  batch,
		},
	}, &resp)
	if err != nil {
		q.requeue(batch)
		q.runner.logf(fmt.Sprintf("[%s] 事件上报失败（将重试）：%v", q.short, err))
	}
}

func (q *eventQueue) finish() {
	q.stopOnce.Do(func() {
		close(q.stopCh)
		<-q.doneCh
		q.flush()
	})
}

func (r *runner) reportCancel(claim ClaimPayload, message string) {
	if message == "" {
		message = "运行已取消"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	var resp map[string]any
	err := r.client.Request(ctx, failMutation, map[string]any{
		"input": failInput{
			RunID:     claim.RunID,
			LeaseID:   claim.LeaseID,
			Cancelled: true,
			Error:     message,
		},
	}, &resp)
	if err != nil {
		r.logf(fmt.Sprintf("[%s] 上报取消失败：%v", shortID(claim.RunID), err))
		return
	}
	r.logf(fmt.Sprintf("运行已取消：%s", shortID(claim.RunID)))
}

func (r *runner) reportFailure(claim ClaimPayload, message, failureCategory string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	var resp map[string]any
	input := failInput{
		RunID:   claim.RunID,
		LeaseID: claim.LeaseID,
		Error:   message,
	}
	if failureCategory != "" {
		input.FailureCategory = &failureCategory
	}
	err := r.client.Request(ctx, failMutation, map[string]any{"input": input}, &resp)
	if err != nil {
		r.logf(fmt.Sprintf("[%s] 上报失败状态出错：%v", shortID(claim.RunID), err))
		return
	}
	r.logf(fmt.Sprintf("运行失败：%s · %s", shortID(claim.RunID), message))
}

func (r *runner) executeRun(ctx context.Context, claim ClaimPayload, state *activeRun) error {
	startedAt := time.Now()
	short := shortID(claim.RunID)
	r.logf(fmt.Sprintf("领取运行 %s：任务「%s」 CLI=%s 分支=%s", short, claim.TaskTitle, claim.CLITool, claim.WorktreeBranch))

	queue := newEventQueue(r, claim.RunID, claim.LeaseID)
	queue.start()
	defer queue.finish()

	prepared, err := PrepareWorktree(PrepareWorktreeInput{
		RepoURL:       claim.RepoURL,
		LocalPath:     claim.LocalPath,
		DefaultBranch: claim.BaseBranch,
		BranchName:    claim.WorktreeBranch,
		RunID:         claim.RunID,
	})
	if err != nil {
		r.reportFailure(claim, fmt.Sprintf("准备 git worktree 失败：%v", err), "tool_error")
		return nil
	}
	worktreePath := prepared.WorktreePath
	startCommit := prepared.StartCommit
	if prepared.FetchWarning != "" {
		r.logf(fmt.Sprintf("[%s] %s", short, prepared.FetchWarning))
	}
	r.logf(fmt.Sprintf("[%s] worktree 就绪：%s", short, worktreePath))

	var adapter CliAdapter
	switch claim.CLITool {
	case "pi":
		adapter = piAdapter{}
	case "opencode":
		adapter = opencodeAdapter{}
	default:
		r.reportFailure(claim, fmt.Sprintf("不支持的本地 CLI：%s", claim.CLITool), "validation_error")
		return nil
	}

	result, err := adapter.Run(ctx, AdapterInput{
		Prompt:    claim.Prompt,
		Cwd:       worktreePath,
		TimeoutMs: claim.TimeoutMs,
		Emit:      queue.emit,
		OnSteeringReady: func(handler func(string) bool) {
			state.setSteeringHandler(handler)
		},
	})
	if err != nil {
		if ctx.Err() != nil {
			r.reportCancel(claim, "用户取消或 daemon 停止")
			return nil
		}
		r.reportFailure(claim, err.Error(), "tool_error")
		return nil
	}
	if ctx.Err() != nil {
		r.reportCancel(claim, "用户取消或 daemon 停止")
		return nil
	}

	finalized, err := FinalizeWorktree(FinalizeWorktreeInput{
		WorktreePath: worktreePath,
		Branch:       claim.WorktreeBranch,
		StartCommit:  startCommit,
		TaskTitle:    claim.TaskTitle,
		RunID:        claim.RunID,
	})
	if err != nil {
		r.reportFailure(claim, fmt.Sprintf("Git 收尾失败：%v", err), "tool_error")
		return nil
	}
	if finalized.GitNote != nil && *finalized.GitNote != "" {
		r.logf(fmt.Sprintf("[%s] Git 备注：%s", short, *finalized.GitNote))
	}
	queue.finish()

	durationMs := time.Since(startedAt).Milliseconds()
	pushed := finalized.Pushed
	completeResp := completeResponse{}
	completeCtx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	err = r.client.Request(completeCtx, completeMutation, map[string]any{
		"input": completeInput{
			RunID:        claim.RunID,
			LeaseID:      claim.LeaseID,
			Output:       result.Output,
			ChangedFiles: finalized.ChangedFiles,
			Branch:       finalized.Branch,
			CommitHash:   finalized.CommitHash,
			Pushed:       &pushed,
			CLIVersion:   r.toolVersion(claim.CLITool),
			WorktreePath: finalized.WorktreePath,
			DurationMs:   durationMs,
			GitNote:      finalized.GitNote,
			Usage:        result.Usage,
		},
	}, &completeResp)
	if err != nil {
		r.reportFailure(claim, fmt.Sprintf("上报完成失败：%v", err), "internal_error")
		return nil
	}
	completed := completeResp.CompleteLocalRun
	commitShort := "—"
	if completed.Run.CommitHash != nil && len(*completed.Run.CommitHash) > 0 {
		commitShort = shortID(*completed.Run.CommitHash)
	}
	pushedText := "false"
	if completed.Run.Pushed != nil {
		pushedText = fmt.Sprintf("%v", *completed.Run.Pushed)
	}
	memoShort := "—"
	if completed.MemoID != nil {
		memoShort = shortID(*completed.MemoID)
	}
	submissionShort := "—"
	if completed.SubmissionID != nil {
		submissionShort = shortID(*completed.SubmissionID)
	}
	r.logf(fmt.Sprintf("运行完成 %s：状态=%s commit=%s pushed=%s memo=%s submission=%s",
		short, completed.TaskStatus, commitShort, pushedText, memoShort, submissionShort))
	return nil
}

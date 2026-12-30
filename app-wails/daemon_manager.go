package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"workingplane/internal/daemon"
)

const defaultServerURL = "https://m1pro-32-512.tailb66df7.ts.net:8443/"

var daemonTokenRE = regexp.MustCompile(`^wp_daemon_[A-Za-z0-9_-]{16,}$`)

func isDaemonTokenValid(token string) bool {
	return daemonTokenRE.MatchString(strings.TrimSpace(token))
}

// ServerRuntimeTool mirrors LocalCliTool in the server localRuntimes query.
type ServerRuntimeTool struct {
	Tool      string  `json:"tool"`
	Version   *string `json:"version"`
	Available bool    `json:"available"`
}

// ServerRuntime mirrors LocalRuntime in the server localRuntimes query.
type ServerRuntime struct {
	ID              string              `json:"id"`
	Name            string              `json:"name"`
	OS              string              `json:"os"`
	Arch            string              `json:"arch"`
	Online          bool                `json:"online"`
	ActiveRunCount  int                 `json:"activeRunCount"`
	LastHeartbeatAt *string             `json:"lastHeartbeatAt"`
	Tools           []ServerRuntimeTool `json:"tools"`
}

// DaemonStatus is the JSON shape consumed by the launcher/runtime UI.
type DaemonStatus struct {
	Enabled        bool            `json:"enabled"`
	Configured     bool            `json:"configured"`
	TokenSource    string          `json:"tokenSource"`
	Running        bool            `json:"running"`
	ExeAvailable   bool            `json:"exeAvailable"`
	Embedded       bool            `json:"embedded"`
	ServerURL      string          `json:"serverUrl"`
	MaxConcurrent  int             `json:"maxConcurrent"`
	ServerRuntimes []ServerRuntime `json:"serverRuntimes"`
	ServerError    *string         `json:"serverError"`
	Logs           []string        `json:"logs"`
}

type daemonTarget struct {
	serverURL     string
	token         string
	tokenSource   string
	enabled       bool
	maxConcurrent int
	configured    bool
	workspaceID   string
	runtimeID     string
	runtimeName   string
	pollMs        int
}

// DaemonManager owns the embedded Go daemon lifecycle and log buffer.
type DaemonManager struct {
	store *Store

	mu            sync.Mutex
	running       bool
	cancel        context.CancelFunc
	done          chan struct{}
	stopRequested bool
	logs          []string
	logLimit      int
}

func newDaemonManager(store *Store) *DaemonManager {
	return &DaemonManager{store: store, logLimit: 80, logs: make([]string, 0, 80)}
}

func (d *DaemonManager) appendLog(line string) {
	text := strings.TrimSpace(line)
	if text == "" {
		return
	}
	stamped := time.Now().Format("15:04:05") + " " + text
	d.mu.Lock()
	d.logs = append(d.logs, stamped)
	if len(d.logs) > d.logLimit {
		d.logs = d.logs[len(d.logs)-d.logLimit:]
	}
	d.mu.Unlock()
	log.Printf("[daemon] %s", text)
}

func (d *DaemonManager) logsSnapshot(limit int) []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(d.logs) == 0 {
		return []string{}
	}
	start := len(d.logs) - limit
	if start < 0 {
		start = 0
	}
	out := make([]string, len(d.logs)-start)
	copy(out, d.logs[start:])
	return out
}

func (d *DaemonManager) resolveTarget() daemonTarget {
	serverURL := defaultServerURL
	savedURL := d.store.serverURL()
	if savedURL != "" {
		serverURL = savedURL
	}
	var configFile *daemon.Config
	if cfg, err := daemon.LoadConfig(daemon.DefaultConfigPath()); err == nil {
		configFile = cfg
	}
	if savedURL == "" && configFile != nil && configFile.ServerURL != "" {
		serverURL = configFile.ServerURL
	}
	secret := storedDaemonToken()
	configToken := ""
	if configFile != nil {
		configToken = strings.TrimSpace(configFile.Token)
	}
	token := secret
	tokenSource := "keychain"
	if token == "" && configToken != "" {
		token = configToken
		tokenSource = "config"
	}
	if token == "" {
		tokenSource = ""
	}
	enabled := d.store.daemonEnabled()
	maxConcurrent := 2
	if storedMax, ok := d.store.maxConcurrent(); ok && storedMax > 0 {
		maxConcurrent = daemon.ClampMaxConcurrent(storedMax)
	} else if configFile != nil && configFile.MaxConcurrent > 0 {
		maxConcurrent = daemon.ClampMaxConcurrent(configFile.MaxConcurrent)
	}
	target := daemonTarget{
		serverURL:     serverURL,
		token:         token,
		tokenSource:   tokenSource,
		enabled:       enabled,
		maxConcurrent: maxConcurrent,
		configured:    isDaemonTokenValid(token),
	}
	if configFile != nil {
		target.workspaceID = configFile.WorkspaceID
		target.runtimeID = configFile.RuntimeID
		target.runtimeName = configFile.RuntimeName
		target.pollMs = configFile.PollMs
	}
	return target
}

func (d *DaemonManager) start(force bool) error {
	d.mu.Lock()
	if d.running {
		d.mu.Unlock()
		return nil
	}
	d.mu.Unlock()

	target := d.resolveTarget()
	if !force && !target.enabled {
		d.appendLog("自动启动已关闭")
		return nil
	}
	if !target.configured {
		msg := "尚未配置 daemon Token（可在启动页填写，或终端执行 daemon login）"
		d.appendLog(msg)
		if force {
			return errors.New(msg)
		}
		return nil
	}

	cfg := &daemon.Config{
		ServerURL:     target.serverURL,
		Token:         target.token,
		WorkspaceID:   target.workspaceID,
		RuntimeID:     target.runtimeID,
		RuntimeName:   target.runtimeName,
		PollMs:        target.pollMs,
		MaxConcurrent: target.maxConcurrent,
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})

	d.mu.Lock()
	if d.running {
		d.mu.Unlock()
		cancel()
		return nil
	}
	d.running = true
	d.cancel = cancel
	d.done = done
	d.stopRequested = false
	d.mu.Unlock()

	d.appendLog(fmt.Sprintf("已启动内置 Go daemon：%s（token 来源：%s，并发上限 %d）",
		target.serverURL, target.tokenSource, target.maxConcurrent))

	go func() {
		defer close(done)
		err := daemon.RunDaemon(ctx, daemon.RunDaemonOptions{
			Name:          cfg.RuntimeName,
			PollMs:        cfg.PollMs,
			MaxConcurrent: target.maxConcurrent,
			Config:        cfg,
			ConfigPath:    daemon.DefaultConfigPath(),
			Log:           d.appendLog,
		})
		cancel()
		d.mu.Lock()
		wasStopRequested := d.stopRequested
		if d.done == done {
			d.running = false
			d.cancel = nil
			d.done = nil
			d.stopRequested = false
		}
		d.mu.Unlock()
		if err != nil {
			d.appendLog("daemon 退出：" + err.Error())
		} else if wasStopRequested {
			d.appendLog("daemon 已停止")
		} else {
			d.appendLog("daemon 已退出")
		}
	}()
	return nil
}

func (d *DaemonManager) stop(timeoutMs int) {
	d.mu.Lock()
	cancel := d.cancel
	done := d.done
	if cancel == nil && done == nil {
		d.mu.Unlock()
		return
	}
	d.stopRequested = true
	d.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	select {
	case <-done:
	case <-time.After(time.Duration(timeoutMs) * time.Millisecond):
		d.appendLog("daemon 停止等待超时")
	}
}

func (d *DaemonManager) runningState() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.running
}

// fetchServerRuntimes uses the daemon token to query localRuntimes.
func fetchServerRuntimes(serverURL, token string) ([]ServerRuntime, *string) {
	query := `{ localRuntimes { id name os arch online activeRunCount lastHeartbeatAt tools { tool version available } } }`
	body, _ := json.Marshal(map[string]any{"query": query})
	ctx, cancel := context.WithTimeout(context.Background(), 2500*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(serverURL, "/")+"/graphql", bytes.NewReader(body))
	if err != nil {
		msg := err.Error()
		return []ServerRuntime{}, &msg
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("authorization", "Bearer "+token)
	client := &http.Client{}
	resp, err := client.Do(req)
	if err != nil {
		msg := err.Error()
		var netErr net.Error
		if errors.As(err, &netErr) && netErr.Timeout() {
			msg = "连接服务端超时"
		} else if errors.Is(err, context.DeadlineExceeded) {
			msg = "连接服务端超时"
		}
		return []ServerRuntime{}, &msg
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		msg := "读取服务端响应失败：" + err.Error()
		return []ServerRuntime{}, &msg
	}
	var parsed struct {
		Data struct {
			LocalRuntimes []ServerRuntime `json:"localRuntimes"`
		} `json:"data"`
		Errors []struct {
			Message string `json:"message"`
		} `json:"errors"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		msg := fmt.Sprintf("服务端返回非 JSON（HTTP %d）", resp.StatusCode)
		return []ServerRuntime{}, &msg
	}
	if len(parsed.Errors) > 0 {
		msg := parsed.Errors[0].Message
		if msg == "" {
			msg = "GraphQL 错误"
		}
		return []ServerRuntime{}, &msg
	}
	if parsed.Data.LocalRuntimes == nil {
		return []ServerRuntime{}, nil
	}
	return parsed.Data.LocalRuntimes, nil
}

func (d *DaemonManager) status() DaemonStatus {
	target := d.resolveTarget()
	runtimes := []ServerRuntime{}
	var serverError *string
	if target.configured {
		var errMsg *string
		runtimes, errMsg = fetchServerRuntimes(target.serverURL, target.token)
		serverError = errMsg
	}
	return DaemonStatus{
		Enabled:        target.enabled,
		Configured:     target.configured,
		TokenSource:    target.tokenSource,
		Running:        d.runningState(),
		ExeAvailable:   true,
		Embedded:       true,
		ServerURL:      target.serverURL,
		MaxConcurrent:  target.maxConcurrent,
		ServerRuntimes: runtimes,
		ServerError:    serverError,
		Logs:           d.logsSnapshot(30),
	}
}

func (d *DaemonManager) configure(token, rawServerURL string, enabled bool, maxConcurrent int) (DaemonStatus, error) {
	cleanToken := strings.TrimSpace(token)
	if cleanToken != "" {
		if !isDaemonTokenValid(cleanToken) {
			return DaemonStatus{}, errors.New("Daemon Token 格式不正确（应以 wp_daemon_ 开头）")
		}
		if err := storeDaemonToken(cleanToken); err != nil {
			return DaemonStatus{}, fmt.Errorf("保存 Daemon Token 到系统钥匙串失败：%v", err)
		}
	}
	if strings.TrimSpace(rawServerURL) != "" {
		normalized, err := parseServerURL(rawServerURL)
		if err != nil {
			return DaemonStatus{}, err
		}
		if err := d.store.setServerURL(normalized); err != nil {
			return DaemonStatus{}, err
		}
	}
	if err := d.store.setDaemonEnabled(enabled); err != nil {
		return DaemonStatus{}, err
	}
	if maxConcurrent > 0 {
		if maxConcurrent < 1 || maxConcurrent > 10 {
			return DaemonStatus{}, errors.New("并发上限必须为 1–10 的整数")
		}
		if err := d.store.setMaxConcurrent(maxConcurrent); err != nil {
			return DaemonStatus{}, err
		}
	}
	d.stop(1800)
	target := d.resolveTarget()
	if target.enabled {
		_ = d.start(false)
	} else {
		d.appendLog("已关闭随 App 自动启动本地 daemon")
	}
	return d.status(), nil
}

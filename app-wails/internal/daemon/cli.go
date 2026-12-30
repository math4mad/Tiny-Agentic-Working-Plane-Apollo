package daemon

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type parsedArgs struct {
	command string
	options map[string]string
	flags   map[string]bool
}

func parseArgs(rawArgv []string) parsedArgs {
	argv := make([]string, 0, len(rawArgv))
	for _, item := range rawArgv {
		if item != "--" {
			argv = append(argv, item)
		}
	}
	command := "help"
	if len(argv) > 0 {
		command = argv[0]
	}
	result := parsedArgs{command: command, options: map[string]string{}, flags: map[string]bool{}}
	rest := argv[1:]
	for i := 0; i < len(rest); i++ {
		item := rest[i]
		if !strings.HasPrefix(item, "--") {
			continue
		}
		if eq := strings.Index(item, "="); eq > 2 {
			result.options[item[2:eq]] = item[eq+1:]
			continue
		}
		key := item[2:]
		if i+1 < len(rest) && !strings.HasPrefix(rest[i+1], "--") {
			result.options[key] = rest[i+1]
			i++
		} else {
			result.flags[key] = true
		}
	}
	return result
}

func stringOption(args parsedArgs, key string) string {
	value := strings.TrimSpace(args.options[key])
	return value
}

func printHelp(w io.Writer) {
	fmt.Fprintf(w, `wp-daemon — Working Plane 本地 CLI daemon（Go）

用法：
  wp-daemon login --server <url> --token <wp_daemon_...> [--workspace <id>] [--name <name>]
  wp-daemon start [--server <url>] [--token <token>] [--name <name>] [--poll-ms 1500] [--max-concurrent 2]
  wp-daemon status

说明：
  - 本地 CLI 支持 pi 与 opencode，使用本机 CLI 自身登录与配置；
  - 运行在项目绑定的 Git 仓库独立 worktree 中；
  - 配置文件：%s`, DefaultConfigPath())
}

type daemonLock struct {
	PID       int    `json:"pid"`
	StartedAt string `json:"startedAt"`
}

func daemonLockPath() string {
	return filepath.Join(filepath.Dir(DefaultConfigPath()), "daemon.lock")
}

func acquireDaemonLock() (func(), error) {
	lockPath := daemonLockPath()
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o700); err != nil {
		return nil, err
	}
	if raw, err := os.ReadFile(lockPath); err == nil {
		var payload daemonLock
		if json.Unmarshal(raw, &payload) == nil && payload.PID > 0 && payload.PID != os.Getpid() && pidAlive(payload.PID) {
			return nil, fmt.Errorf("已有 daemon 正在运行（pid %d），请先停止它或复用已运行的 daemon", payload.PID)
		}
	}
	payload, _ := json.Marshal(daemonLock{PID: os.Getpid(), StartedAt: time.Now().Format(time.RFC3339)})
	if err := os.WriteFile(lockPath, append(payload, '\n'), 0o600); err != nil {
		return nil, err
	}
	release := func() {
		raw, err := os.ReadFile(lockPath)
		if err != nil {
			return
		}
		var payload daemonLock
		if json.Unmarshal(raw, &payload) == nil && payload.PID == os.Getpid() {
			_ = os.Remove(lockPath)
		}
	}
	return release, nil
}

// RunCLI executes the daemon CLI and returns a process exit code.
func RunCLI(args []string, stdout, stderr io.Writer) int {
	AugmentPath()
	parsed := parseArgs(args)
	switch parsed.command {
	case "help", "--help", "-h":
		printHelp(stdout)
		return 0
	case "version", "--version":
		fmt.Fprintln(stdout, "wp-daemon 0.1.0 (Go MVP)")
		return 0
	case "login":
		return runLogin(parsed, stdout, stderr)
	case "status":
		return runStatus(stdout, stderr)
	case "start", "run":
		return runStart(parsed, stderr)
	default:
		printHelp(stderr)
		return 1
	}
}

func loadConfigBestEffort() *Config {
	cfg, err := LoadConfig(DefaultConfigPath())
	if err != nil {
		return nil
	}
	return cfg
}

func runLogin(parsed parsedArgs, stdout, stderr io.Writer) int {
	existing := loadConfigBestEffort()
	serverURL := stringOption(parsed, "server")
	if serverURL == "" {
		serverURL = ResolveServerURL(existing)
	}
	token := stringOption(parsed, "token")
	if token == "" {
		token = strings.TrimSpace(os.Getenv("WORKING_PLANE_DAEMON_TOKEN"))
	}
	if !strings.HasPrefix(token, "wp_daemon_") {
		fmt.Fprintln(stderr, "[wp-daemon] 错误：请通过 --token 提供 daemon Token（wp_daemon_...）")
		return 1
	}
	workspaceID := stringOption(parsed, "workspace")
	if workspaceID == "" && existing != nil {
		workspaceID = existing.WorkspaceID
	}
	name := stringOption(parsed, "name")
	if name == "" && existing != nil {
		name = existing.RuntimeName
	}
	if name == "" {
		name, _ = os.Hostname()
	}
	cfg := Config{ServerURL: serverURL, Token: token, WorkspaceID: workspaceID, RuntimeName: name}
	if existing != nil {
		cfg.RuntimeID = existing.RuntimeID
		cfg.PollMs = existing.PollMs
		cfg.MaxConcurrent = existing.MaxConcurrent
	}
	if err := SaveConfig(cfg, DefaultConfigPath()); err != nil {
		fmt.Fprintf(stderr, "[wp-daemon] 错误：保存配置失败：%v\n", err)
		return 1
	}
	fmt.Fprintf(stdout, "已保存 daemon 配置：%s\n", DefaultConfigPath())
	fmt.Fprintf(stdout, "Server：%s\n", NormalizeServerURL(serverURL))
	fmt.Fprintf(stdout, "Runtime 名称：%s\n", name)
	return 0
}

func runStatus(stdout, stderr io.Writer) int {
	fmt.Fprintf(stdout, "配置文件：%s\n", DefaultConfigPath())
	cfg := loadConfigBestEffort()
	if cfg == nil {
		fmt.Fprintln(stdout, "已配置：否")
	} else {
		fmt.Fprintln(stdout, "已配置：是")
		fmt.Fprintf(stdout, "Server：%s\n", ResolveServerURL(cfg))
		token := ResolveToken(cfg)
		prefix := token
		if len(prefix) > 14 {
			prefix = prefix[:14]
		}
		fmt.Fprintf(stdout, "Token：%s…\n", prefix)
		runtimeName := cfg.RuntimeName
		if runtimeName == "" {
			runtimeName, _ = os.Hostname()
		}
		runtimeID := cfg.RuntimeID
		if runtimeID == "" {
			runtimeID = "未注册"
		}
		fmt.Fprintf(stdout, "Runtime：%s (%s)\n", runtimeName, runtimeID)
	}
	tools := DetectLocalCliTools()
	parts := make([]string, 0, len(tools))
	for _, item := range tools {
		if item.Available {
			label := "available"
			if item.Version != nil && *item.Version != "" {
				label = *item.Version
			}
			parts = append(parts, item.Tool+"="+label)
		} else {
			parts = append(parts, item.Tool+"=未安装")
		}
	}
	fmt.Fprintf(stdout, "本地 CLI：%s\n", strings.Join(parts, ", "))
	host, _ := os.Hostname()
	fmt.Fprintf(stdout, "本机：%s %s · %s\n", runtime.GOOS, runtime.GOARCH, host)
	return 0
}

func runStart(parsed parsedArgs, stderr io.Writer) int {
	cfg := loadConfigBestEffort()
	serverURL := stringOption(parsed, "server")
	if serverURL == "" {
		serverURL = ResolveServerURL(cfg)
	}
	token := stringOption(parsed, "token")
	if token == "" {
		token = ResolveToken(cfg)
	}
	workspaceID := stringOption(parsed, "workspace")
	if workspaceID == "" && cfg != nil {
		workspaceID = cfg.WorkspaceID
	}
	name := stringOption(parsed, "name")
	if name == "" && cfg != nil {
		name = cfg.RuntimeName
	}
	if name == "" {
		name, _ = os.Hostname()
	}
	pollMs := 0
	if cfg != nil {
		pollMs = cfg.PollMs
	}
	if raw := stringOption(parsed, "poll-ms"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			pollMs = n
		}
	}
	maxConcurrent := 0
	if raw := stringOption(parsed, "max-concurrent"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			maxConcurrent = n
		}
	}
	if maxConcurrent <= 0 {
		if raw := strings.TrimSpace(os.Getenv("WORKING_PLANE_DAEMON_MAX_CONCURRENT")); raw != "" {
			if n, err := strconv.Atoi(raw); err == nil && n > 0 {
				maxConcurrent = n
			}
		}
	}
	if maxConcurrent <= 0 && cfg != nil {
		maxConcurrent = cfg.MaxConcurrent
	}
	if maxConcurrent <= 0 {
		maxConcurrent = 2
	}
	maxConcurrent = ClampMaxConcurrent(maxConcurrent)

	merged := Config{
		ServerURL:     NormalizeServerURL(serverURL),
		Token:         token,
		WorkspaceID:   workspaceID,
		RuntimeName:   name,
		PollMs:        pollMs,
		MaxConcurrent: maxConcurrent,
	}
	if cfg != nil {
		merged.RuntimeID = cfg.RuntimeID
	}

	release, err := acquireDaemonLock()
	if err != nil {
		fmt.Fprintf(stderr, "[wp-daemon] 错误：%v\n", err)
		return 1
	}
	defer release()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	err = RunDaemon(ctx, RunDaemonOptions{
		Name:          merged.RuntimeName,
		PollMs:        merged.PollMs,
		MaxConcurrent: merged.MaxConcurrent,
		Config:        &merged,
		ConfigPath:    DefaultConfigPath(),
	})
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return 0
		}
		fmt.Fprintf(stderr, "[wp-daemon] 错误：%v\n", err)
		return 1
	}
	return 0
}

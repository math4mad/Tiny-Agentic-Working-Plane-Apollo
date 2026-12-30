package daemon

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"
)

// opencodeAdapter drives `opencode run --format json --auto [--standalone]`.
type opencodeAdapter struct{}

func (opencodeAdapter) Tool() string { return "opencode" }

type opencodeParsedEvent struct {
	Text       string
	ToolName   string
	ToolStatus string // "started" | "finished"
	Usage      *Usage
}

func parseOpencodeJSONEvent(raw map[string]any) opencodeParsedEvent {
	eventType := ""
	if s, ok := raw["type"].(string); ok {
		eventType = s
	} else if s, ok := raw["event"].(string); ok {
		eventType = s
	}
	part := asMap(raw["part"])
	properties := asMap(raw["properties"])
	data := asMap(raw["data"])

	toolName := stringField(raw, "tool", "toolName", "name")
	if toolName == "" && part != nil {
		toolName = stringField(part, "tool", "toolName", "name")
	}
	if toolName == "" && properties != nil {
		toolName = stringField(properties, "tool", "toolName", "name")
	}
	lowered := strings.ToLower(eventType)
	toolStatus := ""
	if strings.Contains(lowered, "tool") {
		switch {
		case strings.Contains(lowered, "result") || strings.Contains(lowered, "finish") ||
			strings.Contains(lowered, "end") || strings.Contains(lowered, "complete"):
			toolStatus = "finished"
		case strings.Contains(lowered, "start") || strings.Contains(lowered, "call") ||
			strings.Contains(lowered, "use"):
			toolStatus = "started"
		}
	}

	text := ""
	if part != nil {
		if s, ok := part["text"].(string); ok {
			text = s
		}
	}
	if text == "" && properties != nil {
		if s, ok := properties["delta"].(string); ok {
			text = s
		} else if s, ok := properties["text"].(string); ok {
			text = s
		}
	}
	if text == "" && data != nil {
		if s, ok := data["delta"].(string); ok {
			text = s
		} else if s, ok := data["text"].(string); ok {
			text = s
		} else if s, ok := data["content"].(string); ok {
			text = s
		}
	}
	if text == "" {
		text = stringField(raw, "delta", "text", "content")
	}
	// Skip status/tool event text so it does not pollute assistant output.
	if toolStatus != "" || strings.Contains(lowered, "tool") {
		text = ""
	}
	return opencodeParsedEvent{
		Text:       text,
		ToolName:   toolName,
		ToolStatus: toolStatus,
		Usage:      extractUsage(raw),
	}
}

func mergeUsage(current, next *Usage) *Usage {
	if next == nil {
		return current
	}
	if current == nil {
		copyVal := *next
		return &copyVal
	}
	merged := *current
	if next.Model != "" {
		merged.Model = next.Model
	}
	if next.InputTokens != nil {
		merged.InputTokens = next.InputTokens
	}
	if next.OutputTokens != nil {
		merged.OutputTokens = next.OutputTokens
	}
	if next.TotalTokens != nil {
		merged.TotalTokens = next.TotalTokens
	}
	if next.CacheReadTokens != nil {
		merged.CacheReadTokens = next.CacheReadTokens
	}
	if next.CacheWriteTokens != nil {
		merged.CacheWriteTokens = next.CacheWriteTokens
	}
	return &merged
}

func (opencodeAdapter) Run(parent context.Context, input AdapterInput) (AdapterResult, error) {
	configured := strings.TrimSpace(os.Getenv("WORKING_PLANE_OPENCODE_BIN"))
	if configured == "" {
		configured = "opencode"
	}
	binary := FindExecutable(configured)
	if binary == "" {
		binary = configured
	}
	emit := input.Emit
	if emit == nil {
		emit = func(AdapterEvent) {}
	}
	startedAt := time.Now()
	emit(AdapterEvent{Type: "step_started", Message: "opencode CLI 启动"})

	result, err := runOpencodeOnce(parent, binary, true, input, emit, startedAt)
	if err == nil {
		return result, nil
	}
	message := err.Error()
	if parent.Err() != nil {
		return AdapterResult{}, err
	}
	if strings.Contains(message, "standalone") || strings.Contains(message, "unknown flag") ||
		strings.Contains(message, "unexpected argument") {
		return runOpencodeOnce(parent, binary, false, input, emit, startedAt)
	}
	return AdapterResult{}, err
}

func runOpencodeOnce(parent context.Context, binary string, withStandalone bool, input AdapterInput, emit func(AdapterEvent), startedAt time.Time) (AdapterResult, error) {
	args := []string{"run", "--format", "json", "--auto"}
	if withStandalone {
		args = append(args, "--standalone")
	}
	args = append(args, input.Prompt)
	timeoutMs := input.TimeoutMs
	if timeoutMs <= 0 {
		timeoutMs = 10 * 60 * 1000
	}
	runCtx, cancel := context.WithTimeout(parent, adapterTimeout(timeoutMs))
	defer cancel()

	cmd := exec.Command(binary, args...)
	cmd.Dir = input.Cwd
	cmd.Env = os.Environ()
	cmd.Stdin = nil
	configureProcessGroup(cmd)
	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		return AdapterResult{}, fmt.Errorf("无法启动 opencode CLI（%s）：%v", binary, err)
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		return AdapterResult{}, fmt.Errorf("无法启动 opencode CLI（%s）：%v", binary, err)
	}
	if err := cmd.Start(); err != nil {
		return AdapterResult{}, fmt.Errorf("无法启动 opencode CLI（%s）：%v", binary, err)
	}

	stderrBuf := &limitedTailBuffer{max: 4000}
	stderrDone := make(chan struct{})
	go pumpStderr(stderrPipe, stderrBuf, stderrDone)

	scanDone := make(chan struct{})
	var finalText string
	var usage *Usage
	scanErr := error(nil)
	go func() {
		defer close(scanDone)
		scanner := bufio.NewScanner(stdoutPipe)
		scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
		var text strings.Builder
		for scanner.Scan() {
			line := scanner.Text()
			trimmed := strings.TrimSpace(line)
			if trimmed == "" {
				continue
			}
			handled := false
			if strings.HasPrefix(trimmed, "{") {
				var raw map[string]any
				if err := json.Unmarshal([]byte(trimmed), &raw); err == nil {
					handled = true
					event := parseOpencodeJSONEvent(raw)
					usage = mergeUsage(usage, event.Usage)
					if event.ToolStatus != "" && event.ToolName != "" {
						eventType := "tool_started"
						if event.ToolStatus == "finished" {
							eventType = "tool_finished"
						}
						emit(AdapterEvent{Type: eventType, ToolName: event.ToolName})
					}
					if event.Text != "" {
						current := text.String()
						if current != "" && strings.HasPrefix(event.Text, current) {
							suffix := strings.TrimPrefix(event.Text, current)
							if suffix != "" {
								text.Reset()
								text.WriteString(event.Text)
								emit(AdapterEvent{Type: "delta", Delta: suffix})
							}
						} else if current == "" || !strings.HasPrefix(event.Text, current) {
							if event.Text != current {
								text.WriteString(event.Text)
								emit(AdapterEvent{Type: "delta", Delta: event.Text})
							}
						}
					}
				}
			}
			if !handled {
				piece := line + "\n"
				text.WriteString(piece)
				emit(AdapterEvent{Type: "delta", Delta: piece})
			}
		}
		if err := scanner.Err(); err != nil {
			scanErr = fmt.Errorf("读取 opencode CLI 输出失败：%v", err)
		}
		finalText = strings.TrimSpace(text.String())
	}()

	waitCh := make(chan error, 1)
	go func() {
		waitErr := cmd.Wait()
		<-scanDone
		waitCh <- waitErr
	}()

	select {
	case waitErr := <-waitCh:
		<-stderrDone
		if runCtx.Err() != nil {
			return AdapterResult{}, contextRunError(parent, runCtx, "opencode", timeoutMs)
		}
		if scanErr != nil {
			return AdapterResult{}, scanErr
		}
		code := 0
		if waitErr != nil {
			if c, ok := exitCodeOf(waitErr); ok {
				code = c
			} else {
				code = -1
			}
		}
		if code != 0 {
			detail := strings.TrimSpace(stderrBuf.String())
			if len(detail) > 800 {
				detail = detail[:800]
			}
			suffix := ""
			if detail != "" {
				suffix = "：" + detail
			}
			return AdapterResult{}, fmt.Errorf("opencode CLI 退出（code=%d）%s", code, suffix)
		}
		if finalText == "" {
			return AdapterResult{}, errors.New("opencode CLI 未返回文本内容")
		}
		emit(AdapterEvent{
			Type:       "step_finished",
			Message:    "opencode CLI 完成",
			DurationMs: time.Since(startedAt).Milliseconds(),
			ExitCode:   exitCodePtr(0),
		})
		return AdapterResult{Output: finalText, Usage: usage}, nil
	case <-runCtx.Done():
		killProcessTree(cmd)
		select {
		case <-waitCh:
		case <-time.After(2 * time.Second):
		}
		return AdapterResult{}, contextRunError(parent, runCtx, "opencode", timeoutMs)
	}
}

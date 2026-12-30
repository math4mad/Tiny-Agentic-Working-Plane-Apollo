package daemon

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// piAdapter drives `pi --mode rpc` over JSON lines.
type piAdapter struct{}

func (piAdapter) Tool() string { return "pi" }

type piRPCRequest struct {
	ID      string `json:"id,omitempty"`
	Type    string `json:"type"`
	Message string `json:"message,omitempty"`
	// extension_ui_response fields
	Cancelled bool `json:"cancelled,omitempty"`
}

type piRPCResponse struct {
	ID                    string `json:"id"`
	Type                  string `json:"type"`
	Success               *bool  `json:"success"`
	Error                 string `json:"error"`
	AssistantMessageEvent *struct {
		Type  string `json:"type"`
		Delta string `json:"delta"`
	} `json:"assistantMessageEvent"`
}

type lockedStdin struct {
	mu     sync.Mutex
	w      io.WriteCloser
	closed bool
}

func (s *lockedStdin) writeJSON(v any) bool {
	payload, err := json.Marshal(v)
	if err != nil {
		return false
	}
	payload = append(payload, '\n')
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.w == nil {
		return false
	}
	if _, err := s.w.Write(payload); err != nil {
		return false
	}
	return true
}

func (s *lockedStdin) close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	s.closed = true
	if s.w != nil {
		_ = s.w.Close()
	}
}

type limitedTailBuffer struct {
	mu  sync.Mutex
	buf string
	max int
}

func (b *limitedTailBuffer) appendString(s string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.buf += s
	if len(b.buf) > b.max {
		b.buf = b.buf[len(b.buf)-b.max:]
	}
}

func (b *limitedTailBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf
}

func pumpStderr(reader io.Reader, buf *limitedTailBuffer, done chan<- struct{}) {
	defer close(done)
	temp := make([]byte, 4096)
	for {
		n, err := reader.Read(temp)
		if n > 0 {
			buf.appendString(string(temp[:n]))
		}
		if err != nil {
			return
		}
	}
}

func (piAdapter) Run(parent context.Context, input AdapterInput) (AdapterResult, error) {
	configured := strings.TrimSpace(os.Getenv("WORKING_PLANE_PI_BIN"))
	if configured == "" {
		configured = "pi"
	}
	binary := FindExecutable(configured)
	if binary == "" {
		binary = configured
	}
	args := []string{
		"--mode", "rpc",
		"--no-session",
		"--no-extensions",
		"--no-mcp",
		"--no-skills",
		"--no-prompt-templates",
		"--no-context-files",
		"--no-approve",
	}
	startedAt := time.Now()
	emit := input.Emit
	if emit == nil {
		emit = func(AdapterEvent) {}
	}
	emit(AdapterEvent{Type: "step_started", Message: "pi CLI 启动"})

	timeoutMs := input.TimeoutMs
	if timeoutMs <= 0 {
		timeoutMs = 10 * 60 * 1000
	}
	runCtx, cancel := context.WithTimeout(parent, adapterTimeout(timeoutMs))
	defer cancel()

	cmd := exec.Command(binary, args...)
	cmd.Dir = input.Cwd
	cmd.Env = os.Environ()
	configureProcessGroup(cmd)
	stdinPipe, err := cmd.StdinPipe()
	if err != nil {
		return AdapterResult{}, fmt.Errorf("无法启动 pi CLI（%s）：%v", binary, err)
	}
	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdinPipe.Close()
		return AdapterResult{}, fmt.Errorf("无法启动 pi CLI（%s）：%v", binary, err)
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		_ = stdinPipe.Close()
		return AdapterResult{}, fmt.Errorf("无法启动 pi CLI（%s）：%v", binary, err)
	}
	if err := cmd.Start(); err != nil {
		return AdapterResult{}, fmt.Errorf("无法启动 pi CLI（%s）：%v", binary, err)
	}

	stdin := &lockedStdin{w: stdinPipe}
	stderrBuf := &limitedTailBuffer{max: 4000}
	stderrDone := make(chan struct{})
	go pumpStderr(stderrPipe, stderrBuf, stderrDone)

	settled := atomic.Bool{}
	scanDone := make(chan struct{})
	type scanOutcome struct {
		text string
		err  error
	}
	resultCh := make(chan scanOutcome, 1)

	go func() {
		defer close(scanDone)
		scanner := bufio.NewScanner(stdoutPipe)
		scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
		var text strings.Builder
		for scanner.Scan() {
			line := strings.TrimSpace(scanner.Text())
			if line == "" || !strings.HasPrefix(line, "{") {
				continue
			}
			var event piRPCResponse
			if err := json.Unmarshal([]byte(line), &event); err != nil {
				continue
			}
			switch event.Type {
			case "response":
				if event.Success != nil && !*event.Success {
					msg := event.Error
					if msg == "" {
						msg = "unknown error"
					}
					resultCh <- scanOutcome{err: fmt.Errorf("pi RPC 命令失败：%s", msg)}
					return
				}
			case "extension_ui_request":
				stdin.writeJSON(piRPCRequest{Type: "extension_ui_response", ID: event.ID, Cancelled: true})
			case "message_update":
				if event.AssistantMessageEvent != nil && event.AssistantMessageEvent.Type == "text_delta" {
					if delta := event.AssistantMessageEvent.Delta; delta != "" {
						text.WriteString(delta)
						emit(AdapterEvent{Type: "delta", Delta: delta})
					}
				}
			case "agent_settled":
				if settled.Swap(true) {
					return
				}
				finalText := strings.TrimSpace(text.String())
				if finalText == "" {
					resultCh <- scanOutcome{err: errors.New("pi CLI 未返回文本内容")}
					return
				}
				resultCh <- scanOutcome{text: finalText}
				return
			}
		}
		if err := scanner.Err(); err != nil {
			resultCh <- scanOutcome{err: fmt.Errorf("读取 pi CLI 输出失败：%v", err)}
		}
	}()

	waitCh := make(chan error, 1)
	go func() {
		waitErr := cmd.Wait()
		<-scanDone
		waitCh <- waitErr
	}()

	// Steering: inject via pi RPC `steer` before the next LLM call.
	if input.OnSteeringReady != nil {
		var steerSeq atomic.Int64
		input.OnSteeringReady(func(message string) bool {
			if settled.Load() {
				return false
			}
			seq := steerSeq.Add(1)
			return stdin.writeJSON(piRPCRequest{
				ID:      fmt.Sprintf("steer-%d", seq),
				Type:    "steer",
				Message: message,
			})
		})
	}

	finishSuccess := func(outcome scanOutcome) (AdapterResult, error) {
		settled.Store(true)
		stdin.close()
		killProcessTree(cmd)
		select {
		case <-waitCh:
		case <-time.After(2 * time.Second):
		}
		_ = stderrDone
		if outcome.err != nil {
			return AdapterResult{}, outcome.err
		}
		emit(AdapterEvent{
			Type:       "step_finished",
			Message:    "pi CLI 完成",
			DurationMs: time.Since(startedAt).Milliseconds(),
			ExitCode:   exitCodePtr(0),
		})
		return AdapterResult{Output: outcome.text}, nil
	}

	if !stdin.writeJSON(piRPCRequest{ID: "req-1", Type: "prompt", Message: input.Prompt}) {
		settled.Store(true)
		killProcessTree(cmd)
		<-waitCh
		return AdapterResult{}, errors.New("向 pi CLI 写入 prompt 失败")
	}

	select {
	case outcome := <-resultCh:
		return finishSuccess(outcome)
	case waitErr := <-waitCh:
		select {
		case outcome := <-resultCh:
			return finishSuccess(outcome)
		default:
		}
		<-stderrDone
		if runCtx.Err() != nil {
			return AdapterResult{}, contextRunError(parent, runCtx, "pi", timeoutMs)
		}
		code := -1
		if waitErr == nil {
			code = 0
		} else if c, ok := exitCodeOf(waitErr); ok {
			code = c
		}
		detail := strings.TrimSpace(stderrBuf.String())
		if len(detail) > 600 {
			detail = detail[:600]
		}
		suffix := ""
		if detail != "" {
			suffix = "：" + detail
		}
		return AdapterResult{}, fmt.Errorf("pi CLI 在返回结果前退出（code=%d）%s", code, suffix)
	case <-runCtx.Done():
		stdin.writeJSON(piRPCRequest{Type: "abort"})
		settled.Store(true)
		stdin.close()
		killProcessTree(cmd)
		select {
		case <-waitCh:
		case <-time.After(2 * time.Second):
		}
		return AdapterResult{}, contextRunError(parent, runCtx, "pi", timeoutMs)
	}
}

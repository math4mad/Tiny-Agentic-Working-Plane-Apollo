package daemon

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// writeSelfWrapper creates a shell script that execs the current test binary.
// Combined with WP_FAKE_* env vars, TestMain turns the child into a fake CLI.
func writeSelfWrapper(t *testing.T) string {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatalf("os.Executable: %v", err)
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "fake-cli")
	content := fmt.Sprintf("#!/bin/sh\nexec %q \"$@\"\n", exe)
	if err := os.WriteFile(script, []byte(content), 0o755); err != nil {
		t.Fatalf("write wrapper: %v", err)
	}
	return script
}

func TestPiAdapterSuccess(t *testing.T) {
	t.Setenv("WP_FAKE_PI", "1")
	t.Setenv("WORKING_PLANE_PI_BIN", writeSelfWrapper(t))
	var mu sync.Mutex
	var events []AdapterEvent
	result, err := (piAdapter{}).Run(context.Background(), AdapterInput{
		Prompt:    "hello",
		Cwd:       t.TempDir(),
		TimeoutMs: 10000,
		Emit: func(event AdapterEvent) {
			mu.Lock()
			events = append(events, event)
			mu.Unlock()
		},
	})
	if err != nil {
		t.Fatalf("pi Run: %v", err)
	}
	if result.Output != "done:hello" {
		t.Fatalf("unexpected output %q", result.Output)
	}
	mu.Lock()
	defer mu.Unlock()
	var sawDelta, sawFinished bool
	for _, event := range events {
		if event.Type == "delta" && event.Delta == "done:hello" {
			sawDelta = true
		}
		if event.Type == "step_finished" && event.ExitCode != nil && *event.ExitCode == 0 {
			sawFinished = true
		}
	}
	if !sawDelta || !sawFinished {
		t.Fatalf("expected delta and step_finished events, got %+v", events)
	}
}

func TestPiAdapterSteering(t *testing.T) {
	t.Setenv("WP_FAKE_PI", "1")
	t.Setenv("WORKING_PLANE_PI_BIN", writeSelfWrapper(t))
	handlerCh := make(chan func(string) bool, 1)
	deltaCh := make(chan string, 16)
	type outcome struct {
		res AdapterResult
		err error
	}
	resultCh := make(chan outcome, 1)
	go func() {
		res, err := (piAdapter{}).Run(context.Background(), AdapterInput{
			Prompt:    "WAIT_STEER task",
			Cwd:       t.TempDir(),
			TimeoutMs: 10000,
			Emit: func(event AdapterEvent) {
				if event.Type == "delta" {
					deltaCh <- event.Delta
				}
			},
			OnSteeringReady: func(handler func(string) bool) {
				handlerCh <- handler
			},
		})
		resultCh <- outcome{res: res, err: err}
	}()
	var handler func(string) bool
	select {
	case handler = <-handlerCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for steering handler")
	}
	waitDelta := func(want string) {
		t.Helper()
		deadline := time.After(5 * time.Second)
		for {
			select {
			case delta := <-deltaCh:
				if delta == want {
					return
				}
			case <-deadline:
				t.Fatalf("timed out waiting for delta %q", want)
			}
		}
	}
	waitDelta("working")
	if !handler("focus please") {
		t.Fatal("expected steering handler to report delivery")
	}
	waitDelta("steered:focus please")
	select {
	case out := <-resultCh:
		if out.err != nil {
			t.Fatalf("pi Run: %v", out.err)
		}
		if out.res.Output != "workingsteered:focus please" {
			t.Fatalf("unexpected output %q", out.res.Output)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for pi result")
	}
}

func TestPiAdapterCancel(t *testing.T) {
	t.Setenv("WP_FAKE_PI", "1")
	t.Setenv("WP_FAKE_PI_HANG", "1")
	t.Setenv("WORKING_PLANE_PI_BIN", writeSelfWrapper(t))
	ctx, cancel := context.WithCancel(context.Background())
	ready := make(chan struct{}, 1)
	done := make(chan error, 1)
	go func() {
		_, err := (piAdapter{}).Run(ctx, AdapterInput{
			Prompt:    "hang",
			Cwd:       t.TempDir(),
			TimeoutMs: 30000,
			OnSteeringReady: func(func(string) bool) {
				select {
				case ready <- struct{}{}:
				default:
				}
			},
		})
		done <- err
	}()
	select {
	case <-ready:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for adapter start")
	}
	time.Sleep(100 * time.Millisecond)
	cancel()
	select {
	case err := <-done:
		if err == nil || !strings.Contains(err.Error(), "取消") {
			t.Fatalf("expected cancel error, got %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for cancel")
	}
}

func TestPiAdapterRPCError(t *testing.T) {
	t.Setenv("WP_FAKE_PI", "1")
	t.Setenv("WP_FAKE_PI_RPC_ERROR", "1")
	t.Setenv("WORKING_PLANE_PI_BIN", writeSelfWrapper(t))
	_, err := (piAdapter{}).Run(context.Background(), AdapterInput{Prompt: "x", Cwd: t.TempDir(), TimeoutMs: 10000})
	if err == nil || !strings.Contains(err.Error(), "pi RPC 命令失败：boom") {
		t.Fatalf("expected RPC error, got %v", err)
	}
}

func TestOpencodeAdapterRetryAndUsage(t *testing.T) {
	t.Setenv("WP_FAKE_OPENCODE", "1")
	t.Setenv("WP_FAKE_OPENCODE_FAIL_STANDALONE", "1")
	t.Setenv("WORKING_PLANE_OPENCODE_BIN", writeSelfWrapper(t))
	var mu sync.Mutex
	var events []AdapterEvent
	result, err := (opencodeAdapter{}).Run(context.Background(), AdapterInput{
		Prompt:    "hello",
		Cwd:       t.TempDir(),
		TimeoutMs: 10000,
		Emit: func(event AdapterEvent) {
			mu.Lock()
			events = append(events, event)
			mu.Unlock()
		},
	})
	if err != nil {
		t.Fatalf("opencode Run: %v", err)
	}
	if result.Output != "hello world" {
		t.Fatalf("unexpected output %q", result.Output)
	}
	if result.Usage == nil || result.Usage.Model != "test-model" ||
		result.Usage.InputTokens == nil || *result.Usage.InputTokens != 3 ||
		result.Usage.OutputTokens == nil || *result.Usage.OutputTokens != 4 ||
		result.Usage.TotalTokens == nil || *result.Usage.TotalTokens != 7 ||
		result.Usage.CacheReadTokens == nil || *result.Usage.CacheReadTokens != 1 {
		t.Fatalf("unexpected usage %+v", result.Usage)
	}
	mu.Lock()
	defer mu.Unlock()
	sawToolStart, sawToolFinish, sawFinished := false, false, false
	for _, event := range events {
		if event.Type == "tool_started" && event.ToolName == "bash" {
			sawToolStart = true
		}
		if event.Type == "tool_finished" && event.ToolName == "bash" {
			sawToolFinish = true
		}
		if event.Type == "step_finished" {
			sawFinished = true
		}
	}
	if !sawToolStart || !sawToolFinish || !sawFinished {
		t.Fatalf("missing tool/step events: %+v", events)
	}
}

func TestExtractUsageAndNumberParsing(t *testing.T) {
	usage := extractUsage(map[string]any{
		"data": map[string]any{
			"usage": map[string]any{
				"inputTokens":   "12",
				"output_tokens": float64(5),
				"totalTokens":   float64(17),
			},
		},
		"model": "m1",
	})
	if usage == nil || usage.Model != "m1" || *usage.InputTokens != 12 || *usage.OutputTokens != 5 || *usage.TotalTokens != 17 {
		t.Fatalf("unexpected usage %+v", usage)
	}
	if usage := extractUsage(map[string]any{"usage": map[string]any{"input_tokens": -1}}); usage != nil {
		t.Fatalf("expected nil usage for invalid tokens, got %+v", usage)
	}
}

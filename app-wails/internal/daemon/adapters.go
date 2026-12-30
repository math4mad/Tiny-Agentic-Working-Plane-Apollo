package daemon

import (
	"context"
	"errors"
	"math"
	"strconv"
	"strings"
	"time"
)

// AdapterEvent maps to LocalRunEventInput.
type AdapterEvent struct {
	Type       string `json:"type"`
	Delta      string `json:"delta,omitempty"`
	Message    string `json:"message,omitempty"`
	ToolName   string `json:"toolName,omitempty"`
	DurationMs int64  `json:"durationMs,omitempty"`
	ExitCode   *int   `json:"exitCode,omitempty"`
	Reason     string `json:"reason,omitempty"`
}

// Usage maps to LocalRunUsageInput.
type Usage struct {
	Model            string `json:"model,omitempty"`
	InputTokens      *int   `json:"inputTokens,omitempty"`
	OutputTokens     *int   `json:"outputTokens,omitempty"`
	TotalTokens      *int   `json:"totalTokens,omitempty"`
	CacheReadTokens  *int   `json:"cacheReadTokens,omitempty"`
	CacheWriteTokens *int   `json:"cacheWriteTokens,omitempty"`
}

// AdapterInput is passed to a CLI adapter for one run.
type AdapterInput struct {
	Prompt          string
	Cwd             string
	TimeoutMs       int
	Emit            func(AdapterEvent)
	OnSteeringReady func(handler func(string) bool)
}

// AdapterResult is the outcome of one CLI adapter run.
type AdapterResult struct {
	Output string
	Usage  *Usage
}

// CliAdapter runs one local CLI tool.
type CliAdapter interface {
	Tool() string
	Run(parent context.Context, input AdapterInput) (AdapterResult, error)
}

func adapterTimeout(timeoutMs int) time.Duration {
	if timeoutMs <= 0 {
		timeoutMs = 10 * 60 * 1000
	}
	return time.Duration(timeoutMs) * time.Millisecond
}

func contextRunError(parent context.Context, runCtx context.Context, label string, timeoutMs int) error {
	if parent.Err() != nil {
		return errLabelReminder(label)
	}
	if runCtx.Err() == context.DeadlineExceeded {
		return &timeoutError{label: label, timeoutMs: timeoutMs}
	}
	return errLabelReminder(label)
}

type reminderError struct{ label string }

func (e *reminderError) Error() string { return e.label + " 任务已取消" }
func errLabelReminder(label string) error {
	return &reminderError{label: label}
}

type timeoutError struct {
	label     string
	timeoutMs int
}

func (e *timeoutError) Error() string {
	return e.label + " CLI 超时（" + strconv.Itoa(e.timeoutMs) + "ms）"
}

func exitCodePtr(code int) *int { return &code }

func exitCodeOf(err error) (int, bool) {
	if err == nil {
		return 0, true
	}
	var ec interface{ ExitCode() int }
	if errors.As(err, &ec) {
		return ec.ExitCode(), true
	}
	return -1, false
}

func numberOrNull(value any) *int {
	if value == nil {
		return nil
	}
	switch v := value.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
			return nil
		}
		n := int(math.Trunc(v))
		return &n
	case int:
		if v < 0 {
			return nil
		}
		n := v
		return &n
	case int64:
		if v < 0 {
			return nil
		}
		n := int(v)
		return &n
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return nil
		}
		parsed, err := strconv.ParseFloat(trimmed, 64)
		if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) || parsed < 0 {
			return nil
		}
		n := int(math.Trunc(parsed))
		return &n
	default:
		return nil
	}
}

func firstInt(fields map[string]any, keys ...string) *int {
	for _, key := range keys {
		if v, ok := fields[key]; ok {
			if n := numberOrNull(v); n != nil {
				return n
			}
		}
	}
	return nil
}

func stringField(obj map[string]any, keys ...string) string {
	for _, key := range keys {
		if value, ok := obj[key].(string); ok && value != "" {
			return value
		}
	}
	return ""
}

func asMap(value any) map[string]any {
	if m, ok := value.(map[string]any); ok {
		return m
	}
	return nil
}

// extractUsage extracts usage fields from a CLI JSON payload.
func extractUsage(obj map[string]any) *Usage {
	if obj == nil {
		return nil
	}
	candidate := asMap(obj["usage"])
	if candidate == nil {
		if data := asMap(obj["data"]); data != nil {
			candidate = asMap(data["usage"])
		}
	}
	if candidate == nil {
		return nil
	}
	inputTokens := firstInt(candidate, "input_tokens", "inputTokens", "prompt_tokens", "promptTokens")
	outputTokens := firstInt(candidate, "output_tokens", "outputTokens", "completion_tokens", "completionTokens")
	totalTokens := firstInt(candidate, "total_tokens", "totalTokens")
	if inputTokens == nil && outputTokens == nil && totalTokens == nil {
		return nil
	}
	model := ""
	if m, ok := obj["model"].(string); ok {
		model = m
	} else if m, ok := candidate["model"].(string); ok {
		model = m
	}
	return &Usage{
		Model:            model,
		InputTokens:      inputTokens,
		OutputTokens:     outputTokens,
		TotalTokens:      totalTokens,
		CacheReadTokens:  firstInt(candidate, "cache_read_tokens", "cacheReadTokens"),
		CacheWriteTokens: firstInt(candidate, "cache_write_tokens", "cacheWriteTokens"),
	}
}

func strPtr(s string) *string {
	if s == "" {
		return nil
	}
	v := s
	return &v
}

package daemon

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

// TestMain lets the test binary double as fake `pi` / `opencode` CLIs through
// wrapper shell scripts, so adapter and runtime tests exercise real child
// process I/O without depending on external tools.
func TestMain(m *testing.M) {
	if os.Getenv("WP_FAKE_PI") == "1" {
		runFakePi()
		return
	}
	if os.Getenv("WP_FAKE_OPENCODE") == "1" {
		runFakeOpencode()
		return
	}
	os.Exit(m.Run())
}

func writeJSONLine(obj any) {
	data, _ := json.Marshal(obj)
	fmt.Println(string(data))
}

func runFakePi() {
	if os.Getenv("WP_FAKE_PI_RPC_ERROR") == "1" {
		writeJSONLine(map[string]any{"type": "response", "id": "req-1", "success": false, "error": "boom"})
		time.Sleep(50 * time.Millisecond)
		os.Exit(0)
	}
	scanner := bufio.NewScanner(os.Stdin)
	if !scanner.Scan() {
		return
	}
	var promptMsg struct {
		Type    string `json:"type"`
		ID      string `json:"id"`
		Message string `json:"message"`
	}
	_ = json.Unmarshal(scanner.Bytes(), &promptMsg)
	if os.Getenv("WP_FAKE_PI_HANG") == "1" {
		time.Sleep(30 * time.Second)
		return
	}
	if fileName := os.Getenv("WP_FAKE_PI_WRITE_FILE"); fileName != "" {
		if cwd, err := os.Getwd(); err == nil {
			_ = os.WriteFile(cwd+"/"+fileName, []byte(promptMsg.Message+"\n"), 0o644)
		}
	}
	if delayRaw := os.Getenv("WP_FAKE_PI_DELAY_MS"); delayRaw != "" {
		if delay, err := strconv.Atoi(delayRaw); err == nil && delay > 0 {
			writeJSONLine(map[string]any{
				"type":                  "message_update",
				"assistantMessageEvent": map[string]any{"type": "text_delta", "delta": "start:"},
			})
			time.Sleep(time.Duration(delay) * time.Millisecond)
		}
	}
	if strings.Contains(promptMsg.Message, "WAIT_STEER") {
		writeJSONLine(map[string]any{
			"type":                  "message_update",
			"assistantMessageEvent": map[string]any{"type": "text_delta", "delta": "working"},
		})
		for scanner.Scan() {
			var msg struct {
				Type    string `json:"type"`
				Message string `json:"message"`
			}
			if json.Unmarshal(scanner.Bytes(), &msg) != nil {
				continue
			}
			if msg.Type == "steer" {
				writeJSONLine(map[string]any{
					"type":                  "message_update",
					"assistantMessageEvent": map[string]any{"type": "text_delta", "delta": "steered:" + msg.Message},
				})
				writeJSONLine(map[string]any{"type": "agent_settled"})
				return
			}
		}
		return
	}
	writeJSONLine(map[string]any{
		"type":                  "message_update",
		"assistantMessageEvent": map[string]any{"type": "text_delta", "delta": "done:" + promptMsg.Message},
	})
	writeJSONLine(map[string]any{"type": "agent_settled"})
}

func runFakeOpencode() {
	args := os.Args[1:]
	withStandalone := false
	for _, arg := range args {
		if arg == "--standalone" {
			withStandalone = true
		}
	}
	if os.Getenv("WP_FAKE_OPENCODE_FAIL_STANDALONE") == "1" && withStandalone {
		fmt.Fprintln(os.Stderr, "error: unknown flag: --standalone")
		os.Exit(1)
	}
	writeJSONLine(map[string]any{"type": "tool_start", "tool": "bash"})
	writeJSONLine(map[string]any{"type": "tool_result", "tool": "bash"})
	writeJSONLine(map[string]any{"type": "text", "part": map[string]any{"text": "hello"}})
	writeJSONLine(map[string]any{"type": "text", "delta": " world"})
	writeJSONLine(map[string]any{"type": "result", "model": "test-model", "usage": map[string]any{
		"input_tokens": 3, "output_tokens": 4, "total_tokens": 7, "cache_read_tokens": 1,
	}})
}

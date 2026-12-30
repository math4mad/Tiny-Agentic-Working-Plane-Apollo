package main

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// AppService exposes the privileged desktop backend to local pages through
// Wails bindings. Remote pages get the Wails runtime injected by the webview
// too, but their runtime calls go to `<remote-origin>/wails/runtime`, which
// never reaches the local Go backend (see docs/wails-go-spike.md).
type AppService struct {
	app        *application.App
	mainWindow *application.WebviewWindow
	store      *Store
	manager    *DaemonManager

	originMu     sync.RWMutex
	activeOrigin string
}

// BootstrapInfo is returned to the launcher on boot.
type BootstrapInfo struct {
	DefaultURL string       `json:"defaultUrl"`
	SavedURL   string       `json:"savedUrl"`
	Daemon     DaemonStatus `json:"daemon"`
}

// ProbeResult is the reachable server summary returned by Probe.
type ProbeResult struct {
	URL        string `json:"url"`
	Status     int    `json:"status"`
	StatusText string `json:"statusText"`
}

func newAppService() *AppService {
	store := loadStore()
	return &AppService{
		store:   store,
		manager: newDaemonManager(store),
	}
}

func (s *AppService) attach(app *application.App, mainWindow *application.WebviewWindow) {
	s.app = app
	s.mainWindow = mainWindow
}

func (s *AppService) setupMenu() {
	if s.app == nil {
		return
	}
	menu := s.app.Menu.New()
	menu.AddRole(application.AppMenu)
	menu.AddRole(application.EditMenu)
	menu.AddRole(application.WindowMenu)
	runtimeMenu := menu.AddSubmenu("Runtime")
	runtimeMenu.Add("本地 Runtime…").
		SetAccelerator("CmdOrCtrl+Shift+r").
		OnClick(func(*application.Context) {
			_ = s.OpenRuntimeWindow()
		})
	runtimeMenu.Add("打开启动页").OnClick(func(*application.Context) {
		s.showLauncher()
	})
	s.app.Menu.Set(menu)
}

func (s *AppService) startDaemonIfConfigured() {
	go func() {
		_ = s.manager.start(false)
	}()
}

func (s *AppService) shutdown() {
	s.manager.stop(1800)
}

func (s *AppService) showLauncher() {
	if s.mainWindow != nil {
		s.mainWindow.SetURL("/")
	}
}

func (s *AppService) setActiveOrigin(origin string) {
	s.originMu.Lock()
	s.activeOrigin = origin
	s.originMu.Unlock()
}

func (s *AppService) getActiveOrigin() string {
	s.originMu.RLock()
	defer s.originMu.RUnlock()
	return s.activeOrigin
}

var schemeRE = regexp.MustCompile(`(?i)^[a-z][a-z0-9+.-]*://`)

// parseServerURL validates and normalizes a server address.
func parseServerURL(raw string) (string, error) {
	value := strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '\u200b' || r == '\u200c' || r == '\u200d' || r == '\ufeff' {
			return -1
		}
		return r
	}, raw)
	if value == "" {
		return "", errors.New("请输入服务端地址（Tailscale 链接和端口）")
	}
	if !schemeRE.MatchString(value) {
		value = "https://" + value
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return "", errors.New("地址格式不正确，请输入如 https://your-host.ts.net:8443/ 的地址")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "https" && scheme != "http" {
		return "", errors.New("仅支持 http:// 或 https:// 地址")
	}
	if parsed.Hostname() == "" {
		return "", errors.New("地址缺少主机名 / Tailscale 域名")
	}
	parsed.Scheme = scheme
	if parsed.Path == "" {
		parsed.Path = "/"
	}
	return parsed.String(), nil
}

func probeURL(target string, timeoutMs int) (ProbeResult, error) {
	if timeoutMs <= 0 {
		timeoutMs = 6000
	}
	client := &http.Client{Timeout: time.Duration(timeoutMs) * time.Millisecond}
	resp, err := client.Get(target)
	if err != nil {
		var netErr interface{ Timeout() bool }
		if errors.As(err, &netErr) && netErr.Timeout() {
			return ProbeResult{}, fmt.Errorf("连接超时（%dms）", timeoutMs)
		}
		return ProbeResult{}, err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode > 399 {
		detail := ""
		if resp.Status != "" {
			detail = " " + resp.Status
		}
		return ProbeResult{}, fmt.Errorf("服务端返回 HTTP %d%s", resp.StatusCode, detail)
	}
	return ProbeResult{URL: target, Status: resp.StatusCode, StatusText: resp.Status}, nil
}

// Bootstrap returns the default/saved server URL and daemon summary.
func (s *AppService) Bootstrap() BootstrapInfo {
	return BootstrapInfo{
		DefaultURL: defaultServerURL,
		SavedURL:   s.store.serverURL(),
		Daemon:     s.manager.status(),
	}
}

// Probe checks server root reachability (2xx/3xx counts as reachable).
func (s *AppService) Probe(rawURL string, timeoutMs int) (ProbeResult, error) {
	target, err := parseServerURL(rawURL)
	if err != nil {
		return ProbeResult{}, err
	}
	result, err := probeURL(target, timeoutMs)
	if err != nil {
		return ProbeResult{}, err
	}
	if parsed, parseErr := url.Parse(target); parseErr == nil {
		s.setActiveOrigin(parsed.Scheme + "://" + parsed.Host)
	}
	return result, nil
}

// Connect saves the server address and navigates the main window to it.
// skipProbe mirrors the launcher's "仍然尝试直接打开" button.
func (s *AppService) Connect(rawURL string, skipProbe bool) error {
	target, err := parseServerURL(rawURL)
	if err != nil {
		return err
	}
	if !skipProbe {
		if _, err := probeURL(target, 6000); err != nil {
			return err
		}
	}
	previous := s.store.serverURL()
	if err := s.store.setServerURL(target); err != nil {
		return err
	}
	if previous != target && s.manager.runningState() {
		s.manager.stop(1800)
		if err := s.manager.start(true); err != nil {
			s.manager.appendLog("切换服务端后重启 daemon 失败：" + err.Error())
		}
	}
	if parsed, parseErr := url.Parse(target); parseErr == nil {
		s.setActiveOrigin(parsed.Scheme + "://" + parsed.Host)
	}
	if s.mainWindow != nil {
		s.mainWindow.SetURL(target)
	}
	return nil
}

// DaemonStatus returns embedded daemon status, server runtimes and logs.
func (s *AppService) DaemonStatus() (DaemonStatus, error) {
	return s.manager.status(), nil
}

// StartDaemon manually starts the embedded daemon even when auto-start is off.
func (s *AppService) StartDaemon() (DaemonStatus, error) {
	err := s.manager.start(true)
	return s.manager.status(), err
}

// StopDaemon stops the embedded daemon.
func (s *AppService) StopDaemon() (DaemonStatus, error) {
	s.manager.stop(1800)
	return s.manager.status(), nil
}

// RestartDaemon restarts the embedded daemon with current settings.
func (s *AppService) RestartDaemon() (DaemonStatus, error) {
	s.manager.stop(1800)
	err := s.manager.start(true)
	return s.manager.status(), err
}

// ConfigureDaemon saves token/server/auto-start/concurrency and applies them.
// maxConcurrent <= 0 keeps the current concurrency setting.
func (s *AppService) ConfigureDaemon(token string, serverURL string, enabled bool, maxConcurrent int) (DaemonStatus, error) {
	return s.manager.configure(token, serverURL, enabled, maxConcurrent)
}

// OpenRuntimeWindow opens (or focuses) the local Runtime management window.
func (s *AppService) OpenRuntimeWindow() error {
	if s.app == nil {
		return errors.New("桌面应用尚未初始化")
	}
	if existing, ok := s.app.Window.GetByName("runtime"); ok {
		existing.Show()
		existing.Focus()
		return nil
	}
	s.app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:               "runtime",
		Title:              "Working Plane · 本地 Runtime",
		Width:              800,
		Height:             720,
		MinWidth:           620,
		MinHeight:          520,
		URL:                "/runtime.html",
		BackgroundColour:   application.NewRGB(250, 249, 247),
		UseApplicationMenu: true,
	})
	return nil
}

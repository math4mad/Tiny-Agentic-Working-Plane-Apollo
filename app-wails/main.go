package main

import (
	"embed"
	"log"
	"os"

	"github.com/wailsapp/wails/v3/pkg/application"

	"workingplane/internal/daemon"
)

//go:embed all:frontend/dist
var assets embed.FS

func isDaemonCLI(args []string) bool {
	if len(args) == 0 {
		return false
	}
	switch args[0] {
	case "start", "run", "login", "status", "help", "--help", "-h", "version", "--version":
		return true
	}
	return false
}

func main() {
	// Single binary doubles as the daemon CLI: `Working Plane start|login|status`.
	if isDaemonCLI(os.Args[1:]) {
		code := daemon.RunCLI(os.Args[1:], os.Stdout, os.Stderr)
		os.Exit(code)
	}

	svc := newAppService()
	app := application.New(application.Options{
		Name:        "Working Plane",
		Description: "Working Plane desktop shell with embedded local CLI daemon (Go/Wails)",
		Services: []application.Service{
			application.NewService(svc),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		OnShutdown: func() {
			svc.shutdown()
		},
	})

	mainWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             "main",
		Title:            "Working Plane",
		Width:            1440,
		Height:           900,
		MinWidth:         1024,
		MinHeight:        720,
		URL:              "/",
		BackgroundColour: application.NewRGB(250, 249, 247),
	})

	svc.attach(app, mainWindow)
	svc.setupMenu()
	svc.startDaemonIfConfigured()

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

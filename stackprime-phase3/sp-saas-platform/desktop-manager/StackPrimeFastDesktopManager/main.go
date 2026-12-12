package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	app := application.New(application.Options{
		Name:        "SPFastEnterpriseDesktopManager",
		Description: "StackPrime SP Fast Enterprise Desktop Manager",
		Services: []application.Service{
			application.NewService(&AgentService{}),
			application.NewService(&PlatformService{}),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "SP Fast Enterprise Desktop Manager",
		Width:            1280,
		Height:           820,
		BackgroundColour: application.NewRGB(7, 17, 30),
		URL:              "/",
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

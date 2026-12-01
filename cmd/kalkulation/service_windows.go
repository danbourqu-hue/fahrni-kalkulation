//go:build windows

package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"os/exec"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

const svcName = "FahrniKalkulation"

func isService() bool {
	ok, err := svc.IsWindowsService()
	return err == nil && ok
}

type service struct{ c config }

func (s service) Execute(args []string, req <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	status <- svc.Status{State: svc.StartPending}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- run(ctx, s.c) }()
	status <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	for {
		select {
		case err := <-done:
			if err != nil {
				log.Printf("Dienst beendet: %v", err)
				return false, 1
			}
			return false, 0
		case r := <-req:
			switch r.Cmd {
			case svc.Interrogate:
				status <- r.CurrentStatus
			case svc.Stop, svc.Shutdown:
				status <- svc.Status{State: svc.StopPending}
				cancel()
				select {
				case <-done:
				case <-time.After(10 * time.Second):
				}
				return false, 0
			}
		}
	}
}

func runService(c config) {
	if err := svc.Run(svcName, service{c}); err != nil {
		log.Fatal(err)
	}
}

func installService(args []string) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("Dienstverwaltung nicht erreichbar, bitte als Administrator ausführen: %w", err)
	}
	defer m.Disconnect()
	if s, err := m.OpenService(svcName); err == nil {
		s.Close()
		return fmt.Errorf("Dienst %s ist schon installiert", svcName)
	}
	s, err := m.CreateService(svcName, exe, mgr.Config{
		DisplayName: "Fahrni Kalkulation",
		Description: "Kalkulations-App Fenster und Fassaden (Web-Oberfläche im Firmennetz)",
		StartType:   mgr.StartAutomatic,
	}, args...)
	if err != nil {
		return err
	}
	defer s.Close()
	s.SetRecoveryActions([]mgr.RecoveryAction{{Type: mgr.ServiceRestart, Delay: 10 * time.Second}}, 86400)
	return s.Start()
}

func removeService() error {
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("Dienstverwaltung nicht erreichbar, bitte als Administrator ausführen: %w", err)
	}
	defer m.Disconnect()
	s, err := m.OpenService(svcName)
	if err != nil {
		return fmt.Errorf("Dienst %s ist nicht installiert", svcName)
	}
	defer s.Close()
	s.Control(svc.Stop)
	time.Sleep(2 * time.Second)
	return s.Delete()
}

// openBrowser öffnet die Adresse im Standardbrowser von Windows.
func openBrowser(url string) {
	if err := exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start(); err != nil {
		log.Printf("Browser konnte nicht geöffnet werden: %v", err)
	}
}

// noQuickEdit schaltet im Konsolenfenster den Markiermodus ab. Ein Mausklick ins Fenster
// würde sonst das Programm anhalten, bis jemand Enter drückt, und der Browser bekäme keine Antwort.
func noQuickEdit() {
	h, err := windows.GetStdHandle(windows.STD_INPUT_HANDLE)
	if err != nil {
		return
	}
	var mode uint32
	if windows.GetConsoleMode(h, &mode) != nil {
		return
	}
	const quickEdit, extended = 0x0040, 0x0080
	windows.SetConsoleMode(h, (mode&^quickEdit)|extended)
}

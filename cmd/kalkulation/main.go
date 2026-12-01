// Fahrni Kalkulation: eigenständige Kalkulations-App für Fenster und Fassaden.
// Eine einzige Programmdatei mit eingebauter Datenbank und Web-Oberfläche.
package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"fahrni/kalkulation/internal/server"
	"fahrni/kalkulation/internal/store"
	"fahrni/kalkulation/web"
)

var version = "0.4.1-pilot"

type config struct {
	Port    int
	Daten   string
	TLSCert string
	TLSKey  string
	Browser bool // beim Start per Doppelklick den Browser öffnen
}

func parseFlags(args []string) (config, error) {
	exe, _ := os.Executable()
	fs := flag.NewFlagSet("kalkulation", flag.ContinueOnError)
	c := config{}
	fs.IntVar(&c.Port, "port", 8080, "Port im Firmennetz")
	fs.StringVar(&c.Daten, "daten", filepath.Join(filepath.Dir(exe), "daten"), "Ordner für Datenbank, Sicherungen und Protokoll")
	fs.StringVar(&c.TLSCert, "zertifikat", "", "optional: HTTPS-Zertifikat (PEM)")
	fs.StringVar(&c.TLSKey, "schluessel", "", "optional: HTTPS-Schlüssel (PEM)")
	noBrowser := fs.Bool("ohne-browser", false, "beim Start keinen Browser öffnen")
	err := fs.Parse(args)
	c.Browser = !*noBrowser
	return c, err
}

func usage() {
	fmt.Print(`Fahrni Kalkulation ` + version + `

  kalkulation.exe                      starten (Konsole)
  kalkulation.exe installieren [opt]   als Windows-Dienst installieren und starten
  kalkulation.exe deinstallieren       Windows-Dienst entfernen (Daten bleiben erhalten)
  kalkulation.exe sicherung [opt]      Datenbank jetzt sichern
  kalkulation.exe admin-passwort [opt] neues Passwort für den Benutzer «admin» setzen

Optionen:
  -port 8080            Port im Firmennetz
  -daten <Ordner>       Datenordner (Standard: «daten» neben der .exe)
  -zertifikat <datei>   HTTPS-Zertifikat, zusammen mit -schluessel
  -ohne-browser         beim Start keinen Browser öffnen
`)
}

func main() {
	args := os.Args[1:]
	cmd := ""
	if len(args) > 0 && !strings.HasPrefix(args[0], "-") {
		cmd, args = args[0], args[1:]
	}
	c, err := parseFlags(args)
	if err != nil {
		usage()
		os.Exit(2)
	}
	switch cmd {
	case "":
		if isService() {
			runService(c)
			return
		}
		// Start per Doppelklick: Konsolenfenster bleibt offen, solange das Programm läuft.
		noQuickEdit()
		if err := run(context.Background(), c); err != nil {
			fmt.Fprintln(os.Stderr, "\nFehler:", err)
			if strings.Contains(err.Error(), "bind") || strings.Contains(err.Error(), "address already in use") || strings.Contains(err.Error(), "Only one usage") {
				fmt.Fprintf(os.Stderr, "Port %d ist schon belegt. Läuft die Kalkulation bereits (z. B. als Dienst oder in einem anderen Fenster)?\nDann einfach im Browser http://localhost:%d öffnen.\n", c.Port, c.Port)
			}
			waitEnter()
			os.Exit(1)
		}
	case "installieren":
		fatal(installService(args))
		fmt.Println("Dienst «FahrniKalkulation» installiert und gestartet.")
		fmt.Printf("Aufruf im Browser: http://%s:%d\n", hostname(), c.Port)
	case "deinstallieren":
		fatal(removeService())
		fmt.Println("Dienst entfernt. Der Datenordner bleibt erhalten:", c.Daten)
	case "sicherung":
		st, err := openStore(c)
		fatal(err)
		p, err := backup(st, c.Daten)
		fatal(err)
		fmt.Println("Sicherung geschrieben:", p)
	case "admin-passwort":
		st, err := openStore(c)
		fatal(err)
		pw := store.RandomToken(6)
		fatal(resetAdmin(st, pw))
		fmt.Println("Neues Passwort für «admin»:", pw, "(muss bei der Anmeldung geändert werden)")
	default:
		usage()
		os.Exit(2)
	}
}

func fatal(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "Fehler:", err)
		os.Exit(1)
	}
}

func hostname() string {
	h, err := os.Hostname()
	if err != nil {
		return "localhost"
	}
	return h
}

func openStore(c config) (*store.Store, error) {
	if err := os.MkdirAll(c.Daten, 0o700); err != nil {
		return nil, fmt.Errorf("Datenordner %s: %w", c.Daten, err)
	}
	return store.Open(c.Daten)
}

func resetAdmin(st *store.Store, pw string) error {
	us, err := st.Users()
	if err != nil {
		return err
	}
	for _, u := range us {
		if strings.EqualFold(u.Username, "admin") {
			return st.SetPassword(u.ID, pw, true)
		}
	}
	_, err = st.CreateUser("admin", "Administrator", pw, "admin", true)
	return err
}

// firstRun legt beim ersten Start den Benutzer «admin» mit einem Zufallspasswort an.
func firstRun(st *store.Store, dir string) error {
	n, err := st.CountUsers()
	if err != nil || n > 0 {
		return err
	}
	pw := store.RandomToken(6)
	if _, err := st.CreateUser("admin", "Administrator", pw, "admin", true); err != nil {
		return err
	}
	f := filepath.Join(dir, "ERSTES-ADMIN-PASSWORT.txt")
	msg := fmt.Sprintf("Erste Anmeldung bei Fahrni Kalkulation\r\n\r\nBenutzer: admin\r\nPasswort: %s\r\n\r\nDas Passwort muss bei der ersten Anmeldung geändert werden.\r\nDiese Datei danach löschen.\r\n", pw)
	if err := os.WriteFile(f, []byte(msg), 0o600); err != nil {
		return err
	}
	log.Printf("Erster Start: Benutzer «admin» angelegt, Passwort steht in %s", f)
	if !isService() {
		fmt.Printf("\n  ERSTE ANMELDUNG\n  Benutzer: admin\n  Passwort: %s\n  (muss bei der ersten Anmeldung geändert werden)\n\n", pw)
	}
	return nil
}

func backup(st *store.Store, dir string) (string, error) {
	bd := filepath.Join(dir, "sicherung")
	if err := os.MkdirAll(bd, 0o700); err != nil {
		return "", err
	}
	p := filepath.Join(bd, "kalkulation-"+time.Now().Format("2006-01-02-1504")+".db")
	os.Remove(p)
	if err := st.Backup(p); err != nil {
		return "", err
	}
	// die letzten 30 Sicherungen behalten
	m, _ := filepath.Glob(filepath.Join(bd, "kalkulation-*.db"))
	sort.Strings(m)
	for len(m) > 30 {
		os.Remove(m[0])
		m = m[1:]
	}
	return p, nil
}

func run(ctx context.Context, c config) error {
	st, err := openStore(c)
	if err != nil {
		return err
	}
	defer st.Close()
	if lf, err := os.OpenFile(filepath.Join(c.Daten, "protokoll.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		log.SetOutput(multiWriter{os.Stderr, lf})
		defer lf.Close()
	}
	if err := firstRun(st, c.Daten); err != nil {
		return err
	}
	go func() { // tägliche Sicherung
		for {
			if p, err := backup(st, c.Daten); err != nil {
				log.Printf("Sicherung fehlgeschlagen: %v", err)
			} else {
				log.Printf("Sicherung: %s", p)
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(24 * time.Hour):
			}
		}
	}()
	secure := c.TLSCert != ""
	srv := &http.Server{
		Addr:              fmt.Sprintf(":%d", c.Port),
		Handler:           server.New(st, web.Files(), secure).Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		TLSConfig:         &tls.Config{MinVersion: tls.VersionTLS12},
	}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(sctx)
	}()
	scheme := "http"
	if secure {
		scheme = "https"
	}
	log.Printf("Fahrni Kalkulation %s läuft: %s://%s:%d (Daten: %s)", version, scheme, hostname(), c.Port, c.Daten)
	ln, err := net.Listen("tcp", srv.Addr)
	if err != nil {
		return err
	}
	if !isService() {
		local := fmt.Sprintf("%s://localhost:%d", scheme, c.Port)
		fmt.Printf("\n  Fahrni Kalkulation läuft.\n  Auf diesem Computer:   %s\n  Im Firmennetz:         %s://%s:%d\n  Beenden: dieses Fenster schliessen.\n\n", local, scheme, hostname(), c.Port)
		if c.Browser {
			openBrowser(local)
		}
	}
	if secure {
		err = srv.ServeTLS(ln, c.TLSCert, c.TLSKey)
	} else {
		err = srv.Serve(ln)
	}
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

type multiWriter []interface{ Write([]byte) (int, error) }

func (m multiWriter) Write(p []byte) (int, error) {
	for _, w := range m {
		w.Write(p)
	}
	return len(p), nil
}

// waitEnter hält das Konsolenfenster nach einem Fehler offen, damit die Meldung lesbar bleibt.
func waitEnter() {
	fmt.Fprint(os.Stderr, "\nZum Schliessen Enter drücken …")
	var b [1]byte
	os.Stdin.Read(b[:])
}

// Package server stellt die Web-Oberfläche und die JSON-API bereit.
package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	"fahrni/kalkulation/internal/calc"
	"fahrni/kalkulation/internal/importer"
	"fahrni/kalkulation/internal/store"
)

const (
	cookieName  = "fk_session"
	sessionTTL  = 12 * time.Hour
	maxUpload   = 64 << 20
	maxJSONBody = 4 << 20
)

type Server struct {
	st     *store.Store
	static fs.FS
	secure bool // Cookie nur über HTTPS
	mu     sync.Mutex
	fails  map[string][]time.Time // fehlgeschlagene Logins pro Adresse
}

func New(st *store.Store, static fs.FS, secure bool) *Server {
	return &Server{st: st, static: static, secure: secure, fails: map[string][]time.Time{}}
}

type ctxUser struct{}

type handler func(w http.ResponseWriter, r *http.Request, u store.User) error

type httpErr struct {
	code int
	msg  string
}

func (e httpErr) Error() string { return e.msg }

func bad(msg string) error       { return httpErr{400, msg} }
func forbidden(msg string) error { return httpErr{403, msg} }

func (s *Server) Handler() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("POST /api/login", s.login)
	m.HandleFunc("POST /api/logout", s.logout)
	m.Handle("GET /api/me", s.auth(s.me, false))
	m.Handle("POST /api/me/passwort", s.auth(s.changePassword, false))

	m.Handle("GET /api/projekte", s.auth(s.listProjects, false))
	m.Handle("POST /api/projekte", s.auth(s.createProject, true))
	m.Handle("GET /api/projekte/{id}", s.auth(s.proj(s.getProject), false))
	m.Handle("PUT /api/projekte/{id}", s.auth(s.proj(s.updateProject), true))
	m.Handle("DELETE /api/projekte/{id}", s.auth(s.proj(s.deleteProject), true))
	m.Handle("GET /api/projekte/{id}/positionen", s.auth(s.proj(s.listPositions), false))
	m.Handle("POST /api/projekte/{id}/positionen", s.auth(s.proj(s.addPosition), true))
	m.Handle("POST /api/projekte/{id}/import/lv", s.auth(s.proj(s.importLV), true))
	m.Handle("POST /api/projekte/{id}/import/kalkulation", s.auth(s.proj(s.importKalk), true))
	m.Handle("GET /api/projekte/{id}/importpruefung", s.auth(s.proj(s.importChecks), false))
	m.Handle("GET /api/projekte/{id}/ta", s.auth(s.proj(s.getTA), false))
	m.Handle("PUT /api/projekte/{id}/ta", s.auth(s.proj(s.putTA), true))
	m.Handle("POST /api/projekte/{id}/import/ta", s.auth(s.proj(s.importTA), true))
	m.Handle("POST /api/projekte/{id}/ta.xlsx", s.auth(s.proj(s.taXLSX), false))
	m.Handle("GET /api/projekte/{id}/stuecklisten", s.auth(s.proj(s.listSL), false))
	m.Handle("GET /api/projekte/{id}/stuecklisten/{ta}", s.auth(s.proj(s.getSL), false))
	m.Handle("PUT /api/projekte/{id}/stuecklisten/{ta}", s.auth(s.proj(s.putSL), true))
	m.Handle("POST /api/projekte/{id}/import/stueckliste", s.auth(s.proj(s.importSL), true))
	m.Handle("GET /api/stammdaten", s.auth(s.getStammdaten, false))
	m.Handle("PUT /api/stammdaten", s.auth(s.putStammdaten, true))
	m.Handle("GET /api/projekte/{id}/total", s.auth(s.proj(s.totals), false))
	m.Handle("GET /api/projekte/{id}/einkauf.xlsx", s.auth(s.proj(s.einkaufXLSX), false))
	m.Handle("GET /api/projekte/{id}/protokoll", s.auth(s.proj(s.audit), false))
	m.Handle("GET /api/projekte/{id}/offerte-entwurf", s.auth(s.proj(s.offerDraft), false))
	m.Handle("GET /api/projekte/{id}/offerten", s.auth(s.proj(s.listOffers), false))
	m.Handle("POST /api/projekte/{id}/offerten", s.auth(s.proj(s.createOffer), true))
	m.Handle("GET /api/projekte/{id}/offerten/{oid}", s.auth(s.proj(s.getOffer), false))
	m.Handle("GET /api/projekte/{id}/sitzungen", s.auth(s.proj(s.listProjectMeetings), false))
	m.Handle("GET /api/sitzungen", s.auth(s.listMeetings, false))
	m.Handle("POST /api/sitzungen", s.auth(s.createMeeting, true))
	m.Handle("GET /api/sitzungen/{mid}", s.auth(s.getMeeting, false))
	m.Handle("PUT /api/sitzungen/{mid}", s.auth(s.updateMeeting, true))
	m.Handle("DELETE /api/sitzungen/{mid}", s.auth(s.deleteMeeting, true))
	m.Handle("GET /api/sitzung-vorlagen", s.auth(s.getMeetingTemplates, false))
	m.Handle("PUT /api/sitzung-vorlagen", s.auth(s.putMeetingTemplates, true))
	m.Handle("GET /api/offerten", s.auth(s.allOffers, false))
	m.Handle("PUT /api/positionen/{id}", s.auth(s.posn(s.updatePosition), true))
	m.Handle("DELETE /api/positionen/{id}", s.auth(s.posn(s.deletePosition), true))
	m.Handle("POST /api/positionen/{id}/uebertragen", s.auth(s.posn(s.copyCalc), true))

	m.Handle("GET /api/vorlage", s.auth(s.getTemplate, false))
	m.Handle("PUT /api/vorlage", s.auth(s.putTemplate, true))

	m.Handle("GET /api/benutzer", s.auth(s.listUsers, false))
	m.Handle("GET /api/personen", s.auth(s.listPeople, false))
	m.Handle("POST /api/benutzer", s.auth(s.createUser, true))
	m.Handle("PUT /api/benutzer/{id}", s.auth(s.updateUser, true))
	m.Handle("POST /api/benutzer/{id}/passwort", s.auth(s.resetPassword, true))

	m.Handle("/", http.FileServerFS(s.static))
	return secHeaders(recoverPanic(m))
}

// recoverPanic fängt einen Programmfehler in einer Anfrage ab, schreibt ihn ins Protokollfenster
// und meldet ihn dem Browser verständlich, statt die Verbindung abzubrechen.
func recoverPanic(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				log.Printf("Programmfehler bei %s %s: %v\n%s", r.Method, r.URL.Path, v, debug.Stack())
				writeErr(w, httpErr{500, fmt.Sprintf("Programmfehler: %v. Bitte die Meldung im Programmfenster an den Support weitergeben.", v)})
			}
		}()
		h.ServeHTTP(w, r)
	})
}

func secHeaders(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
		}
		h.ServeHTTP(w, r)
	})
}

// proj lässt nur Benutzer durch, die das Projekt {id} sehen dürfen. Fremde Projekte gelten als nicht vorhanden.
func (s *Server) proj(h handler) handler {
	return func(w http.ResponseWriter, r *http.Request, u store.User) error {
		id, err := pathID(r)
		if err != nil {
			return err
		}
		p, err := s.st.Project(id)
		if err != nil {
			return err
		}
		if !u.CanSee(p) {
			return store.ErrNotFound
		}
		return h(w, r, u)
	}
}

// posn prüft dasselbe für Routen mit einer Positions-ID.
func (s *Server) posn(h handler) handler {
	return func(w http.ResponseWriter, r *http.Request, u store.User) error {
		id, err := pathID(r)
		if err != nil {
			return err
		}
		ps, err := s.st.Position(id)
		if err != nil {
			return err
		}
		p, err := s.st.Project(ps.ProjectID)
		if err != nil {
			return err
		}
		if !u.CanSee(p) {
			return store.ErrNotFound
		}
		return h(w, r, u)
	}
}

// auth prüft die Sitzung; write=true verlangt Schreibrechte und schützt gegen fremde Seiten (CSRF).
func (s *Server) auth(h handler, write bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(cookieName)
		if err != nil {
			writeErr(w, httpErr{401, "Bitte anmelden"})
			return
		}
		u, err := s.st.Session(c.Value)
		if err != nil {
			writeErr(w, httpErr{401, "Sitzung abgelaufen, bitte neu anmelden"})
			return
		}
		if r.Method != http.MethodGet {
			if r.Header.Get("X-Requested-With") != "fahrni" {
				writeErr(w, forbidden("Anfrage abgelehnt"))
				return
			}
			if u.MustChange && r.URL.Path != "/api/me/passwort" {
				writeErr(w, forbidden("Bitte zuerst ein eigenes Passwort setzen"))
				return
			}
		}
		if u.Role == "konstruktion" {
			w2, ok := konstrAllowed[r.Pattern]
			if !ok {
				writeErr(w, forbidden("Mit deiner Rolle siehst du nur Stücklisten und die TA-Struktur"))
				return
			}
			write = write && !w2
		}
		if write && !u.CanEdit() {
			writeErr(w, forbidden("Mit deiner Rolle kannst du nur lesen"))
			return
		}
		if u.Role == "produktion" && !prodAllowed[r.Pattern] {
			writeErr(w, forbidden("Mit deiner Rolle siehst du nur freigegebene Stücklisten"))
			return
		}
		if err := h(w, r, u); err != nil {
			writeErr(w, err)
		}
	})
}

func writeJSON(w http.ResponseWriter, v any) error {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	return json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	code := 500
	msg := "Interner Fehler, bitte erneut versuchen"
	var he httpErr
	switch {
	case errors.As(err, &he):
		code, msg = he.code, he.msg
	case errors.Is(err, store.ErrNotFound):
		code, msg = 404, "Nicht gefunden"
	case errors.Is(err, store.ErrConflict):
		code, msg = 409, "Diese Daten wurden inzwischen von jemand anderem geändert. Lade neu, um die aktuelle Version zu sehen."
	default:
		log.Printf("Fehler: %v", err)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func readJSON(r *http.Request, v any) error {
	if err := json.NewDecoder(io.LimitReader(r.Body, maxJSONBody)).Decode(v); err != nil {
		return bad("Ungültige Daten: " + err.Error())
	}
	return nil
}

func pathID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		return 0, bad("ungültige ID")
	}
	return id, nil
}

/* ---------- Login ---------- */

func clientIP(r *http.Request) string {
	h := r.RemoteAddr
	if i := strings.LastIndex(h, ":"); i > 0 {
		h = h[:i]
	}
	return h
}

func (s *Server) tooManyFails(ip string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	cut := time.Now().Add(-10 * time.Minute)
	var keep []time.Time
	for _, t := range s.fails[ip] {
		if t.After(cut) {
			keep = append(keep, t)
		}
	}
	s.fails[ip] = keep
	return len(keep) >= 8
}

func (s *Server) addFail(ip string) {
	s.mu.Lock()
	s.fails[ip] = append(s.fails[ip], time.Now())
	s.mu.Unlock()
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r)
	if s.tooManyFails(ip) {
		writeErr(w, httpErr{429, "Zu viele Fehlversuche. Warte 10 Minuten und versuche es dann erneut."})
		return
	}
	var in struct{ Username, Password string }
	if err := readJSON(r, &in); err != nil {
		writeErr(w, err)
		return
	}
	tok, u, err := s.st.Login(in.Username, in.Password, sessionTTL)
	if err != nil {
		s.addFail(ip)
		writeErr(w, httpErr{401, "Benutzername oder Passwort stimmt nicht"})
		return
	}
	s.st.Audit(u.ID, 0, "benutzer", u.ID, "angemeldet", ip)
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: tok, Path: "/", HttpOnly: true, Secure: s.secure,
		SameSite: http.SameSiteStrictMode, MaxAge: int(sessionTTL.Seconds())})
	writeJSON(w, u)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(cookieName); err == nil {
		s.st.Logout(c.Value)
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
	w.WriteHeader(204)
}

func (s *Server) me(w http.ResponseWriter, r *http.Request, u store.User) error {
	return writeJSON(w, map[string]any{"user": u, "roles": store.Roles, "sichten": store.Sichten, "statuses": store.Statuses, "defaults": calc.DefaultSettings()})
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request, u store.User) error {
	var in struct{ Old, New string }
	if err := readJSON(r, &in); err != nil {
		return err
	}
	if _, _, err := s.st.Login(u.Username, in.Old, time.Minute); err != nil {
		return bad("Das bisherige Passwort stimmt nicht")
	}
	if in.Old == in.New {
		return bad("Das neue Passwort muss anders sein als das bisherige")
	}
	if err := s.st.SetPassword(u.ID, in.New, false); err != nil {
		return bad(err.Error())
	}
	s.st.Audit(u.ID, 0, "benutzer", u.ID, "Passwort geändert", "")
	return writeJSON(w, map[string]bool{"ok": true})
}

/* ---------- Projekte ---------- */

type projectSummary struct {
	store.Project
	Positionen int         `json:"positionen"`
	Typen      int         `json:"typen"`
	Total      calc.Totals `json:"total"`
}

func (s *Server) summarize(p store.Project) (projectSummary, error) {
	ps, err := s.st.Positions(p.ID)
	if err != nil {
		return projectSummary{}, err
	}
	typen := map[string]bool{}
	cps := make([]calc.Position, len(ps))
	for i, x := range ps {
		typen[x.Typ] = true
		cps[i] = x.Calc()
	}
	return projectSummary{Project: p, Positionen: len(ps), Typen: len(typen), Total: calc.Sum(cps, p.Settings)}, nil
}

func (s *Server) listProjects(w http.ResponseWriter, r *http.Request, u store.User) error {
	ps, err := s.st.Projects(r.URL.Query().Get("archiv") == "1")
	if err != nil {
		return err
	}
	if u.Role == "produktion" {
		return s.prodProjects(w, ps)
	}
	if u.Role == "konstruktion" {
		return s.konstrProjects(w, ps, u)
	}
	out := []projectSummary{}
	for _, p := range ps {
		if !u.CanSee(p) {
			continue
		}
		sm, err := s.summarize(p)
		if err != nil {
			return err
		}
		out = append(out, sm)
	}
	return writeJSON(w, out)
}

func (s *Server) createProject(w http.ResponseWriter, r *http.Request, u store.User) error {
	var p store.Project
	if err := readJSON(r, &p); err != nil {
		return err
	}
	p, err := s.st.CreateProject(p, u)
	if err != nil {
		return bad(err.Error())
	}
	return writeJSON(w, p)
}

func (s *Server) getProject(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	p, err := s.st.Project(id)
	if err != nil {
		return err
	}
	if u.Role == "produktion" {
		return writeJSON(w, prodProject(p))
	}
	if u.Role == "konstruktion" {
		return writeJSON(w, konstrProject(p))
	}
	return writeJSON(w, p)
}

func (s *Server) updateProject(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var p store.Project
	if err := readJSON(r, &p); err != nil {
		return err
	}
	p.ID = id
	old, err := s.st.Project(id)
	if err != nil {
		return err
	}
	if old.PL != p.PL || old.Stv != p.Stv || old.Standort != strings.TrimSpace(p.Standort) || old.Abteilung != strings.TrimSpace(p.Abteilung) {
		if !(u.Role == "admin" || u.Role == "gl" || u.ID == old.PL || u.ID == old.Stv) {
			return forbidden("PL, Stellvertretung, Standort und Abteilung ändern nur PL, Stv. PL, Geschäftsleitung oder Administrator")
		}
		if p.PL == 0 {
			return bad("Bitte einen Projektleiter wählen")
		}
	}
	p.CreatedBy = old.CreatedBy
	if !u.CanSee(p) {
		return bad("Mit dieser Zuteilung würdest du das Projekt selbst nicht mehr sehen. Trage dich als PL oder Stv. ein oder frage die Geschäftsleitung.")
	}
	out, err := s.st.UpdateProject(p, u)
	if err != nil {
		return err
	}
	return writeJSON(w, out)
}

func (s *Server) deleteProject(w http.ResponseWriter, r *http.Request, u store.User) error {
	if u.Role != "admin" {
		return forbidden("Nur Administratoren können Projekte löschen. Archivieren geht mit jeder Schreibrolle.")
	}
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if err := s.st.DeleteProject(id, u); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) totals(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	p, err := s.st.Project(id)
	if err != nil {
		return err
	}
	if q := r.URL.Query().Get("ids"); q != "" { // Detailbudget: nur ausgewählte Positionen
		return s.detailTotals(w, p, q)
	}
	sm, err := s.summarize(p)
	if err != nil {
		return err
	}
	return writeJSON(w, sm)
}

// detailTotals rechnet das Budget nur für die gewählten Positionen, mit den Konditionen des Projekts.
// Zuschläge und Pauschalabzug gehören zum ganzen Projekt und bleiben draussen.
func (s *Server) detailTotals(w http.ResponseWriter, p store.Project, q string) error {
	want := map[int64]bool{}
	for _, f := range strings.Split(q, ",") {
		if n, err := strconv.ParseInt(strings.TrimSpace(f), 10, 64); err == nil {
			want[n] = true
		}
	}
	ps, err := s.st.Positions(p.ID)
	if err != nil {
		return err
	}
	var cps []calc.Position
	typen := map[string]bool{}
	for _, x := range ps {
		if want[x.ID] {
			cps = append(cps, x.Calc())
			typen[x.Typ] = true
		}
	}
	set := p.Settings
	set.Zuschlaege, set.Pauschalabzug, set.AbzugRabatt = nil, 0, 0
	return writeJSON(w, projectSummary{Project: p, Positionen: len(cps), Typen: len(typen), Total: calc.Sum(cps, set)})
}

func (s *Server) audit(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	a, err := s.st.AuditLog(id, 300)
	if err != nil {
		return err
	}
	return writeJSON(w, a)
}

/* ---------- Positionen ---------- */

func (s *Server) listPositions(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	ps, err := s.st.Positions(id)
	if err != nil {
		return err
	}
	if u.Role == "konstruktion" {
		p, err := s.st.Project(id)
		if err != nil {
			return err
		}
		return writeJSON(w, konstrPositions(ps, p.Settings))
	}
	return writeJSON(w, ps)
}

func (s *Server) addPosition(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if _, err := s.st.Project(id); err != nil {
		return err
	}
	var p store.Position
	if err := readJSON(r, &p); err != nil {
		return err
	}
	if _, err := s.st.AddPositions(id, []store.Position{p}, u, "von Hand erfasst"); err != nil {
		return err
	}
	ps, err := s.st.Positions(id)
	if err != nil {
		return err
	}
	return writeJSON(w, ps[len(ps)-1])
}

func (s *Server) updatePosition(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var p store.Position
	if err := readJSON(r, &p); err != nil {
		return err
	}
	p.ID = id
	out, err := s.st.UpdatePosition(p, u)
	if err != nil {
		return err
	}
	return writeJSON(w, out)
}

func (s *Server) deletePosition(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if err := s.st.DeletePosition(id, u); err != nil {
		return err
	}
	w.WriteHeader(204)
	return nil
}

func (s *Server) copyCalc(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in struct {
		To []int64 `json:"to"`
	}
	if err := readJSON(r, &in); err != nil {
		return err
	}
	n, err := s.st.CopyCalc(id, in.To, u)
	if err != nil {
		return err
	}
	return writeJSON(w, map[string]int{"count": n})
}

/* ---------- Import ---------- */

func uploadFile(r *http.Request) (io.ReadCloser, string, error) {
	r.Body = http.MaxBytesReader(nil, r.Body, maxUpload)
	f, h, err := r.FormFile("datei")
	if err != nil {
		return nil, "", bad("Keine Datei erhalten (max. 64 MB)")
	}
	return f, h.Filename, nil
}

func (s *Server) importLV(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	if _, err := s.st.Project(id); err != nil {
		return err
	}
	f, name, err := uploadFile(r)
	if err != nil {
		return err
	}
	defer f.Close()
	res, err := importer.ParseLV(f)
	if err != nil {
		return bad(err.Error())
	}
	n, err := s.st.AddPositions(id, res.Positions, u, "LV-Import "+name)
	if err != nil {
		return err
	}
	return writeJSON(w, map[string]any{"count": n, "typen": res.Typen, "titel": res.Titel})
}

func (s *Server) importKalk(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	p, err := s.st.Project(id)
	if err != nil {
		return err
	}
	f, name, err := uploadFile(r)
	if err != nil {
		return err
	}
	defer f.Close()
	res, err := importer.ParseKalkulation(f)
	if err != nil {
		return bad(err.Error())
	}
	existing, err := s.st.Positions(id)
	if err != nil {
		return err
	}
	upd, add := importer.Merge(existing, res.Positions)
	for _, e := range upd {
		if _, err := s.st.UpdatePosition(e, u); err != nil {
			return err
		}
	}
	if len(add) > 0 {
		if _, err := s.st.AddPositions(id, add, u, "Kalkulation "+name); err != nil {
			return err
		}
	}
	// Ansätze und Konditionen aus der Datei übernehmen
	p.Settings.Rates, p.Settings.TB, p.Settings.DB, p.Settings.Transport = res.Settings.Rates, res.Settings.TB, res.Settings.DB, res.Settings.Transport
	p.Settings.Rabatt, p.Settings.Skonto, p.Settings.Bauabzug, p.Settings.MWST = res.Settings.Rabatt, res.Settings.Skonto, res.Settings.Bauabzug, res.Settings.MWST
	if len(res.Settings.Zuschlaege) > 0 {
		p.Settings.Zuschlaege = res.Settings.Zuschlaege
	}
	if res.Settings.Pauschalabzug != 0 {
		p.Settings.Pauschalabzug, p.Settings.PauschalNote = res.Settings.Pauschalabzug, res.Settings.PauschalNote
	}
	p.Settings.AbzugRabatt, p.Settings.AbzugRabattNote = res.Settings.AbzugRabatt, res.Settings.AbzugRabattNote
	if _, err := s.st.UpdateProject(p, u); err != nil {
		return err
	}
	s.st.Audit(u.ID, id, "projekt", id, "Kalkulation übernommen", name)
	if res.Excel != nil {
		res.Excel.Datei = name
		if b, err := json.Marshal(res.Excel); err == nil {
			if err := s.st.SaveImportCheck(id, name, b, u); err != nil {
				return err
			}
		}
	}
	manuell := 0
	for _, x := range res.Positions {
		manuell += x.Calc().Manual()
	}
	return writeJSON(w, map[string]int{"aktualisiert": len(upd), "neu": len(add), "manuell": manuell + len(res.Settings.Zuschlaege) + map[bool]int{true: 1}[res.Settings.Pauschalabzug != 0] + map[bool]int{true: 1}[res.Settings.AbzugRabatt != 0]})
}

func (s *Server) importChecks(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	cs, err := s.st.ImportChecks(id)
	if err != nil {
		return err
	}
	return writeJSON(w, cs)
}

/* ---------- Benutzer ---------- */

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request, u store.User) error {
	if u.Role != "admin" {
		return forbidden("Nur für Administratoren")
	}
	us, err := s.st.Users()
	if err != nil {
		return err
	}
	return writeJSON(w, us)
}

// listPeople liefert die aktiven Benutzer für die Auswahl von PL und Stellvertretung.
func (s *Server) listPeople(w http.ResponseWriter, r *http.Request, u store.User) error {
	us, err := s.st.Users()
	if err != nil {
		return err
	}
	type person struct {
		ID        int64  `json:"id"`
		Name      string `json:"name"`
		Standort  string `json:"standort"`
		Abteilung string `json:"abteilung"`
	}
	out := []person{}
	for _, x := range us {
		if x.Active {
			out = append(out, person{x.ID, x.Name, x.Standort, x.Abteilung})
		}
	}
	return writeJSON(w, out)
}

func (s *Server) createUser(w http.ResponseWriter, r *http.Request, u store.User) error {
	if u.Role != "admin" {
		return forbidden("Nur für Administratoren")
	}
	var in struct{ Username, Name, Role, Password, Standort, Abteilung, Sicht string }
	if err := readJSON(r, &in); err != nil {
		return err
	}
	if in.Sicht == "" {
		in.Sicht = "eigene"
	}
	if _, ok := store.Sichten[in.Sicht]; !ok {
		return bad("unbekannte Sicht")
	}
	nu, err := s.st.CreateUser(in.Username, in.Name, in.Password, in.Role, true)
	if err != nil {
		return bad(err.Error())
	}
	if err := s.st.UpdateUser(nu.ID, nu.Name, nu.Role, true, in.Standort, in.Abteilung, in.Sicht); err != nil {
		return bad(err.Error())
	}
	s.st.Audit(u.ID, 0, "benutzer", nu.ID, "angelegt", nu.Username+" ("+nu.Role+")")
	return writeJSON(w, nu)
}

func (s *Server) updateUser(w http.ResponseWriter, r *http.Request, u store.User) error {
	if u.Role != "admin" {
		return forbidden("Nur für Administratoren")
	}
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in struct {
		Name, Role, Standort, Abteilung, Sicht string
		Active                                 bool
	}
	if err := readJSON(r, &in); err != nil {
		return err
	}
	if id == u.ID && (in.Role != "admin" || !in.Active) {
		return bad("Du kannst dir die Administrator-Rolle nicht selbst wegnehmen")
	}
	if in.Sicht == "" {
		in.Sicht = "eigene"
	}
	if err := s.st.UpdateUser(id, in.Name, in.Role, in.Active, in.Standort, in.Abteilung, in.Sicht); err != nil {
		return bad(err.Error())
	}
	s.st.Audit(u.ID, 0, "benutzer", id, "geändert", fmt.Sprintf("%s, Sicht %s, Standort %q, Abteilung %q", in.Role, in.Sicht, in.Standort, in.Abteilung))
	return writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) resetPassword(w http.ResponseWriter, r *http.Request, u store.User) error {
	if u.Role != "admin" {
		return forbidden("Nur für Administratoren")
	}
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in struct{ Password string }
	if err := readJSON(r, &in); err != nil {
		return err
	}
	if err := s.st.SetPassword(id, in.Password, true); err != nil {
		return bad(err.Error())
	}
	s.st.Audit(u.ID, 0, "benutzer", id, "Passwort zurückgesetzt", "")
	return writeJSON(w, map[string]bool{"ok": true})
}

func (s *Server) getTemplate(w http.ResponseWriter, r *http.Request, u store.User) error {
	t, err := s.st.Template()
	if err != nil {
		return err
	}
	return writeJSON(w, t)
}

func (s *Server) putTemplate(w http.ResponseWriter, r *http.Request, u store.User) error {
	var t calc.Settings
	if err := readJSON(r, &t); err != nil {
		return err
	}
	t, err := s.st.SetTemplate(t, u)
	if err != nil {
		return bad(err.Error())
	}
	return writeJSON(w, t)
}

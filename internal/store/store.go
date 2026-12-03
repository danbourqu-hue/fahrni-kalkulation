// Package store speichert Benutzer, Projekte, Positionen und das Änderungsprotokoll in SQLite.
package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"fahrni/kalkulation/internal/calc"

	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"
)

var (
	ErrNotFound = errors.New("nicht gefunden")
	ErrConflict = errors.New("wurde inzwischen von jemand anderem geändert")
)

type Store struct{ db *sql.DB }

const schema = `
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, name TEXT NOT NULL,
  pw_hash TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects(
  id INTEGER PRIMARY KEY, kalk_nr TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, ort TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'kalkulation', head TEXT NOT NULL DEFAULT '{}', settings TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by INTEGER);
CREATE TABLE IF NOT EXISTS positions(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sort INTEGER NOT NULL, pos TEXT NOT NULL DEFAULT '', typ TEXT NOT NULL DEFAULT '', typtitle TEXT NOT NULL DEFAULT '',
  grp TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', ort TEXT NOT NULL DEFAULT '', einh TEXT NOT NULL DEFAULT '',
  b REAL, h REAL, stk REAL NOT NULL DEFAULT 0, tb INTEGER NOT NULL DEFAULT 1, pauschal REAL,
  lines TEXT NOT NULL DEFAULT '[]', labor TEXT NOT NULL DEFAULT '[]', ep_ref REAL,
  version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL, updated_by INTEGER);
CREATE INDEX IF NOT EXISTS positions_project ON positions(project_id, sort);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL, user_id INTEGER, project_id INTEGER,
  entity TEXT NOT NULL, entity_id INTEGER, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS audit_project ON audit(project_id, id);
CREATE TABLE IF NOT EXISTS offers(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  nr INTEGER NOT NULL, created_at TEXT NOT NULL, created_by INTEGER, netto REAL NOT NULL, inkl REAL NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS offers_project ON offers(project_id, nr);
CREATE TABLE IF NOT EXISTS meetings(
  id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  bereich TEXT NOT NULL DEFAULT '', offen INTEGER NOT NULL DEFAULT 0,
  nr INTEGER NOT NULL, datum TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, created_by INTEGER, updated_at TEXT NOT NULL, updated_by INTEGER, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS meetings_project ON meetings(project_id, nr);
CREATE INDEX IF NOT EXISTS meetings_bereich ON meetings(bereich, nr);
CREATE TABLE IF NOT EXISTS import_checks(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, created_by INTEGER, datei TEXT NOT NULL DEFAULT '', data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS import_checks_project ON import_checks(project_id, id);
CREATE TABLE IF NOT EXISTS ta_struct(
  project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL, updated_by INTEGER, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stuecklisten(
  id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, ta_key TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL, updated_by INTEGER, data TEXT NOT NULL, UNIQUE(project_id, ta_key));
CREATE TABLE IF NOT EXISTS config(
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by INTEGER);
`

func Open(dir string) (*Store, error) {
	dsn := "file:" + filepath.ToSlash(filepath.Join(dir, "kalkulation.db")) +
		"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // SQLite: Schreibzugriffe nacheinander, sicher bei mehreren Benutzern
	if _, err := db.Exec(schema); err != nil {
		return nil, fmt.Errorf("Datenbank vorbereiten: %w", err)
	}
	st := &Store{db: db}
	if err := st.migrate(); err != nil {
		return nil, fmt.Errorf("Datenbank aktualisieren: %w", err)
	}
	return st, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) hasColumn(table, col string) bool {
	rows, err := s.db.Query("SELECT name FROM pragma_table_info(?)", table)
	if err != nil {
		return false
	}
	defer rows.Close()
	for rows.Next() {
		var n string
		rows.Scan(&n)
		if n == col {
			return true
		}
	}
	return false
}

// migrate passt ältere Datenbanken an (0.1 → 0.2: Handeingaben; 0.3: Projektberechtigungen).
func (s *Store) migrate() error {
	if err := s.migrateAccess(); err != nil {
		return err
	}
	if !s.hasColumn("positions", "ovr") {
		if _, err := s.db.Exec("ALTER TABLE positions ADD COLUMN ovr TEXT NOT NULL DEFAULT '{}'"); err != nil {
			return err
		}
		// fixer Nettopreis aus 0.1 → Handeingabe EP
		rows, err := s.db.Query("SELECT id, pauschal FROM positions WHERE pauschal IS NOT NULL")
		if err != nil {
			return err
		}
		type pv struct {
			id int64
			v  float64
		}
		var list []pv
		for rows.Next() {
			var x pv
			rows.Scan(&x.id, &x.v)
			list = append(list, x)
		}
		rows.Close()
		for _, x := range list {
			o, _ := json.Marshal(map[string]*calc.Override{calc.OvrEP: {V: x.v, Note: "fixer Nettopreis (Version 0.1)"}})
			s.db.Exec("UPDATE positions SET ovr=?, pauschal=NULL WHERE id=?", string(o), x.id)
		}
	}
	return nil
}

// migrateAccess ergänzt Standort, Abteilung und Sichtbarkeit bei Benutzern sowie PL, Stv. PL,
// Standort und Abteilung bei Projekten. Bestehende Projekte bekommen den Ersteller als PL.
func (s *Store) migrateAccess() error {
	add := []struct{ t, c, def string }{
		{"users", "standort", "TEXT NOT NULL DEFAULT ''"},
		{"users", "abteilung", "TEXT NOT NULL DEFAULT ''"},
		{"users", "sicht", "TEXT NOT NULL DEFAULT 'eigene'"},
		{"projects", "pl_id", "INTEGER NOT NULL DEFAULT 0"},
		{"projects", "stv_id", "INTEGER NOT NULL DEFAULT 0"},
		{"projects", "standort", "TEXT NOT NULL DEFAULT ''"},
		{"projects", "abteilung", "TEXT NOT NULL DEFAULT ''"},
		{"projects", "created_by", "INTEGER NOT NULL DEFAULT 0"},
		{"positions", "edv", "INTEGER NOT NULL DEFAULT 0"},
	}
	fresh := !s.hasColumn("projects", "created_by")
	for _, a := range add {
		if s.hasColumn(a.t, a.c) {
			continue
		}
		if _, err := s.db.Exec("ALTER TABLE " + a.t + " ADD COLUMN " + a.c + " " + a.def); err != nil {
			return err
		}
	}
	if fresh {
		// Ersteller aus dem Protokoll; bis zur Zuteilung ist der Ersteller auch PL.
		s.db.Exec(`UPDATE projects SET created_by=COALESCE((SELECT a.user_id FROM audit a WHERE a.entity='projekt' AND a.entity_id=projects.id AND a.action='angelegt' ORDER BY a.id LIMIT 1),0)`)
		s.db.Exec(`UPDATE projects SET pl_id=created_by WHERE pl_id=0`)
	}
	return nil
}

func now() string { return time.Now().UTC().Format(time.RFC3339) }

// Backup schreibt eine konsistente Kopie der Datenbank.
func (s *Store) Backup(path string) error {
	_, err := s.db.Exec("VACUUM INTO ?", path)
	return err
}

/* ---------- Benutzer ---------- */

type User struct {
	ID         int64  `json:"id"`
	Username   string `json:"username"`
	Name       string `json:"name"`
	Role       string `json:"role"` // admin, gl, kalkulation, verkauf
	Active     bool   `json:"active"`
	MustChange bool   `json:"must_change"`
	Standort   string `json:"standort"`
	Abteilung  string `json:"abteilung"`
	Sicht      string `json:"sicht"` // eigene, abteilung, standort, alle
}

var Roles = map[string]string{"admin": "Administrator", "gl": "Geschäftsleitung", "kalkulation": "Kalkulation", "verkauf": "Verkauf (nur lesen)", "produktion": "Produktion (freigegebene Stücklisten)", "konstruktion": "Konstruktion (Stücklisten, TA-Struktur lesen)"}

// Sichten legt fest, welche Projekte ein Benutzer ausser seinen eigenen sieht.
var Sichten = map[string]string{
	"eigene":    "nur eigene Projekte (PL, Stv. PL, Ersteller)",
	"abteilung": "eigene und alle seiner Abteilung",
	"standort":  "eigene und alle seines Standorts",
	"alle":      "alle Projekte",
}

func (u User) CanEdit() bool { return u.Role == "admin" || u.Role == "gl" || u.Role == "kalkulation" }

// SeesAll: Administrator und Geschäftsleitung sehen immer alle Projekte.
func (u User) SeesAll() bool {
	return u.Role == "admin" || u.Role == "gl" || u.Role == "produktion" || u.Sicht == "alle"
}

// CanSee entscheidet, ob ein Benutzer ein Projekt sehen darf.
func (u User) CanSee(p Project) bool {
	switch {
	case u.SeesAll():
		return true
	case u.ID != 0 && (p.PL == u.ID || p.Stv == u.ID || p.CreatedBy == u.ID):
		return true
	case u.Sicht == "abteilung" && u.Abteilung != "" && strings.EqualFold(p.Abteilung, u.Abteilung):
		return true
	case u.Sicht == "standort" && u.Standort != "" && strings.EqualFold(p.Standort, u.Standort):
		return true
	}
	return false
}

func RandomToken(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func (s *Store) CountUsers() (n int, err error) {
	err = s.db.QueryRow("SELECT COUNT(*) FROM users").Scan(&n)
	return
}

func (s *Store) CreateUser(username, name, password, role string, mustChange bool) (User, error) {
	if _, ok := Roles[role]; !ok {
		return User{}, fmt.Errorf("unbekannte Rolle %q", role)
	}
	if err := checkPassword(password); err != nil {
		return User{}, err
	}
	h, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return User{}, err
	}
	res, err := s.db.Exec("INSERT INTO users(username,name,pw_hash,role,must_change,created_at) VALUES(?,?,?,?,?,?)",
		strings.TrimSpace(username), name, string(h), role, mustChange, now())
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return User{}, fmt.Errorf("Benutzername %q gibt es schon", username)
		}
		return User{}, err
	}
	id, _ := res.LastInsertId()
	return s.User(id)
}

func checkPassword(p string) error {
	if len(p) < 10 {
		return errors.New("Passwort muss mindestens 10 Zeichen haben")
	}
	return nil
}

func scanUser(r interface{ Scan(...any) error }) (User, error) {
	var u User
	err := r.Scan(&u.ID, &u.Username, &u.Name, &u.Role, &u.Active, &u.MustChange, &u.Standort, &u.Abteilung, &u.Sicht)
	if errors.Is(err, sql.ErrNoRows) {
		return u, ErrNotFound
	}
	return u, err
}

const userCols = "id,username,name,role,active,must_change,standort,abteilung,sicht"

func (s *Store) User(id int64) (User, error) {
	return scanUser(s.db.QueryRow("SELECT "+userCols+" FROM users WHERE id=?", id))
}

func (s *Store) userName(id int64) string {
	if id == 0 {
		return "–"
	}
	var n string
	if s.db.QueryRow("SELECT name FROM users WHERE id=?", id).Scan(&n) != nil {
		return fmt.Sprintf("#%d", id)
	}
	return n
}

func (s *Store) Users() ([]User, error) {
	rows, err := s.db.Query("SELECT " + userCols + " FROM users ORDER BY name")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s *Store) UpdateUser(id int64, name, role string, active bool, standort, abteilung, sicht string) error {
	if _, ok := Roles[role]; !ok {
		return fmt.Errorf("unbekannte Rolle %q", role)
	}
	if _, ok := Sichten[sicht]; !ok {
		return fmt.Errorf("unbekannte Sicht %q", sicht)
	}
	_, err := s.db.Exec("UPDATE users SET name=?,role=?,active=?,standort=?,abteilung=?,sicht=? WHERE id=?",
		name, role, active, strings.TrimSpace(standort), strings.TrimSpace(abteilung), sicht, id)
	if !active {
		s.db.Exec("DELETE FROM sessions WHERE user_id=?", id)
	}
	return err
}

func (s *Store) SetPassword(id int64, password string, mustChange bool) error {
	if err := checkPassword(password); err != nil {
		return err
	}
	h, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	_, err = s.db.Exec("UPDATE users SET pw_hash=?,must_change=? WHERE id=?", string(h), mustChange, id)
	return err
}

// Login prüft Benutzername und Passwort und legt eine Sitzung an.
func (s *Store) Login(username, password string, ttl time.Duration) (string, User, error) {
	var id int64
	var hash string
	var active bool
	err := s.db.QueryRow("SELECT id,pw_hash,active FROM users WHERE username=?", strings.TrimSpace(username)).Scan(&id, &hash, &active)
	if err != nil {
		bcrypt.CompareHashAndPassword([]byte("$2a$10$0000000000000000000000000000000000000000000000000000"), []byte(password))
		return "", User{}, ErrNotFound
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(password)) != nil || !active {
		return "", User{}, ErrNotFound
	}
	tok := RandomToken(32)
	if _, err := s.db.Exec("INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)", tok, id,
		time.Now().Add(ttl).UTC().Format(time.RFC3339)); err != nil {
		return "", User{}, err
	}
	s.db.Exec("DELETE FROM sessions WHERE expires_at < ?", now())
	u, err := s.User(id)
	return tok, u, err
}

func (s *Store) Session(token string) (User, error) {
	var id int64
	err := s.db.QueryRow("SELECT s.user_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at > ? AND u.active=1",
		token, now()).Scan(&id)
	if err != nil {
		return User{}, ErrNotFound
	}
	return s.User(id)
}

func (s *Store) Logout(token string) { s.db.Exec("DELETE FROM sessions WHERE token=?", token) }

/* ---------- Projekte ---------- */

type Project struct {
	ID        int64           `json:"id"`
	KalkNr    string          `json:"kalk_nr"`
	Name      string          `json:"name"`
	Ort       string          `json:"ort"`
	Status    string          `json:"status"`
	Head      json.RawMessage `json:"head"`
	Settings  calc.Settings   `json:"settings"`
	Version   int64           `json:"version"`
	Archived  bool            `json:"archived"`
	UpdatedAt string          `json:"updated_at"`
	UpdatedBy string          `json:"updated_by"`
	PL        int64           `json:"pl"`  // Projektleiter (Benutzer-ID)
	Stv       int64           `json:"stv"` // Stellvertretung PL
	Standort  string          `json:"standort"`
	Abteilung string          `json:"abteilung"`
	CreatedBy int64           `json:"created_by"`
}

var Statuses = []string{"grobofferte", "kalkulation", "offeriert", "auftrag", "abgerechnet", "verloren"}

const projCols = `p.id,p.kalk_nr,p.name,p.ort,p.status,p.head,p.settings,p.version,p.archived,p.updated_at,COALESCE(u.name,''),p.pl_id,p.stv_id,p.standort,p.abteilung,p.created_by`

func scanProject(r interface{ Scan(...any) error }) (Project, error) {
	var p Project
	var head, set string
	err := r.Scan(&p.ID, &p.KalkNr, &p.Name, &p.Ort, &p.Status, &head, &set, &p.Version, &p.Archived, &p.UpdatedAt, &p.UpdatedBy, &p.PL, &p.Stv, &p.Standort, &p.Abteilung, &p.CreatedBy)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	if err != nil {
		return p, err
	}
	p.Head = json.RawMessage(head)
	p.Settings = calc.DefaultSettings()
	json.Unmarshal([]byte(set), &p.Settings)
	return p, nil
}

func (s *Store) Projects(includeArchived bool) ([]Project, error) {
	q := "SELECT " + projCols + " FROM projects p LEFT JOIN users u ON u.id=p.updated_by"
	if !includeArchived {
		q += " WHERE p.archived=0"
	}
	rows, err := s.db.Query(q + " ORDER BY p.updated_at DESC")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Project
	for rows.Next() {
		p, err := scanProject(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) Project(id int64) (Project, error) {
	return scanProject(s.db.QueryRow("SELECT "+projCols+" FROM projects p LEFT JOIN users u ON u.id=p.updated_by WHERE p.id=?", id))
}

func validStatus(st string) bool {
	for _, x := range Statuses {
		if x == st {
			return true
		}
	}
	return false
}

func (s *Store) CreateProject(p Project, by User) (Project, error) {
	if strings.TrimSpace(p.Name) == "" {
		return p, errors.New("Projektname fehlt")
	}
	if !validStatus(p.Status) {
		p.Status = "kalkulation"
	}
	if len(p.Head) == 0 {
		p.Head = json.RawMessage("{}")
	}
	if p.Settings.Rates == nil {
		p.Settings, _ = s.Template() // Projektvorlage, sonst Standardwerte
	}
	if p.PL == 0 {
		p.PL = by.ID
	}
	if p.Standort == "" && p.Abteilung == "" {
		p.Standort, p.Abteilung = by.Standort, by.Abteilung
	}
	set, _ := json.Marshal(p.Settings)
	t := now()
	res, err := s.db.Exec("INSERT INTO projects(kalk_nr,name,ort,status,head,settings,created_at,updated_at,updated_by,pl_id,stv_id,standort,abteilung,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
		p.KalkNr, p.Name, p.Ort, p.Status, string(p.Head), string(set), t, t, by.ID, p.PL, p.Stv, strings.TrimSpace(p.Standort), strings.TrimSpace(p.Abteilung), by.ID)
	if err != nil {
		return p, err
	}
	id, _ := res.LastInsertId()
	s.Audit(by.ID, id, "projekt", id, "angelegt", p.Name)
	return s.Project(id)
}

// UpdateProject speichert Kopfdaten und Ansätze. version muss der gelesenen Version entsprechen.
func (s *Store) UpdateProject(p Project, by User) (Project, error) {
	if !validStatus(p.Status) {
		return p, fmt.Errorf("unbekannter Status %q", p.Status)
	}
	if len(p.Head) == 0 {
		p.Head = json.RawMessage("{}")
	}
	access := ""
	if old, err := s.Project(p.ID); err == nil {
		stampSettings(old.Settings, &p.Settings, by)
		if old.PL != p.PL || old.Stv != p.Stv || old.Standort != strings.TrimSpace(p.Standort) || old.Abteilung != strings.TrimSpace(p.Abteilung) {
			access = fmt.Sprintf("PL %s, Stv. %s, Standort %q, Abteilung %q", s.userName(p.PL), s.userName(p.Stv), strings.TrimSpace(p.Standort), strings.TrimSpace(p.Abteilung))
		}
	}
	set, _ := json.Marshal(p.Settings)
	res, err := s.db.Exec(`UPDATE projects SET kalk_nr=?,name=?,ort=?,status=?,head=?,settings=?,archived=?,pl_id=?,stv_id=?,standort=?,abteilung=?,version=version+1,updated_at=?,updated_by=?
		WHERE id=? AND version=?`, p.KalkNr, p.Name, p.Ort, p.Status, string(p.Head), string(set), p.Archived,
		p.PL, p.Stv, strings.TrimSpace(p.Standort), strings.TrimSpace(p.Abteilung), now(), by.ID, p.ID, p.Version)
	if err != nil {
		return p, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		if _, err := s.Project(p.ID); err != nil {
			return p, err
		}
		return p, ErrConflict
	}
	s.Audit(by.ID, p.ID, "projekt", p.ID, "geändert", "Kopfdaten/Ansätze")
	if access != "" {
		s.Audit(by.ID, p.ID, "projekt", p.ID, "Berechtigung geändert", access)
	}
	return s.Project(p.ID)
}

func (s *Store) DeleteProject(id int64, by User) error {
	p, err := s.Project(id)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec("DELETE FROM projects WHERE id=?", id); err != nil {
		return err
	}
	s.Audit(by.ID, 0, "projekt", id, "gelöscht", p.Name)
	return nil
}

func (s *Store) touch(projectID int64, by User) {
	s.db.Exec("UPDATE projects SET updated_at=?,updated_by=? WHERE id=?", now(), by.ID, projectID)
}

/* ---------- Positionen ---------- */

type Position struct {
	ID        int64                     `json:"id"`
	ProjectID int64                     `json:"project_id"`
	Sort      int                       `json:"sort"`
	Pos       string                    `json:"pos"`
	Typ       string                    `json:"typ"`
	TypTitle  string                    `json:"typtitle"`
	Grp       string                    `json:"grp"`
	Text      string                    `json:"text"`
	Ort       string                    `json:"ort"`
	Einh      string                    `json:"einh"`
	B         *float64                  `json:"b"`
	H         *float64                  `json:"h"`
	Stk       float64                   `json:"stk"`
	TB        int                       `json:"tb"`
	Ovr       map[string]*calc.Override `json:"ovr"`
	Lines     []calc.Line               `json:"lines"`
	Labor     []calc.Labor              `json:"labor"`
	EPRef     *float64                  `json:"ep_ref"`        // Referenzpreis, z. B. aus Excel übernommen
	EDV       int                       `json:"edv,omitempty"` // EDV-Nr. aus der Excel-Kalkulation (Devi Spalte A)
	Version   int64                     `json:"version"`
	UpdatedAt string                    `json:"updated_at"`
	UpdatedBy string                    `json:"updated_by"`
}

func (p Position) Calc() calc.Position {
	return calc.Position{Stk: p.Stk, B: p.B, H: p.H, TB: p.TB, Ovr: p.Ovr, Lines: p.Lines, Labor: p.Labor}
}

const posCols = `p.id,p.project_id,p.sort,p.pos,p.typ,p.typtitle,p.grp,p.text,p.ort,p.einh,p.b,p.h,p.stk,p.tb,p.ovr,p.lines,p.labor,p.ep_ref,p.edv,p.version,p.updated_at,COALESCE(u.name,'')`

func scanPos(r interface{ Scan(...any) error }) (Position, error) {
	var p Position
	var lines, labor, ovr string
	err := r.Scan(&p.ID, &p.ProjectID, &p.Sort, &p.Pos, &p.Typ, &p.TypTitle, &p.Grp, &p.Text, &p.Ort, &p.Einh, &p.B, &p.H, &p.Stk, &p.TB,
		&ovr, &lines, &labor, &p.EPRef, &p.EDV, &p.Version, &p.UpdatedAt, &p.UpdatedBy)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	if err != nil {
		return p, err
	}
	json.Unmarshal([]byte(ovr), &p.Ovr)
	json.Unmarshal([]byte(lines), &p.Lines)
	json.Unmarshal([]byte(labor), &p.Labor)
	if p.Lines == nil {
		p.Lines = []calc.Line{}
	}
	if p.Labor == nil {
		p.Labor = []calc.Labor{}
	}
	return p, nil
}

func (s *Store) Positions(projectID int64) ([]Position, error) {
	rows, err := s.db.Query("SELECT "+posCols+" FROM positions p LEFT JOIN users u ON u.id=p.updated_by WHERE p.project_id=? ORDER BY p.sort, p.id", projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Position{}
	for rows.Next() {
		p, err := scanPos(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) Position(id int64) (Position, error) {
	return scanPos(s.db.QueryRow("SELECT "+posCols+" FROM positions p LEFT JOIN users u ON u.id=p.updated_by WHERE p.id=?", id))
}

func normTB(p *Position) {
	if p.TB < 1 || p.TB > 3 {
		p.TB = 1
	}
	if p.Lines == nil {
		p.Lines = []calc.Line{}
	}
	if p.Labor == nil {
		p.Labor = []calc.Labor{}
	}
	if p.Ovr == nil {
		p.Ovr = map[string]*calc.Override{}
	}
	for k, o := range p.Ovr {
		if o == nil || (k != calc.OvrEP && k != calc.OvrTransport && k != calc.OvrTB && k != calc.OvrDB) {
			delete(p.Ovr, k)
		}
	}
}

// stamp setzt Wer/Wann bei neuen oder geänderten Handeingaben und liefert eine Beschreibung der Änderungen.
func stamp(old, nw *Position, by User) []string {
	t := now()
	var ch []string
	mark := func(label string, o, n *calc.Override) {
		switch {
		case n == nil && o != nil:
			ch = append(ch, label+": wieder berechnet")
		case n != nil && (o == nil || o.V != n.V || o.Note != n.Note):
			n.By, n.At = by.Name, t
			ch = append(ch, fmt.Sprintf("%s: manuell %s", label, strconv.FormatFloat(n.V, 'f', -1, 64)))
		case n != nil:
			n.By, n.At = o.By, o.At
		}
	}
	for _, k := range []string{calc.OvrEP, calc.OvrTransport, calc.OvrTB, calc.OvrDB} {
		var o *calc.Override
		if old != nil {
			o = old.Ovr[k]
		}
		mark(ovrLabel[k], o, nw.Ovr[k])
	}
	for i := range nw.Lines {
		var o *calc.Override
		if old != nil && i < len(old.Lines) && old.Lines[i].Text == nw.Lines[i].Text {
			o = old.Lines[i].Ovr
		}
		mark("Total «"+nw.Lines[i].Text+"»", o, nw.Lines[i].Ovr)
	}
	for i := range nw.Labor {
		var o *calc.Override
		if old != nil && i < len(old.Labor) && old.Labor[i].Text == nw.Labor[i].Text {
			o = old.Labor[i].Ovr
		}
		mark("Stunden «"+nw.Labor[i].Text+"»", o, nw.Labor[i].Ovr)
	}
	return ch
}

var ovrLabel = map[string]string{calc.OvrEP: "EP", calc.OvrTransport: "Transport/Kran", calc.OvrTB: "TB/AVOR", calc.OvrDB: "Deckungsbeitrag"}

// AddPositions fügt Positionen ans Ende an (z. B. LV-Import).
func (s *Store) AddPositions(projectID int64, ps []Position, by User, note string) (int, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var maxSort int
	tx.QueryRow("SELECT COALESCE(MAX(sort),0) FROM positions WHERE project_id=?", projectID).Scan(&maxSort)
	t := now()
	for i, p := range ps {
		normTB(&p)
		stamp(nil, &p, by)
		l, _ := json.Marshal(p.Lines)
		lb, _ := json.Marshal(p.Labor)
		ov, _ := json.Marshal(p.Ovr)
		if _, err := tx.Exec(`INSERT INTO positions(project_id,sort,pos,typ,typtitle,grp,text,ort,einh,b,h,stk,tb,ovr,lines,labor,ep_ref,edv,updated_at,updated_by)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, projectID, maxSort+(i+1)*10, p.Pos, p.Typ, p.TypTitle, p.Grp, p.Text, p.Ort, p.Einh,
			p.B, p.H, p.Stk, p.TB, string(ov), string(l), string(lb), p.EPRef, p.EDV, t, by.ID); err != nil {
			return 0, err
		}
	}
	if _, err := tx.Exec("INSERT INTO audit(ts,user_id,project_id,entity,entity_id,action,detail) VALUES(?,?,?,?,?,?,?)",
		t, by.ID, projectID, "position", 0, "importiert", fmt.Sprintf("%d Positionen · %s", len(ps), note)); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	s.touch(projectID, by)
	return len(ps), nil
}

// UpdatePosition speichert eine Position, wenn sie seit dem Lesen niemand geändert hat.
func (s *Store) UpdatePosition(p Position, by User) (Position, error) {
	normTB(&p)
	old, err := s.Position(p.ID)
	if err != nil {
		return p, err
	}
	changes := stamp(&old, &p, by)
	l, _ := json.Marshal(p.Lines)
	lb, _ := json.Marshal(p.Labor)
	ov, _ := json.Marshal(p.Ovr)
	res, err := s.db.Exec(`UPDATE positions SET pos=?,typ=?,typtitle=?,grp=?,text=?,ort=?,einh=?,b=?,h=?,stk=?,tb=?,ovr=?,lines=?,labor=?,ep_ref=?,edv=?,
		version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=?`,
		p.Pos, p.Typ, p.TypTitle, p.Grp, p.Text, p.Ort, p.Einh, p.B, p.H, p.Stk, p.TB, string(ov), string(l), string(lb), p.EPRef, p.EDV, now(), by.ID, p.ID, p.Version)
	if err != nil {
		return p, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return p, ErrConflict
	}
	out, err := s.Position(p.ID)
	if err == nil {
		s.Audit(by.ID, out.ProjectID, "position", out.ID, "geändert", "Pos. "+out.Pos+" "+out.Typ)
		for _, c := range changes {
			s.Audit(by.ID, out.ProjectID, "position", out.ID, "Handeingabe", "Pos. "+out.Pos+" · "+c)
		}
		s.touch(out.ProjectID, by)
	}
	return out, err
}

// CopyCalc überträgt Material, Arbeit und TB-Stufe einer Position auf andere Positionen desselben Projekts.
func (s *Store) CopyCalc(fromID int64, toIDs []int64, by User) (int, error) {
	src, err := s.Position(fromID)
	if err != nil {
		return 0, err
	}
	l, _ := json.Marshal(src.Lines)
	lb, _ := json.Marshal(src.Labor)
	ov, _ := json.Marshal(src.Ovr)
	n := 0
	for _, id := range toIDs {
		res, err := s.db.Exec("UPDATE positions SET lines=?,labor=?,tb=?,ovr=?,version=version+1,updated_at=?,updated_by=? WHERE id=? AND project_id=?",
			string(l), string(lb), src.TB, string(ov), now(), by.ID, id, src.ProjectID)
		if err != nil {
			return n, err
		}
		k, _ := res.RowsAffected()
		n += int(k)
	}
	s.Audit(by.ID, src.ProjectID, "position", src.ID, "übertragen", fmt.Sprintf("Kalkulation von Pos. %s auf %d Positionen", src.Pos, n))
	s.touch(src.ProjectID, by)
	return n, nil
}

func (s *Store) DeletePosition(id int64, by User) error {
	p, err := s.Position(id)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec("DELETE FROM positions WHERE id=?", id); err != nil {
		return err
	}
	s.Audit(by.ID, p.ProjectID, "position", id, "gelöscht", "Pos. "+p.Pos+" "+p.Text)
	s.touch(p.ProjectID, by)
	return nil
}

/* ---------- Protokoll ---------- */

type AuditEntry struct {
	ID       int64  `json:"id"`
	TS       string `json:"ts"`
	User     string `json:"user"`
	Entity   string `json:"entity"`
	EntityID int64  `json:"entity_id"`
	Action   string `json:"action"`
	Detail   string `json:"detail"`
}

func (s *Store) Audit(userID, projectID int64, entity string, entityID int64, action, detail string) {
	s.db.Exec("INSERT INTO audit(ts,user_id,project_id,entity,entity_id,action,detail) VALUES(?,?,?,?,?,?,?)",
		now(), userID, projectID, entity, entityID, action, detail)
}

func (s *Store) AuditLog(projectID int64, limit int) ([]AuditEntry, error) {
	q := "SELECT a.id,a.ts,COALESCE(u.name,''),a.entity,COALESCE(a.entity_id,0),a.action,a.detail FROM audit a LEFT JOIN users u ON u.id=a.user_id"
	args := []any{}
	if projectID > 0 {
		q += " WHERE a.project_id=?"
		args = append(args, projectID)
	}
	q += " ORDER BY a.id DESC LIMIT ?"
	args = append(args, limit)
	rows, err := s.db.Query(q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AuditEntry{}
	for rows.Next() {
		var a AuditEntry
		if err := rows.Scan(&a.ID, &a.TS, &a.User, &a.Entity, &a.EntityID, &a.Action, &a.Detail); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// stampSettings setzt Wer/Wann bei neuen oder geänderten Budget-Zuschlägen.
func stampSettings(old calc.Settings, nw *calc.Settings, by User) {
	t := now()
	for i := range nw.Zuschlaege {
		z := &nw.Zuschlaege[i]
		var o *calc.Zuschlag
		if i < len(old.Zuschlaege) {
			o = &old.Zuschlaege[i]
		}
		if o == nil || o.CHF != z.CHF || o.Text != z.Text || o.Note != z.Note {
			z.By, z.At = by.Name, t
		} else {
			z.By, z.At = o.By, o.At
		}
	}
}

// Template liefert die Projektvorlage (Ansätze, Regie, Konditionen) für neue Projekte.
func (s *Store) Template() (calc.Settings, error) {
	t := calc.DefaultSettings()
	var v string
	err := s.db.QueryRow("SELECT value FROM config WHERE key='vorlage'").Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return t, nil
	}
	if err != nil {
		return t, err
	}
	json.Unmarshal([]byte(v), &t)
	return t, nil
}

// SetTemplate speichert die Projektvorlage. Projektbezogenes (Zuschläge, Pauschalabzug) bleibt draussen.
func (s *Store) SetTemplate(t calc.Settings, by User) (calc.Settings, error) {
	if t.Rates == nil || t.TB == nil {
		return t, errors.New("Vorlage unvollständig")
	}
	t.Zuschlaege, t.Pauschalabzug, t.PauschalNote, t.Detailbudgets = nil, 0, "", nil
	t.AbzugRabatt, t.AbzugRabattNote = 0, ""
	if t.Offerte != nil { // Empfänger, Objekt, Betreff und Anrede gehören zum einzelnen Projekt
		o := *t.Offerte
		o.Empfaenger, o.Objekt, o.Betreff, o.Anrede = "", "", "", calc.DefaultOfferte().Anrede
		t.Offerte = &o
	}
	if t.Regie == nil {
		t.Regie = calc.DefaultRegie()
	}
	v, _ := json.Marshal(t)
	_, err := s.db.Exec(`INSERT INTO config(key,value,updated_at,updated_by) VALUES('vorlage',?,?,?)
		ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by`, string(v), now(), by.ID)
	if err == nil {
		s.Audit(by.ID, 0, "vorlage", 0, "Projektvorlage gespeichert", "")
	}
	return t, err
}

/* ---------- Offerten ---------- */

// Offer ist ein eingefrorener Offertstand. Data enthält Kopf, Texte, Positionen und Summen,
// so wie sie beim Erstellen waren; spätere Änderungen an der Kalkulation ändern ihn nicht.
type Offer struct {
	ID        int64           `json:"id"`
	ProjectID int64           `json:"project_id"`
	Nr        int             `json:"nr"`
	CreatedAt string          `json:"created_at"`
	CreatedBy string          `json:"created_by"`
	Netto     float64         `json:"netto"`
	Inkl      float64         `json:"inkl"`
	Data      json.RawMessage `json:"data,omitempty"`
}

// NextOfferNr ist die nächste Offertnummer im Projekt (1, 2, 3 …).
func (s *Store) NextOfferNr(projectID int64) int {
	var n int
	s.db.QueryRow("SELECT COALESCE(MAX(nr),0)+1 FROM offers WHERE project_id=?", projectID).Scan(&n)
	return n
}

// CreateOffer speichert einen Offertstand und setzt ein Projekt in Grobofferte/Kalkulation auf «Offeriert».
func (s *Store) CreateOffer(projectID int64, nr int, data []byte, netto, inkl float64, by User) (Offer, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return Offer{}, err
	}
	defer tx.Rollback()
	t := now()
	res, err := tx.Exec("INSERT INTO offers(project_id,nr,created_at,created_by,netto,inkl,data) VALUES(?,?,?,?,?,?,?)",
		projectID, nr, t, by.ID, netto, inkl, string(data))
	if err != nil {
		return Offer{}, err
	}
	id, _ := res.LastInsertId()
	if _, err := tx.Exec(`UPDATE projects SET status='offeriert',version=version+1,updated_at=?,updated_by=?
		WHERE id=? AND status IN ('grobofferte','kalkulation')`, t, by.ID, projectID); err != nil {
		return Offer{}, err
	}
	if err := tx.Commit(); err != nil {
		return Offer{}, err
	}
	s.Audit(by.ID, projectID, "offerte", id, "Offerte erstellt", fmt.Sprintf("Nr. %d, Netto inkl. MWST CHF %.2f", nr, inkl))
	return s.Offer(id)
}

func (s *Store) Offers(projectID int64) ([]Offer, error) {
	rows, err := s.db.Query(`SELECT o.id,o.project_id,o.nr,o.created_at,COALESCE(u.name,''),o.netto,o.inkl FROM offers o
		LEFT JOIN users u ON u.id=o.created_by WHERE o.project_id=? ORDER BY o.nr DESC`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Offer{}
	for rows.Next() {
		var o Offer
		if err := rows.Scan(&o.ID, &o.ProjectID, &o.Nr, &o.CreatedAt, &o.CreatedBy, &o.Netto, &o.Inkl); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// AllOffers liefert alle Offertstände ohne Inhalt, für das Dashboard.
func (s *Store) AllOffers() ([]Offer, error) {
	rows, err := s.db.Query(`SELECT o.id,o.project_id,o.nr,o.created_at,COALESCE(u.name,''),o.netto,o.inkl FROM offers o
		LEFT JOIN users u ON u.id=o.created_by ORDER BY o.created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Offer{}
	for rows.Next() {
		var o Offer
		if err := rows.Scan(&o.ID, &o.ProjectID, &o.Nr, &o.CreatedAt, &o.CreatedBy, &o.Netto, &o.Inkl); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

func (s *Store) Offer(id int64) (Offer, error) {
	var o Offer
	var data string
	err := s.db.QueryRow(`SELECT o.id,o.project_id,o.nr,o.created_at,COALESCE(u.name,''),o.netto,o.inkl,o.data FROM offers o
		LEFT JOIN users u ON u.id=o.created_by WHERE o.id=?`, id).Scan(&o.ID, &o.ProjectID, &o.Nr, &o.CreatedAt, &o.CreatedBy, &o.Netto, &o.Inkl, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return o, ErrNotFound
	}
	o.Data = json.RawMessage(data)
	return o, err
}

/* ---------- Sitzungsprotokolle ---------- */

// Meeting ist ein Sitzungsprotokoll (Aufgaben und Pendenzen), zu einem Projekt oder nur zu einem
// Bereich (z. B. GL, Buchhaltung). Den Inhalt baut die Oberfläche; der Server speichert ihn als JSON.
// Die Nummer läuft pro Projekt, ohne Projekt pro Bereich.
type Meeting struct {
	ID        int64           `json:"id"`
	ProjectID int64           `json:"project_id"`
	Projekt   string          `json:"projekt"`
	Bereich   string          `json:"bereich"`
	Offen     bool            `json:"offen"` // ohne Projekt: für alle sichtbar
	Nr        int             `json:"nr"`
	Datum     string          `json:"datum"`
	Version   int64           `json:"version"`
	CreatedAt string          `json:"created_at"`
	CreatedBy int64           `json:"created_by"`
	UpdatedAt string          `json:"updated_at"`
	UpdatedBy string          `json:"updated_by"`
	Data      json.RawMessage `json:"data,omitempty"`
}

const meetCols = `m.id,COALESCE(m.project_id,0),COALESCE(p.kalk_nr||' '||p.name,''),m.bereich,m.offen,m.nr,m.datum,m.version,m.created_at,COALESCE(m.created_by,0),m.updated_at,COALESCE(u.name,'')`
const meetFrom = ` FROM meetings m LEFT JOIN users u ON u.id=m.updated_by LEFT JOIN projects p ON p.id=m.project_id`

func scanMeeting(sc interface{ Scan(...any) error }, m *Meeting, extra ...any) error {
	return sc.Scan(append([]any{&m.ID, &m.ProjectID, &m.Projekt, &m.Bereich, &m.Offen, &m.Nr, &m.Datum, &m.Version, &m.CreatedAt, &m.CreatedBy, &m.UpdatedAt, &m.UpdatedBy}, extra...)...)
}

func (s *Store) queryMeetings(where string, args ...any) ([]Meeting, error) {
	rows, err := s.db.Query(`SELECT `+meetCols+meetFrom+` `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Meeting{}
	for rows.Next() {
		var m Meeting
		if err := scanMeeting(rows, &m); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Store) Meetings(projectID int64) ([]Meeting, error) {
	return s.queryMeetings("WHERE m.project_id=? ORDER BY m.nr DESC", projectID)
}

// AllMeetings liefert alle Protokolle ohne Inhalt (Übersicht «Sitzungen»).
func (s *Store) AllMeetings() ([]Meeting, error) {
	return s.queryMeetings("ORDER BY m.datum DESC, m.id DESC")
}

func (s *Store) Meeting(id int64) (Meeting, error) {
	var m Meeting
	var data string
	err := scanMeeting(s.db.QueryRow(`SELECT `+meetCols+`,m.data`+meetFrom+` WHERE m.id=?`, id), &m, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return m, ErrNotFound
	}
	m.Data = json.RawMessage(data)
	return m, err
}

// CanSeeMeeting: Protokolle ohne Projekt sehen GL und Administrator, wer es angelegt hat,
// Benutzer der Abteilung mit dem Namen des Bereichs und alle, wenn es offen ist.
// Protokolle zu einem Projekt prüft der Server über das Projekt.
func (u User) CanSeeMeeting(m Meeting) bool {
	return u.Role == "admin" || u.Role == "gl" || m.Offen || (m.CreatedBy != 0 && m.CreatedBy == u.ID) ||
		(u.Abteilung != "" && strings.EqualFold(u.Abteilung, m.Bereich))
}

// CreateMeeting legt das nächste Protokoll an.
func (s *Store) CreateMeeting(projectID int64, bereich string, offen bool, datum string, data []byte, by User) (Meeting, error) {
	t := now()
	var nr int
	var pid any
	if projectID > 0 {
		pid = projectID
		s.db.QueryRow("SELECT COALESCE(MAX(nr),0)+1 FROM meetings WHERE project_id=?", projectID).Scan(&nr)
	} else {
		s.db.QueryRow("SELECT COALESCE(MAX(nr),0)+1 FROM meetings WHERE project_id IS NULL AND bereich=?", bereich).Scan(&nr)
	}
	res, err := s.db.Exec(`INSERT INTO meetings(project_id,bereich,offen,nr,datum,created_at,created_by,updated_at,updated_by,data) VALUES(?,?,?,?,?,?,?,?,?,?)`,
		pid, bereich, offen, nr, datum, t, by.ID, t, by.ID, string(data))
	if err != nil {
		return Meeting{}, err
	}
	id, _ := res.LastInsertId()
	s.Audit(by.ID, projectID, "sitzung", id, "Protokoll angelegt", fmt.Sprintf("%s Nr. %d", bereich, nr))
	return s.Meeting(id)
}

// UpdateMeeting speichert, wenn niemand anders inzwischen gespeichert hat (sonst ErrConflict).
func (s *Store) UpdateMeeting(id, version int64, bereich string, offen bool, datum string, data []byte, by User) (Meeting, error) {
	res, err := s.db.Exec(`UPDATE meetings SET bereich=?,offen=?,datum=?,data=?,version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=?`,
		bereich, offen, datum, string(data), now(), by.ID, id, version)
	if err != nil {
		return Meeting{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Meeting{}, ErrConflict
	}
	return s.Meeting(id)
}

func (s *Store) DeleteMeeting(m Meeting, by User) error {
	if _, err := s.db.Exec("DELETE FROM meetings WHERE id=?", m.ID); err != nil {
		return err
	}
	s.Audit(by.ID, m.ProjectID, "sitzung", m.ID, "Protokoll gelöscht", fmt.Sprintf("%s Nr. %d", m.Bereich, m.Nr))
	return nil
}

// ImportCheck ist der Prüfbericht eines Excel-Imports: die Zahlen, die im Excel standen, und Auffälligkeiten.
type ImportCheck struct {
	ID        int64           `json:"id"`
	ProjectID int64           `json:"project_id"`
	CreatedAt string          `json:"created_at"`
	CreatedBy string          `json:"created_by"`
	Datei     string          `json:"datei"`
	Data      json.RawMessage `json:"data,omitempty"`
}

func (s *Store) SaveImportCheck(projectID int64, datei string, data []byte, by User) error {
	_, err := s.db.Exec("INSERT INTO import_checks(project_id,created_at,created_by,datei,data) VALUES(?,?,?,?,?)", projectID, now(), by.ID, datei, string(data))
	return err
}

// ImportChecks liefert die Prüfberichte eines Projekts, den neusten zuerst; nur der neuste mit Inhalt.
func (s *Store) ImportChecks(projectID int64) ([]ImportCheck, error) {
	rows, err := s.db.Query(`SELECT c.id,c.project_id,c.created_at,COALESCE(u.name,''),c.datei,c.data FROM import_checks c
		LEFT JOIN users u ON u.id=c.created_by WHERE c.project_id=? ORDER BY c.id DESC`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ImportCheck{}
	for rows.Next() {
		var c ImportCheck
		var d string
		if err := rows.Scan(&c.ID, &c.ProjectID, &c.CreatedAt, &c.CreatedBy, &c.Datei, &d); err != nil {
			return nil, err
		}
		if len(out) == 0 {
			c.Data = json.RawMessage(d)
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ConfigJSON liest einen Konfigurationswert (leer, wenn noch nichts gespeichert ist).
func (s *Store) ConfigJSON(key string) (json.RawMessage, error) {
	var v string
	err := s.db.QueryRow("SELECT value FROM config WHERE key=?", key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return json.RawMessage(v), err
}

func (s *Store) SetConfigJSON(key string, v []byte, by User) error {
	_, err := s.db.Exec(`INSERT INTO config(key,value,updated_at,updated_by) VALUES(?,?,?,?)
		ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by`, key, string(v), now(), by.ID)
	if err == nil {
		s.Audit(by.ID, 0, "config", 0, "geändert", key)
	}
	return err
}

// TAStruct ist die TA-Struktur eines Projekts (Baugruppen, Teilabschnitte, Termine) als JSON.
type TAStruct struct {
	ProjectID int64           `json:"project_id"`
	Version   int64           `json:"version"`
	UpdatedAt string          `json:"updated_at"`
	UpdatedBy string          `json:"updated_by"`
	Data      json.RawMessage `json:"data"`
}

// TAStruct liefert die TA-Struktur; Version 0 und leere Daten, wenn noch keine angelegt ist.
func (s *Store) TAStruct(projectID int64) (TAStruct, error) {
	t := TAStruct{ProjectID: projectID}
	var d string
	err := s.db.QueryRow(`SELECT t.version,t.updated_at,COALESCE(u.name,''),t.data FROM ta_struct t LEFT JOIN users u ON u.id=t.updated_by WHERE t.project_id=?`, projectID).
		Scan(&t.Version, &t.UpdatedAt, &t.UpdatedBy, &d)
	if errors.Is(err, sql.ErrNoRows) {
		t.Data = json.RawMessage("null")
		return t, nil
	}
	if err != nil {
		return t, err
	}
	t.Data = json.RawMessage(d)
	return t, nil
}

// SaveTAStruct speichert, wenn version der gespeicherten entspricht (sonst ErrConflict).
func (s *Store) SaveTAStruct(projectID, version int64, data []byte, by User) (TAStruct, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return TAStruct{}, err
	}
	defer tx.Rollback()
	var cur int64
	err = tx.QueryRow("SELECT version FROM ta_struct WHERE project_id=?", projectID).Scan(&cur)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return TAStruct{}, err
	}
	if cur != version {
		return TAStruct{}, ErrConflict
	}
	if cur == 0 {
		_, err = tx.Exec("INSERT INTO ta_struct(project_id,version,updated_at,updated_by,data) VALUES(?,1,?,?,?)", projectID, now(), by.ID, string(data))
	} else {
		_, err = tx.Exec("UPDATE ta_struct SET version=version+1,updated_at=?,updated_by=?,data=? WHERE project_id=?", now(), by.ID, string(data), projectID)
	}
	if err != nil {
		return TAStruct{}, err
	}
	if _, err := tx.Exec("INSERT INTO audit(ts,user_id,project_id,entity,entity_id,action,detail) VALUES(?,?,?,?,?,?,?)",
		now(), by.ID, projectID, "ta", projectID, "geändert", "TA-Struktur gespeichert"); err != nil {
		return TAStruct{}, err
	}
	if err := tx.Commit(); err != nil {
		return TAStruct{}, err
	}
	return s.TAStruct(projectID)
}

// Stueckliste ist die Stückliste eines Teilabschnitts (TA) als JSON.
type Stueckliste struct {
	ProjectID int64           `json:"project_id"`
	TAKey     string          `json:"ta_key"`
	Version   int64           `json:"version"`
	UpdatedAt string          `json:"updated_at"`
	UpdatedBy string          `json:"updated_by"`
	Data      json.RawMessage `json:"data,omitempty"`
	Info      json.RawMessage `json:"info,omitempty"` // Kurzinfo für Übersichten: Status, Index, Anzahl Teile
}

// Stuecklisten liefert die Übersicht aller Stücklisten eines Projekts (ohne Teile).
func (s *Store) Stuecklisten(projectID int64) ([]Stueckliste, error) {
	rows, err := s.db.Query(`SELECT t.ta_key,t.version,t.updated_at,COALESCE(u.name,''),
		json_object('status',json_extract(t.data,'$.status'),'index',json_extract(t.data,'$.index'),'teile',json_array_length(t.data,'$.rows'),
		  'frei',(SELECT count(*) FROM json_each(t.data,'$.hist') WHERE json_extract(value,'$.status')='frei'),
		  'nummern',json((SELECT json_group_array(n) FROM (SELECT COALESCE(NULLIF(json_extract(value,'$.pos'),''),json_extract(value,'$.bt')) AS n FROM json_each(t.data,'$.rows')) WHERE n IS NOT NULL AND n<>'')))
		FROM stuecklisten t LEFT JOIN users u ON u.id=t.updated_by WHERE t.project_id=? ORDER BY t.ta_key`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Stueckliste{}
	for rows.Next() {
		x := Stueckliste{ProjectID: projectID}
		var info string
		if err := rows.Scan(&x.TAKey, &x.Version, &x.UpdatedAt, &x.UpdatedBy, &info); err != nil {
			return nil, err
		}
		x.Info = json.RawMessage(info)
		out = append(out, x)
	}
	return out, rows.Err()
}

// Stueckliste liefert eine Stückliste; Version 0 und Daten null, wenn noch keine angelegt ist.
func (s *Store) Stueckliste(projectID int64, ta string) (Stueckliste, error) {
	x := Stueckliste{ProjectID: projectID, TAKey: ta}
	var d string
	err := s.db.QueryRow(`SELECT t.version,t.updated_at,COALESCE(u.name,''),t.data FROM stuecklisten t LEFT JOIN users u ON u.id=t.updated_by
		WHERE t.project_id=? AND t.ta_key=?`, projectID, ta).Scan(&x.Version, &x.UpdatedAt, &x.UpdatedBy, &d)
	if errors.Is(err, sql.ErrNoRows) {
		x.Data = json.RawMessage("null")
		return x, nil
	}
	if err != nil {
		return x, err
	}
	x.Data = json.RawMessage(d)
	return x, nil
}

// SaveStueckliste speichert, wenn version der gespeicherten entspricht (sonst ErrConflict).
func (s *Store) SaveStueckliste(projectID int64, ta string, version int64, data []byte, note string, by User) (Stueckliste, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return Stueckliste{}, err
	}
	defer tx.Rollback()
	var cur int64
	err = tx.QueryRow("SELECT version FROM stuecklisten WHERE project_id=? AND ta_key=?", projectID, ta).Scan(&cur)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return Stueckliste{}, err
	}
	if cur != version {
		return Stueckliste{}, ErrConflict
	}
	if cur == 0 {
		_, err = tx.Exec("INSERT INTO stuecklisten(project_id,ta_key,version,updated_at,updated_by,data) VALUES(?,?,1,?,?,?)", projectID, ta, now(), by.ID, string(data))
	} else {
		_, err = tx.Exec("UPDATE stuecklisten SET version=version+1,updated_at=?,updated_by=?,data=? WHERE project_id=? AND ta_key=?", now(), by.ID, string(data), projectID, ta)
	}
	if err != nil {
		return Stueckliste{}, err
	}
	if note == "" {
		note = "Stückliste gespeichert"
	}
	if _, err := tx.Exec("INSERT INTO audit(ts,user_id,project_id,entity,entity_id,action,detail) VALUES(?,?,?,?,?,?,?)",
		now(), by.ID, projectID, "stueckliste", projectID, "geändert", note); err != nil {
		return Stueckliste{}, err
	}
	if err := tx.Commit(); err != nil {
		return Stueckliste{}, err
	}
	return s.Stueckliste(projectID, ta)
}

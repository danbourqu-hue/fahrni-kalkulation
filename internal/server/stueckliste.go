package server

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"

	"fahrni/kalkulation/internal/importer"
	"fahrni/kalkulation/internal/store"
)

// Stücklisten je Teilabschnitt (TA) und Stammdaten (Materialien, Lagerliste, Nummernkreise).

var reTAKey = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)

type slIn struct {
	Version int64           `json:"version"`
	Data    json.RawMessage `json:"data"`
	Note    string          `json:"note"`
}

func taKey(r *http.Request) (string, error) {
	k := r.PathValue("ta")
	if !reTAKey.MatchString(k) {
		return "", bad("ungültiger Teilabschnitt")
	}
	return k, nil
}

func (s *Server) listSL(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	l, err := s.st.Stuecklisten(id)
	if err != nil {
		return err
	}
	if u.Role == "produktion" {
		out := l[:0]
		for _, x := range l {
			var i struct {
				Frei int `json:"frei"`
			}
			json.Unmarshal(x.Info, &i)
			if i.Frei > 0 {
				out = append(out, x)
			}
		}
		l = out
	}
	return writeJSON(w, l)
}

func (s *Server) getSL(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	k, err := taKey(r)
	if err != nil {
		return err
	}
	x, err := s.st.Stueckliste(id, k)
	if err != nil {
		return err
	}
	if u.Role == "produktion" {
		d, err := releasedSL(x.Data, prodBereiche(u.Abteilung))
		if err != nil {
			return err
		}
		x.Data, x.Version = d, 0
	}
	return writeJSON(w, x)
}

func (s *Server) putSL(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	k, err := taKey(r)
	if err != nil {
		return err
	}
	var in slIn
	if err := readJSON(r, &in); err != nil {
		return err
	}
	if len(in.Data) == 0 || !json.Valid(in.Data) || in.Data[0] != '{' {
		return bad("Stückliste unvollständig")
	}
	if len(in.Note) > 200 {
		in.Note = in.Note[:200]
	}
	x, err := s.st.SaveStueckliste(id, k, in.Version, in.Data, in.Note, u)
	if err != nil {
		return err
	}
	return writeJSON(w, x)
}

func (s *Server) importSL(w http.ResponseWriter, r *http.Request, u store.User) error {
	f, name, err := uploadFile(r)
	if err != nil {
		return err
	}
	defer f.Close()
	res, err := importer.ParseStueckliste(f)
	if err != nil {
		return bad(err.Error())
	}
	id, _ := pathID(r)
	s.st.Audit(u.ID, id, "stueckliste", id, "eingelesen", "Stückliste aus "+name)
	return writeJSON(w, res)
}

func (s *Server) getStammdaten(w http.ResponseWriter, r *http.Request, u store.User) error {
	v, err := s.st.ConfigJSON("stammdaten")
	if err != nil {
		return err
	}
	if v == nil {
		v = json.RawMessage("null")
	}
	return writeJSON(w, v)
}

func (s *Server) putStammdaten(w http.ResponseWriter, r *http.Request, u store.User) error {
	var v json.RawMessage
	if err := readJSON(r, &v); err != nil {
		return err
	}
	if len(v) == 0 || v[0] != '{' {
		return bad("Stammdaten unvollständig")
	}
	if err := s.st.SetConfigJSON("stammdaten", v, u); err != nil {
		return err
	}
	return writeJSON(w, map[string]bool{"ok": true})
}

/* ---------- Produktion: nur lesen, nur freigegebene Stände, je Abteilung der passende Bereich ---------- */

// prodAllowed sind die Routen, die ein Benutzer mit Rolle «produktion» aufrufen darf. Kosten, Positionen,
// Offerten und Budgets sind gesperrt.
var prodAllowed = map[string]bool{
	"GET /api/me": true, "POST /api/me/passwort": true, "GET /api/projekte": true, "GET /api/projekte/{id}": true,
	"GET /api/projekte/{id}/ta": true, "GET /api/projekte/{id}/stuecklisten": true, "GET /api/projekte/{id}/stuecklisten/{ta}": true,
	"POST /api/projekte/{id}/ta.xlsx": true, "GET /api/stammdaten": true,
}

// prodBereiche bestimmt aus der Abteilung des Benutzers, welche Bereiche er sieht; nil = alle.
func prodBereiche(abt string) map[string]bool {
	a := strings.ToLower(abt)
	switch {
	case strings.Contains(a, "press") || strings.Contains(a, "blech"):
		return map[string]bool{"blech": true}
	case strings.Contains(a, "metallbau") || strings.Contains(a, "werkstatt") || strings.Contains(a, "fertigung"):
		return map[string]bool{"zb": true, "stab": true, "ssg": true, "einsatz": true, "bef": true}
	}
	return nil
}

// releasedSL liefert den zuletzt zur Ausführung freigegebenen Stand einer Stückliste; Entwürfe danach bleiben verborgen.
func releasedSL(raw json.RawMessage, ber map[string]bool) (json.RawMessage, error) {
	var d map[string]json.RawMessage
	if err := json.Unmarshal(raw, &d); err != nil || d == nil {
		return nil, store.ErrNotFound
	}
	var hist []map[string]json.RawMessage
	json.Unmarshal(d["hist"], &hist)
	last := -1
	for i, h := range hist {
		var st string
		json.Unmarshal(h["status"], &st)
		if st == "frei" && len(h["rows"]) > 0 {
			last = i
		}
	}
	if last < 0 {
		return nil, store.ErrNotFound
	}
	var rows []map[string]any
	json.Unmarshal(hist[last]["rows"], &rows)
	out := []map[string]any{}
	for _, r := range rows {
		if ber != nil {
			if r["art"] != "text" {
				ok := false
				if bs, _ := r["ber"].([]any); bs != nil {
					for _, b := range bs {
						if s, _ := b.(string); ber[s] {
							ok = true
						}
					}
				}
				if !ok {
					continue
				}
			}
		}
		out = append(out, r)
	}
	// Überschriften ohne Teile darunter weglassen
	clean := []map[string]any{}
	for i, r := range out {
		if r["art"] == "text" && (i+1 >= len(out) || out[i+1]["art"] == "text") {
			continue
		}
		clean = append(clean, r)
	}
	h := []map[string]any{}
	for _, x := range hist[:last+1] {
		m := map[string]any{}
		for _, k := range []string{"idx", "datum", "name", "note", "status"} {
			var v any
			json.Unmarshal(x[k], &v)
			m[k] = v
		}
		h = append(h, m)
	}
	var idx any
	json.Unmarshal(hist[last]["idx"], &idx)
	res := map[string]any{"status": "frei", "index": idx, "head": d["head"], "rows": clean, "tafeln": d["tafeln"], "hinweise": []string{}, "hist": h, "verschnitt": d["verschnitt"], "freigabe": true}
	if ber != nil {
		res["tafeln"] = []any{}
		if ber["blech"] {
			res["tafeln"] = d["tafeln"]
		}
	}
	b, err := json.Marshal(res)
	return b, err
}

type prodProj struct {
	ID     int64           `json:"id"`
	KalkNr string          `json:"kalk_nr"`
	Name   string          `json:"name"`
	Ort    string          `json:"ort"`
	Status string          `json:"status"`
	Head   json.RawMessage `json:"head"`
	Listen int             `json:"listen"`
}

func prodProject(p store.Project) prodProj {
	return prodProj{ID: p.ID, KalkNr: p.KalkNr, Name: p.Name, Ort: p.Ort, Status: p.Status, Head: json.RawMessage("{}")}
}

// prodProjects zeigt der Produktion nur Projekte mit mindestens einer freigegebenen Stückliste.
func (s *Server) prodProjects(w http.ResponseWriter, ps []store.Project) error {
	out := []prodProj{}
	for _, p := range ps {
		l, err := s.st.Stuecklisten(p.ID)
		if err != nil {
			return err
		}
		n := 0
		for _, x := range l {
			var i struct {
				Frei int `json:"frei"`
			}
			json.Unmarshal(x.Info, &i)
			if i.Frei > 0 {
				n++
			}
		}
		if n > 0 {
			pp := prodProject(p)
			pp.Listen = n
			out = append(out, pp)
		}
	}
	return writeJSON(w, out)
}

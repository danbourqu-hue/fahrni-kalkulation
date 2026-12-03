package server

import (
	"encoding/json"
	"net/http"

	"fahrni/kalkulation/internal/calc"
	"fahrni/kalkulation/internal/store"
)

/* ---------- Konstruktion: Stücklisten bearbeiten, TA-Struktur lesen, keine Preise und Budgets ---------- */

// konstrAllowed sind die Routen der Rolle «konstruktion». Alles andere (Kalkulation, Budget, Offerte,
// Einkauf, Protokoll, Sitzungen, Vorlage) ist gesperrt. true = darf auch schreiben.
var konstrAllowed = map[string]bool{
	"GET /api/me": false, "POST /api/me/passwort": false, "GET /api/projekte": false, "GET /api/projekte/{id}": false,
	"GET /api/projekte/{id}/positionen": false, "GET /api/projekte/{id}/ta": false, "POST /api/projekte/{id}/ta.xlsx": false,
	"GET /api/projekte/{id}/stuecklisten": false, "GET /api/projekte/{id}/stuecklisten/{ta}": false,
	"PUT /api/projekte/{id}/stuecklisten/{ta}": true, "POST /api/projekte/{id}/import/stueckliste": true,
	"GET /api/stammdaten": false, "PUT /api/stammdaten": true, "GET /api/personen": false,
}

// konstrProj ist ein Projekt ohne Ansätze, Konditionen und Offerte.
type konstrProj struct {
	ID        int64           `json:"id"`
	KalkNr    string          `json:"kalk_nr"`
	Name      string          `json:"name"`
	Ort       string          `json:"ort"`
	Status    string          `json:"status"`
	Head      json.RawMessage `json:"head"`
	Settings  struct{}        `json:"settings"`
	PL        int64           `json:"pl"`
	Stv       int64           `json:"stv"`
	Standort  string          `json:"standort"`
	Abteilung string          `json:"abteilung"`
	Listen    int             `json:"listen"`
}

func konstrProject(p store.Project) konstrProj {
	// Kopfdaten ohne Notizen (dort stehen oft Preis- und Konditionsabsprachen)
	var m map[string]any
	json.Unmarshal(p.Head, &m)
	delete(m, "notiz")
	if m == nil {
		m = map[string]any{}
	}
	h, _ := json.Marshal(m)
	return konstrProj{ID: p.ID, KalkNr: p.KalkNr, Name: p.Name, Ort: p.Ort, Status: p.Status, Head: h, PL: p.PL, Stv: p.Stv, Standort: p.Standort, Abteilung: p.Abteilung}
}

func (s *Server) konstrProjects(w http.ResponseWriter, ps []store.Project, u store.User) error {
	out := []konstrProj{}
	for _, p := range ps {
		if !u.CanSee(p) {
			continue
		}
		l, err := s.st.Stuecklisten(p.ID)
		if err != nil {
			return err
		}
		kp := konstrProject(p)
		kp.Listen = len(l)
		out = append(out, kp)
	}
	return writeJSON(w, out)
}

// konstrPos ist eine Position ohne Material, Preise und Zuschläge. Für die TA-Struktur gerechnet
// mitgegeben werden nur Stunden je Stück (kh) und die Fläche je Stück.
type konstrPos struct {
	ID       int64              `json:"id"`
	Pos      string             `json:"pos"`
	Typ      string             `json:"typ"`
	TypTitle string             `json:"typtitle"`
	Grp      string             `json:"grp"`
	Text     string             `json:"text"`
	Ort      string             `json:"ort"`
	Einh     string             `json:"einh"`
	B        *float64           `json:"b"`
	H        *float64           `json:"h"`
	Stk      float64            `json:"stk"`
	EDV      int                `json:"edv,omitempty"`
	KH       map[string]float64 `json:"kh"`
}

func konstrPositions(ps []store.Position, set calc.Settings) []konstrPos {
	out := make([]konstrPos, 0, len(ps))
	for _, p := range ps {
		r := calc.Calc(p.Calc(), set)
		kh := map[string]float64{}
		for _, k := range []string{"blech", "fab", "mon"} {
			kh[k] = r.Hours[k]
		}
		if rt := set.Rates["tb"]; rt > 0 {
			kh["tb"] = r.TB / rt
		}
		out = append(out, konstrPos{ID: p.ID, Pos: p.Pos, Typ: p.Typ, TypTitle: p.TypTitle, Grp: p.Grp, Text: p.Text, Ort: p.Ort, Einh: p.Einh, B: p.B, H: p.H, Stk: p.Stk, EDV: p.EDV, KH: kh})
	}
	return out
}

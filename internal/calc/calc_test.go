package calc

import (
	"encoding/json"
	"math"
	"os"
	"testing"
)

func f(v float64) *float64 { return &v }

// Synthetisches Beispiel (keine Projektdaten), von Hand nachgerechnet.
func TestCalcBeispiel(t *testing.T) {
	s := DefaultSettings()
	p := Position{Stk: 2, B: f(2), H: f(1.5), TB: 1,
		Lines: []Line{{Gruppe: "Glas", Menge: 3, EP: 100, Faktor: 1}, {Gruppe: "Systemprofile Fenster/Türen", Menge: 1, EP: 1000, Faktor: 0.8}},
		Labor: []Labor{{Bereich: "fab", Stk: 2, Std: 2}, {Bereich: "mon", Stk2: 10, Min: 12}}}
	r := Calc(p, s)
	// Material 300 + 800 = 1100; Arbeit 4 h × 75 + 2 h × 70 = 440; HK 1540
	// +3.5 % 53.90 +12 % 184.80 = 1778.70; +16.7 % = 2075.74 → 2076
	if r.HK != 1540 || r.EP != 2076 || r.GP != 4152 || r.Flaeche != 3 {
		t.Fatalf("unerwartet: %+v", r)
	}
	// Handeingaben: Transport, TB und DB auf 0 (wie Field Test im Excel)
	q := p
	q.Ovr = map[string]*Override{OvrTransport: {V: 0}, OvrTB: {V: 0}, OvrDB: {V: 0}}
	if r := Calc(q, s); r.EP != 1540 || r.Transport != 0 || r.EPCalc != 1540 {
		t.Fatalf("Handeingabe Zuschläge: %+v", r)
	}
	// fixer EP: effektiver DB = EP − Selbstkosten, berechneter EP bleibt sichtbar
	q.Ovr = map[string]*Override{OvrEP: {V: 2000}}
	if r := Calc(q, s); r.EP != 2000 || r.EPCalc != 2076 || math.Abs(r.DB-(2000-1778.7)) > 1e-9 {
		t.Fatalf("fixer EP: %+v", r)
	}
	// Zeilen-Total und Stunden von Hand
	q.Ovr = nil
	q.Lines = append([]Line{}, p.Lines...)
	q.Lines[0].Ovr = &Override{V: 500}
	q.Labor = append([]Labor{}, p.Labor...)
	q.Labor[0].Ovr = &Override{V: 1}
	if r := Calc(q, s); r.Material != 1300 || r.Hours["fab"] != 1 {
		t.Fatalf("Zeile/Stunden: %+v", r)
	}
	tt := Sum([]Position{q}, s)
	if tt.Manuell != 2 || tt.ManuellWirkung == 0 {
		t.Fatalf("Zählung Handeingaben: %+v", tt)
	}
	// Mengenformel aus den Massen
	l := Line{Fx: "=U", Menge: 99, EP: 10, Faktor: 1}
	if got := l.Total(f(2), f(1.5)); got != 70 {
		t.Fatalf("Formel =U: %v", got)
	}
}

// TestGegenExcel vergleicht mit einer exportierten Excel-Kalkulation.
// Die Datei enthält Kundendaten und liegt deshalb nicht im Repository:
// KALK_FIXTURE=pfad/positionen.json go test ./internal/calc
func TestGegenExcel(t *testing.T) {
	path := os.Getenv("KALK_FIXTURE")
	if path == "" {
		t.Skip("KALK_FIXTURE nicht gesetzt")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var ps []struct {
		Position
		Pos      string   `json:"pos"`
		EPExcel  float64  `json:"ep_excel"`
		Pauschal *float64 `json:"pauschal"`
	}
	if err := json.Unmarshal(raw, &ps); err != nil {
		t.Fatal(err)
	}
	s := DefaultSettings()
	s.Rabatt, s.Bauabzug, s.Pauschalabzug = 11, 4.2725, 300
	s.Zuschlaege = []Zuschlag{{Text: "Werkzeug", CHF: 28300}}
	var all []Position
	for _, p := range ps {
		if p.Pauschal != nil { // im Excel fehlen bei diesen Positionen die Zuschlagsformeln
			p.Ovr = map[string]*Override{OvrTransport: {}, OvrTB: {}, OvrDB: {}}
		}
		if r := Calc(p.Position, s); r.EP != p.EPExcel {
			t.Errorf("Pos %s: EP %v, Excel %v", p.Pos, r.EP, p.EPExcel)
		}
		all = append(all, p.Position)
	}
	tt := Sum(all, s)
	t.Logf("Brutto %.2f Netto %.2f Direkt %.2f DB %.2f", tt.Brutto, tt.Netto, tt.Direkt, tt.DBCHF)
	if want := os.Getenv("KALK_NETTO"); want != "" {
		var w float64
		json.Unmarshal([]byte(want), &w)
		if math.Abs(tt.Netto-w) > 0.01 {
			t.Errorf("Netto %.2f, erwartet %.2f", tt.Netto, w)
		}
	}
}

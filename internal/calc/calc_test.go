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
	p.Pauschal = f(1500)
	if r := Calc(p, s); r.EP != 1500 || r.Transport != 0 {
		t.Fatalf("pauschal: %+v", r)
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
		Pos     string  `json:"pos"`
		EPExcel float64 `json:"ep_excel"`
	}
	if err := json.Unmarshal(raw, &ps); err != nil {
		t.Fatal(err)
	}
	s := DefaultSettings()
	s.Rabatt, s.Bauabzug, s.Pauschalabzug = 11, 4.2725, 300
	s.Zuschlaege = []Zuschlag{{"Werkzeug", 28300}}
	var all []Position
	for _, p := range ps {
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

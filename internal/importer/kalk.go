package importer

import (
	"errors"
	"fmt"
	"io"
	"math"
	"strings"

	"fahrni/kalkulation/internal/calc"
	"fahrni/kalkulation/internal/store"

	"github.com/xuri/excelize/v2"
)

// Aufbau eines Positionsblocks im Blatt «Kalkulation»: 35 Zeilen ab Zeile 50,
// Zeilennummern unten beziehen sich auf den ersten Block (Zeile 50 = Blockanfang).
var matGroups = []struct {
	from, to int
	g        string
}{{53, 59, "Stangenmaterial / Profile"}, {60, 63, "Leichtmetallbleche"}, {64, 66, "Stahl-/CNS-Bleche"},
	{67, 68, "Systemprofile Fenster/Türen"}, {69, 70, "Pfosten-Riegel"}, {71, 72, "Befestigungsmaterial"},
	{73, 74, "Beschläge / Hilfsmaterial"}, {75, 78, "Elementfassade"}}

var rightRows = map[int]string{53: "Verzinken", 55: "Fremdbauteile", 57: "Glas", 58: "Glas", 59: "Glas",
	61: "Folien/Fugen/Iso", 62: "Folien/Fugen/Iso", 63: "Folien/Fugen/Iso", 64: "Folien/Fugen/Iso", 65: "Folien/Fugen/Iso",
	66: "Sonnenschutz", 67: "Autom. Türen", 68: "Fremdmontage", 69: "Diverses", 70: "Diverses", 71: "Diverses"}

var laborRows = map[int]string{73: "blech", 74: "fab", 75: "fab", 76: "fab", 77: "fab", 78: "mon", 79: "mon", 80: "mon", 81: "mon", 82: "glas"}

// KalkResult enthält die aus einer Excel-Kalkulation gelesenen Positionen.
type KalkResult struct {
	Positions []store.Position `json:"positions"`
	Settings  calc.Settings    `json:"settings"`
	Projekt   string           `json:"projekt"`
	KalkNr    string           `json:"kalk_nr"`
}

// ParseKalkulation liest eine bestehende Kalkulation_Fenster.xlsm (Blätter Devi, Kalkulation, Ansätze, Budget).
func ParseKalkulation(r io.Reader) (KalkResult, error) {
	f, err := excelize.OpenReader(r)
	if err != nil {
		return KalkResult{}, fmt.Errorf("Excel-Datei kann nicht gelesen werden: %w", err)
	}
	defer f.Close()
	devi, err1 := readSheet(f, "Devi")
	kal, err2 := readSheet(f, "Kalkulation")
	if err1 != nil || err2 != nil {
		return KalkResult{}, errors.New("Blätter «Devi» und «Kalkulation» nicht gefunden: ist das eine Fahrni-Kalkulation?")
	}
	res := KalkResult{Settings: readSettings(f)}
	if kopf, err := readSheet(f, "Kopfdaten"); err == nil {
		res.Projekt = kopf.s(21, col("C"))
		res.KalkNr = kopf.s(11, col("E"))
	}
	for r := 8; r < len(devi) && r < 2000; r++ {
		idx, ok := devi.f(r, col("A"))
		text := devi.s(r, col("E"))
		posV, hasPos := devi.f(r, col("B"))
		if !ok || !hasPos || idx < 1 {
			continue
		}
		p := store.Position{Pos: fmtPos(posV), Text: text, TB: int(devi.n(r, col("C"))), Stk: devi.n(r, col("D")), Einh: "Stk"}
		if b, ok := devi.f(r, col("H")); ok {
			p.B = &b
		}
		if h, ok := devi.f(r, col("I")); ok {
			p.H = &h
		}
		if ep, ok := devi.f(r, col("M")); ok {
			p.EPRef = &ep
		}
		p.Lines, p.Labor = readBlock(kal, 49+35*(int(idx)-1))
		// Positionen mit fix eingetragenem Preis (ohne Zuschläge) erkennen
		if p.EPRef != nil {
			got := calc.Calc(p.Calc(), res.Settings).EP
			if math.Abs(got-*p.EPRef) > 1 {
				v := *p.EPRef
				p.Pauschal = &v
			}
		}
		res.Positions = append(res.Positions, p)
	}
	if len(res.Positions) == 0 {
		return res, errors.New("keine Positionen im Blatt «Devi» gefunden")
	}
	return res, nil
}

// readBlock liest einen 35-Zeilen-Block; base ist die 0-basierte Zeile des Blockanfangs.
func readBlock(g grid, base int) ([]calc.Line, []calc.Labor) {
	row := func(r int) int { return base + r - 50 }
	lines := []calc.Line{}
	labor := []calc.Labor{}
	for _, mg := range matGroups {
		for r := mg.from; r <= mg.to; r++ {
			R := row(r)
			m, ep, fa := g.n(R, col("E")), g.n(R, col("F")), g.n(R, col("G"))
			if fa == 0 {
				fa = 1
			}
			if m*ep == 0 {
				continue
			}
			t := g.s(R, col("C"))
			if t == "" || isNum(t) {
				t = g.s(R, col("D"))
			}
			if t == "" || isNum(t) {
				t = mg.g
			}
			lines = append(lines, calc.Line{Gruppe: mg.g, Text: t, Menge: m, EP: ep, Faktor: fa})
		}
	}
	for r := 79; r <= 82; r++ { // Oberflächen: Alu (C×D) und Stahl (F×G)
		R := row(r)
		for _, c := range [][3]string{{"C", "D", "A"}, {"F", "G", "E"}} {
			m, ep := g.n(R, col(c[0])), g.n(R, col(c[1]))
			if m*ep == 0 {
				continue
			}
			lab := g.s(R, col(c[2]))
			if isNum(lab) {
				lab = ""
			}
			lines = append(lines, calc.Line{Gruppe: "Oberfläche", Text: strings.TrimSpace("Oberfläche " + lab), Menge: m, EP: ep, Faktor: 1})
		}
	}
	for r := 53; r <= 71; r++ {
		gname, ok := rightRows[r]
		if !ok {
			continue
		}
		R := row(r)
		fa := g.n(R, col("O"))
		if fa == 0 {
			fa = 1
		}
		t := g.s(R, col("I"))
		if t == "" || isNum(t) {
			t = gname
		}
		parts := [][2]string{{"M", "N"}}
		if (r >= 57 && r <= 59) || (r >= 61 && r <= 65) {
			parts = [][2]string{{"K", "L"}, {"M", "N"}}
		}
		for _, pc := range parts {
			m, ep := g.n(R, col(pc[0])), g.n(R, col(pc[1]))
			if m*ep != 0 {
				lines = append(lines, calc.Line{Gruppe: gname, Text: t, Menge: m, EP: ep, Faktor: fa})
			}
		}
	}
	for r := 73; r <= 82; r++ {
		R := row(r)
		l := calc.Labor{Bereich: laborRows[r], Text: g.s(R, col("I")), Stk: g.n(R, col("K")), Std: g.n(R, col("L")), Stk2: g.n(R, col("M")), Min: g.n(R, col("N"))}
		if l.Hours() == 0 {
			continue
		}
		if l.Text == "" || isNum(l.Text) {
			l.Text = l.Bereich
		}
		labor = append(labor, l)
	}
	return lines, labor
}

func isNum(s string) bool {
	_, ok := grid{{s}}.f(0, 0)
	return ok
}

func readSettings(f *excelize.File) calc.Settings {
	s := calc.DefaultSettings()
	a, err := readSheet(f, "Ansätze")
	if err != nil {
		return s
	}
	set := func(dst *float64, r int, c string) {
		if v, ok := a.f(r-1, col(c)); ok {
			*dst = v
		}
	}
	var blech, fab, mon, glas, tb float64 = s.Rates["blech"], s.Rates["fab"], s.Rates["mon"], s.Rates["glas"], s.Rates["tb"]
	set(&blech, 9, "B")
	set(&fab, 9, "D")
	set(&mon, 10, "D")
	set(&glas, 11, "D")
	set(&tb, 10, "B")
	s.Rates = map[string]float64{"blech": blech, "fab": fab, "mon": mon, "glas": glas, "tb": tb}
	t1, t2, t3 := s.TB["1"], s.TB["2"], s.TB["3"]
	set(&t1, 9, "F")
	set(&t2, 10, "F")
	set(&t3, 11, "F")
	s.TB = map[string]float64{"1": t1, "2": t2, "3": t3}
	set(&s.DB, 9, "H")
	set(&s.Transport, 10, "H")
	if b, err := readSheet(f, "Budget"); err == nil {
		if v, ok := b.f(16, col("B")); ok {
			s.Rabatt = v
		}
		if v, ok := b.f(18, col("B")); ok {
			s.Skonto = v
		}
		if v, ok := b.f(20, col("B")); ok {
			s.Bauabzug = v
		}
		if v, ok := b.f(22, col("B")); ok {
			s.MWST = v
		}
	}
	return s
}

// Merge überträgt die Kalkulation auf bereits importierte LV-Positionen (gleiche Pos.-Nummer, in Reihenfolge).
// Positionen ohne Gegenstück werden als neue Positionen zurückgegeben.
func Merge(existing []store.Position, kalk []store.Position) (updated []store.Position, added []store.Position) {
	used := map[int]bool{}
	for _, k := range kalk {
		found := -1
		for i, e := range existing {
			if !used[i] && e.Pos == k.Pos {
				found = i
				break
			}
		}
		if found < 0 {
			added = append(added, k)
			continue
		}
		used[found] = true
		e := existing[found]
		e.Lines, e.Labor, e.TB, e.Pauschal, e.EPRef = k.Lines, k.Labor, k.TB, k.Pauschal, k.EPRef
		e.Stk = k.Stk // Menge aus der Excel-Kalkulation gilt (z. B. Stück statt Laufmeter)
		updated = append(updated, e)
	}
	return
}

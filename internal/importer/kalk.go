package importer

import (
	"errors"
	"fmt"
	"io"
	"math"
	"regexp"
	"strconv"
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
	Excel     *ExcelRef        `json:"excel,omitempty"`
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
	res.Settings.Zuschlaege, res.Settings.Pauschalabzug, res.Settings.PauschalNote = budgetOverrides(f)
	res.Settings.AbzugRabatt, res.Settings.AbzugRabattNote = cellRefAbzug(f, []string{"G18", "G20"})
	if v, n := cellRefAbzug(f, []string{"G22"}); v != 0 {
		res.Settings.Pauschalabzug += v
		res.Settings.PauschalNote = strings.TrimPrefix(res.Settings.PauschalNote+"; "+n, "; ")
	}
	ref := readExcelRef(f)
	if ref == nil {
		ref = &ExcelRef{Werte: map[string]float64{}, Prozent: map[string]float64{}, Konten: []ExcelKonto{}, Stunden: []ExcelStunden{}, Hinweise: []Hinweis{}}
	}
	res.Excel = ref
	hint := func(h Hinweis) { ref.Hinweise = append(ref.Hinweise, h) }
	var null0, hand, hidGP []string
	hidN, hidSum := 0, 0.0
	handN := 0
	if kopf, err := readSheet(f, "Kopfdaten"); err == nil {
		res.Projekt = kopf.s(21, col("C"))
		res.KalkNr = kopf.s(11, col("E"))
	}
	for r := 8; r < len(devi); r++ {
		idx, ok := devi.f(r, col("A"))
		text := devi.s(r, col("E"))
		pos := devi.s(r, col("B"))
		if posV, isNum := devi.f(r, col("B")); isNum {
			pos = fmtPos(posV)
		}
		// Unterpositionen ohne Pos.-Nummer zählen im Excel mit, sobald Stück und Preis eingetragen sind.
		sub := pos == "" && text != "" && devi.n(r, col("D")) != 0 && devi.n(r, col("M")) != 0
		gp := devi.n(r, col("N"))
		if vis, err := f.GetRowVisible("Devi", r+1); err == nil && !vis && ok {
			hidN++
			if gp != 0 {
				hidGP = append(hidGP, fmt.Sprintf("EDV %d", int(idx)))
				hidSum += gp
			}
		}
		if !ok || (pos == "" && !sub) || idx < 1 {
			if gp != 0 && text != "" && !reSumme.MatchString(text) {
				hint(Hinweis{Art: "warn", Thema: "Devi", Zelle: fmt.Sprintf("Devi!N%d", r+1), CHF: gp,
					Text: fmt.Sprintf("Zeile %d «%s» hat einen G-Preis, wurde aber nicht als Position übernommen (keine Pos.-Nummer oder keine EDV-Nr. in Spalte A).", r+1, short(text))})
			}
			continue
		}
		ref.DeviBrutto += gp
		einh := devi.s(r, col("G"))
		if einh == "" {
			einh = "Stk"
		}
		p := store.Position{Pos: pos, Text: text, TB: int(devi.n(r, col("C"))), Stk: devi.n(r, col("D")), Einh: einh, EDV: int(idx)}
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
		markBlockOverrides(f, &p, 50+35*(int(idx)-1))
		markDeviOverrides(f, devi, r, &p)
		if p.Stk == 0 && devi.n(r, col("M")) != 0 {
			null0 = append(null0, pos)
		}
		if n := p.Calc().Manual(); n > 0 {
			hand = append(hand, pos)
			handN += n
		}
		res.Positions = append(res.Positions, p)
	}
	if len(res.Positions) == 0 {
		return res, errors.New("keine Positionen im Blatt «Devi» gefunden")
	}
	ref.Positionen = len(res.Positions)
	if hidN > 0 {
		h := Hinweis{Art: "info", Thema: "Ausgeblendet", Text: fmt.Sprintf("Im Devi sind %d Zeilen ausgeblendet (Filter). Die App liest sie trotzdem, die EDV-Nr. zählt sie mit wie im Excel. Keine davon hat einen G-Preis.", hidN)}
		if len(hidGP) > 0 {
			h.Art, h.CHF = "warn", hidSum
			h.Text = fmt.Sprintf("Im Devi sind %d Zeilen ausgeblendet (Filter). %d davon haben einen G-Preis von zusammen %s und zählen im Brutto mit, auch wenn man sie im Excel nicht sieht: %s.", hidN, len(hidGP), fmtCHF(hidSum), list(hidGP))
		}
		hint(h)
	}
	seen := map[string][]int{}
	var dups []string
	for _, p := range res.Positions {
		if p.Pos != "" {
			if len(seen[p.Pos]) == 1 {
				dups = append(dups, p.Pos)
			}
			seen[p.Pos] = append(seen[p.Pos], p.EDV)
		}
	}
	if len(dups) > 0 {
		parts := make([]string, 0, len(dups))
		for _, d := range dups {
			e := seen[d]
			s := make([]string, len(e))
			for i, x := range e {
				s[i] = strconv.Itoa(x)
			}
			parts = append(parts, fmt.Sprintf("%s (EDV %s)", d, strings.Join(s, ", ")))
		}
		hint(Hinweis{Art: "info", Thema: "Pos.-Nr. mehrfach", Text: fmt.Sprintf("%d Pos.-Nummern kommen im Devi mehrfach vor, jede Zeile zählt im Brutto: %s. Für ein Detailbudget nach EDV-Nr. auswählen, wie im Excel, sonst fehlt leicht eine Zeile.", len(dups), list(parts))})
	}

	fak := map[string]map[float64]int{}
	for _, p := range res.Positions {
		for _, l := range p.Labor {
			if l.Fak != nil {
				if fak[l.Bereich] == nil {
					fak[l.Bereich] = map[float64]int{}
				}
				fak[l.Bereich][*l.Fak]++
			}
		}
	}
	for _, k := range []string{"blech", "fab", "mon", "glas"} {
		for v, n := range fak[k] {
			hint(Hinweis{Art: "info", Thema: "Stundenfaktor", Text: fmt.Sprintf("Arbeit %s: %d Zeile(n) mit Stundenfaktor %s aus dem Excel (Ansätze, Spalte O im Kalkulationsblatt). Die App rechnet die Stunden mit diesem Faktor.", laborName[k], n, strconv.FormatFloat(v, 'f', -1, 64))})
		}
	}
	if len(null0) > 0 {
		hint(Hinweis{Art: "info", Thema: "Position", Text: fmt.Sprintf("%d Position(en) mit Stück 0 haben einen Preis, zählen aber nicht ins Brutto (Optionen, Eventualpositionen): %s.", len(null0), list(null0))})
	}
	if handN > 0 {
		hint(Hinweis{Art: "info", Thema: "Handeingabe", Text: fmt.Sprintf("%d Zahl(en) in %d Position(en) waren im Excel von Hand statt mit Formel eingetragen. Die App hat sie übernommen und gelb markiert: %s.", handN, len(hand), list(hand))})
	}
	if br := ref.Werte["brutto"]; br != 0 && math.Abs(br-ref.DeviBrutto) > 1 {
		hint(Hinweis{Art: "warn", Thema: "Brutto", Zelle: "Budget!G16", CHF: br - ref.DeviBrutto,
			Text: fmt.Sprintf("Brutto im Budget (%s) ist nicht gleich der Summe der übernommenen Devi-Positionen (%s).", fmtCHF(br), fmtCHF(ref.DeviBrutto))})
	}
	for i, h := range ref.Hinweise {
		if h.Zelle == "" || h.Thema != "Budget" {
			continue
		}
		taken := strings.Contains(res.Settings.PauschalNote, h.Zelle) || strings.Contains(res.Settings.AbzugRabattNote, h.Zelle)
		for _, z := range res.Settings.Zuschlaege {
			taken = taken || strings.Contains(z.Note, h.Zelle)
		}
		if taken {
			ref.Hinweise[i].Art = "info"
			ref.Hinweise[i].Text += " Die App hat die Änderung als Zuschlag bzw. Abzug übernommen, die Zahlen stimmen deshalb überein."
		}
	}
	for _, z := range res.Settings.Zuschlaege {
		hint(Hinweis{Art: "info", Thema: "Zuschlag", CHF: z.CHF, Text: fmt.Sprintf("Als Zuschlag übernommen: %s %s. %s", z.Text, fmtCHF(z.CHF), z.Note)})
	}
	if res.Settings.AbzugRabatt != 0 {
		hint(Hinweis{Art: "info", Thema: "Zuschlag", CHF: -res.Settings.AbzugRabatt, Text: fmt.Sprintf("Als Abzug nach Rabatt übernommen (vor Skonto und Bauabzügen): %s (%s).", fmtCHF(res.Settings.AbzugRabatt), res.Settings.AbzugRabattNote)})
	}
	if res.Settings.Pauschalabzug != 0 {
		hint(Hinweis{Art: "info", Thema: "Zuschlag", CHF: -res.Settings.Pauschalabzug, Text: fmt.Sprintf("Als Pauschalabzug übernommen: %s (%s).", fmtCHF(res.Settings.Pauschalabzug), res.Settings.PauschalNote)})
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
		if fa, ok := g.f(R, col("O")); ok && fa != 1 {
			l.Fak = &fa
		}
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
			if !used[i] && k.Pos != "" && e.Pos == k.Pos {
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
		e.Lines, e.Labor, e.TB, e.Ovr, e.EPRef, e.EDV = k.Lines, k.Labor, k.TB, k.Ovr, k.EPRef, k.EDV
		e.Stk = k.Stk // Menge aus der Excel-Kalkulation gilt (z. B. Stück statt Laufmeter)
		updated = append(updated, e)
	}
	return
}

func formula(f *excelize.File, sheet, cell string) string {
	v, _ := f.GetCellFormula(sheet, cell)
	return strings.TrimSpace(v)
}

func ovrNote(cell, what string) *calc.Override {
	return &calc.Override{Note: "aus Excel: " + what + " in " + cell}
}

// markDeviOverrides erkennt im Blatt «Devi» Zellen, in denen statt der Formel eine Zahl steht oder die Formel gelöscht wurde.
func markDeviOverrides(f *excelize.File, devi grid, r int, p *store.Position) {
	if p.Ovr == nil {
		p.Ovr = map[string]*calc.Override{}
	}
	row := r + 1
	check := func(col, key, label string) {
		cell := fmt.Sprintf("%s%d", col, row)
		if formula(f, "Devi", cell) != "" {
			return
		}
		v, has := devi.f(r, colIdx(col))
		o := ovrNote("Devi!"+cell, label+" von Hand eingetragen")
		if !has {
			o.Note = "aus Excel: Formel in Devi!" + cell + " gelöscht (" + label + " = 0)"
		}
		o.V = v
		p.Ovr[key] = o
	}
	check("AO", calc.OvrTransport, "Transport/Kran")
	tbCol := map[int]string{1: "AP", 2: "AQ", 3: "AR"}[p.TB]
	if tbCol == "" {
		tbCol = "AP"
	}
	check(tbCol, calc.OvrTB, "TB/AVOR")
	check("AT", calc.OvrDB, "Deckungsbeitrag")
	for _, c := range []string{"AU", "M"} { // EP direkt eingetippt
		cell := fmt.Sprintf("%s%d", c, row)
		if formula(f, "Devi", cell) == "" {
			if v, ok := devi.f(r, colIdx(c)); ok {
				o := ovrNote("Devi!"+cell, "EP von Hand eingetragen")
				o.V = v
				p.Ovr[calc.OvrEP] = o
				break
			}
		}
	}
	// EP-Formel mit fester Korrektur, z. B. Devi!M50 =AU50-1
	if p.Ovr[calc.OvrEP] == nil {
		cell := fmt.Sprintf("M%d", row)
		if m := reEPKorr.FindStringSubmatch(formula(f, "Devi", cell)); m != nil {
			if v, ok := devi.f(r, colIdx("M")); ok {
				o := ovrNote("Devi!"+cell, fmt.Sprintf("EP-Formel mit fester Korrektur (=%s%s%s)", m[1], m[2], m[3]))
				o.V = v
				p.Ovr[calc.OvrEP] = o
			}
		}
	}
}

var reEPKorr = regexp.MustCompile(`^=?\s*(AU\d+)\s*([+-])\s*(\d+(?:\.\d+)?)\s*$`)

func colIdx(c string) int { return col(c) }

// markBlockOverrides erkennt im Kalkulationsblock Totale und Stunden, die von Hand statt per Formel eingetragen sind.
func markBlockOverrides(f *excelize.File, p *store.Position, start int) {
	cellAt := func(c string, r int) string { return fmt.Sprintf("%s%d", c, start+r-50) }
	num := func(cell string) (float64, bool) {
		v, err := f.GetCellValue("Kalkulation", cell, excelize.Options{RawCellValue: true})
		if err != nil || strings.TrimSpace(v) == "" {
			return 0, false
		}
		return grid{{v}}.f(0, 0)
	}
	for _, mg := range matGroups {
		for r := mg.from; r <= mg.to; r++ {
			cell := cellAt("H", r)
			v, has := num(cell)
			if !has || v == 0 {
				continue
			}
			if formula(f, "Kalkulation", cell) == "" {
				o := ovrNote("Kalkulation!"+cell, "Total von Hand eingetragen")
				o.V = v
				for i := range p.Lines {
					if p.Lines[i].Gruppe == mg.g && p.Lines[i].Ovr == nil {
						p.Lines[i].Ovr = o
						break
					}
				}
			}
		}
	}
	for r := 73; r <= 82; r++ {
		cell := cellAt("P", r)
		if formula(f, "Kalkulation", cell) != "" {
			continue
		}
		v, has := num(cell)
		if !has {
			continue
		}
		o := ovrNote("Kalkulation!"+cell, "Stunden von Hand eingetragen")
		o.V = v
		found := false
		for i := range p.Labor {
			if p.Labor[i].Bereich == laborRows[r] && p.Labor[i].Ovr == nil {
				p.Labor[i].Ovr, found = o, true
				break
			}
		}
		if !found && v != 0 {
			p.Labor = append(p.Labor, calc.Labor{Bereich: laborRows[r], Text: "aus Excel", Ovr: o})
		}
	}
}

var reTrailing = regexp.MustCompile(`^=?(.*[A-Za-z0-9_)\]])\s*([+-])\s*(\d+(?:\.\d+)?)\s*$`)

// budgetOverrides findet im Blatt «Budget» Zahlen, die in Formeln dazugerechnet oder abgezogen werden
// (z. B. =Total_Material_4+28300 oder =G20-G21-300).
// reFactor findet ein Konto, das mit einem Faktor gerechnet wird, z. B. Total_X/100*99.
var reFactor = regexp.MustCompile(`^\+?([A-Za-zÄÖÜäöü_][\wÄÖÜäöü.]*)\s*(?:/\s*100\s*\*\s*(\d+(?:\.\d+)?)|\*\s*(\d+(?:\.\d+)?))$`)

// reInRound findet eine feste Zahl, die innerhalb der 5-Rappen-Rundung dazugezählt wird.
var reInRound = regexp.MustCompile(`(?i)ROUND\(\(.*%\s*([+-])\s*(\d+(?:\.\d+)?)\s*\)\s*/\s*0\.05`)

func budgetOverrides(f *excelize.File) ([]calc.Zuschlag, float64, string) {
	b, err := readSheet(f, "Budget")
	if err != nil {
		return nil, 0, ""
	}
	var zs []calc.Zuschlag
	var abzug float64
	var note string
	// Abzüge mit fester Zahl in der gerundeten Formel, z. B. Bauabzüge =ROUND((G20*B21%+300)/0.05,0)*0.05
	for _, cell := range []string{"G17", "G19", "G21"} {
		m := reInRound.FindStringSubmatch(formula(f, "Budget", cell))
		if m == nil {
			continue
		}
		v, _ := strconv.ParseFloat(m[2], 64)
		if m[1] == "-" {
			v = -v
		}
		abzug += v
		if note != "" {
			note += "; "
		}
		note += "aus Excel: in Formel Budget!" + cell + " fest abgezogen"
	}
	for r := 20; r <= 51; r++ {
		cell := fmt.Sprintf("G%d", r+1)
		fx := formula(f, "Budget", cell)
		if fm := reFactor.FindStringSubmatch(fx); fm != nil && r+1 != 22 {
			// Prozent-Abzug auf ein Konto, z. B. =Total_Oberfläche_3/100*99 (1 % Rabatt Lieferant)
			fa := 1.0
			if fm[2] != "" {
				x, _ := strconv.ParseFloat(fm[2], 64)
				fa = x / 100
			} else {
				fa, _ = strconv.ParseFloat(fm[3], 64)
			}
			cached, _ := b.f(r, col("G"))
			if fa > 0 && fa != 1 && cached != 0 {
				label := strings.TrimSpace(strings.TrimPrefix(b.s(r, col("A")), "./."))
				bem := strings.TrimSpace(b.s(r, col("D")) + " " + b.s(r, col("E")))
				v := math.Round((cached-cached/fa)*100) / 100
				zs = append(zs, calc.Zuschlag{Text: label, CHF: v, Note: strings.TrimSpace(fmt.Sprintf("aus Excel: Formel Budget!%s rechnet das Konto mal %s. %s", cell, strconv.FormatFloat(fa, 'f', -1, 64), bem))})
			}
			continue
		}
		m := reTrailing.FindStringSubmatch(fx)
		if m == nil || strings.Contains(strings.ToUpper(m[1]), "ROUND") {
			continue
		}
		v, _ := strconv.ParseFloat(m[3], 64)
		if m[2] == "-" {
			v = -v
		}
		label := strings.TrimSpace(strings.TrimPrefix(b.s(r, col("A")), "./."))
		if r+1 == 22 { // Netto exkl. MWST
			abzug += -v
			if note != "" {
				note += "; "
			}
			note += "aus Excel: in Formel Budget!" + cell + " fest abgezogen"
			continue
		}
		bem := strings.TrimSpace(b.s(r, col("D")) + " " + b.s(r, col("E")))
		zs = append(zs, calc.Zuschlag{Text: label, CHF: v, Note: strings.TrimSpace("aus Excel: in Formel Budget!" + cell + " dazugerechnet. " + bem)})
	}
	return zs, abzug, note
}

func short(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > 60 {
		return string(r[:57]) + "…"
	}
	return s
}

var reSumme = regexp.MustCompile(`(?i)^(summe|total|übertrag|zwischentotal)`)

func list(ps []string) string {
	if len(ps) > 12 {
		return strings.Join(ps[:12], ", ") + fmt.Sprintf(" und %d weitere", len(ps)-12)
	}
	return strings.Join(ps, ", ")
}

// reCellRef findet einen Zellbezug am Ende einer Formel, z. B. =G20-G21+E21.
var reCellRef = regexp.MustCompile(`([+-])\s*\$?([A-Z]{1,2})\$?(\d+)\s*$`)

// cellRefAbzug liest Beträge, die in den Zwischentotal-Formeln des Budgets über einen Zellbezug
// dazugezählt werden (=G16-G17+E18). Ein negativer Betrag dort ist ein Abzug.
func cellRefAbzug(f *excelize.File, cells []string) (float64, string) {
	b, err := readSheet(f, "Budget")
	if err != nil {
		return 0, ""
	}
	var abzug float64
	var notes []string
	for _, cell := range cells {
		fx := formula(f, "Budget", cell)
		m := reCellRef.FindStringSubmatch(fx)
		if m == nil {
			continue
		}
		ref := m[2] + m[3]
		std := strings.ToUpper(strings.ReplaceAll(budgetStd[cell], " ", ""))
		if strings.HasSuffix(std, m[1]+ref) { // Teil der Vorlage, z. B. -G17
			continue
		}
		c, r, _ := excelize.CellNameToCoordinates(ref)
		v := b.n(r-1, c-1)
		if m[1] == "-" {
			v = -v
		}
		if v == 0 {
			continue
		}
		abzug -= v
		label := b.s(r-2, c-1) // Beschriftung steht im Excel meist in der Zelle darüber
		if _, isNum := b.f(r-2, c-1); isNum {
			label = ""
		}
		n := fmt.Sprintf("aus Excel: Formel Budget!%s zählt %s (%s) dazu", cell, ref, fmtCHF(v))
		if label != "" {
			n += ", " + strings.TrimSpace(label)
		}
		notes = append(notes, n)
	}
	return math.Round(abzug*100) / 100, strings.Join(notes, "; ")
}

var laborName = map[string]string{"blech": "Presswerk / Blech", "fab": "Fabrikation", "mon": "Montage", "glas": "Glaseinsatz"}

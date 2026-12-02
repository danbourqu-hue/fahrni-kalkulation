package importer

import (
	"fmt"
	"io"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"
)

// TA-Struktur aus Excel (Vorlage «TA-Struktur»): Baugruppen (BGR) mit Teilabschnitten (TA).

type TAImport struct {
	Blatt    string             `json:"blatt"`
	Kopf     map[string]string  `json:"kopf"`
	Gruppen  []TAGruppe         `json:"gruppen"`
	Budget   map[string]float64 `json:"budget,omitempty"` // Gesamtbudget-Zeile: tb, blech, fab
	Hinweise []string           `json:"hinweise"`
}

type TAGruppe struct {
	Code  string   `json:"code"`
	Name  string   `json:"name"`
	Items []TAItem `json:"items"`
}

type TAItem struct {
	Zeile  int                `json:"zeile"`
	Code   string             `json:"code"`
	Name   string             `json:"name"`
	Menge  string             `json:"menge,omitempty"`
	LV     string             `json:"lv,omitempty"`
	Resp   string             `json:"resp,omitempty"`
	Std    map[string]float64 `json:"std,omitempty"`    // tb, blech, fab (nur wenn eingetragen)
	Termin map[string]string  `json:"termin,omitempty"` // tbs, tbe, ps, pe, ms, me als JJJJ-MM-TT
	Status map[string]int     `json:"status,omitempty"` // tb, prod, mon: 1 in Arbeit, 2 unterbrochen, 3 abgeschlossen
	Risk   string             `json:"risk,omitempty"`
	QM     string             `json:"qm,omitempty"`
	Bem    string             `json:"bem,omitempty"`
}

var (
	reBGR    = regexp.MustCompile(`(?i)^BGR\s*([A-Z0-9]+)$`)
	reTACode = regexp.MustCompile(`^[A-Z]{1,2}\d{2,3}[A-Z0-9_\-]*$`)
)

// ParseTA liest das erste Blatt mit einer Kopfzeile «BGR / TA».
func ParseTA(r io.Reader) (TAImport, error) {
	res := TAImport{Kopf: map[string]string{}, Gruppen: []TAGruppe{}, Hinweise: []string{}}
	f, err := excelize.OpenReader(r)
	if err != nil {
		return res, fmt.Errorf("Datei kann nicht gelesen werden: %v", err)
	}
	defer f.Close()
	for _, sh := range f.GetSheetList() {
		g, err := readSheet(f, sh)
		if err != nil {
			continue
		}
		hr := -1
		for i := 0; i < len(g) && i < 60; i++ {
			a := strings.ToUpper(strings.Join(strings.Fields(g.s(i, 0)), " "))
			if strings.HasPrefix(a, "BGR") && strings.Contains(a, "TA") {
				hr = i
				break
			}
		}
		if hr < 0 {
			continue
		}
		res.Blatt = sh
		parseTASheet(f, sh, g, hr, &res)
		return res, nil
	}
	return res, fmt.Errorf("Keine TA-Struktur gefunden: Es fehlt eine Kopfzeile mit «BGR TA» in Spalte A.")
}

func parseTASheet(f *excelize.File, sh string, g grid, hr int, res *TAImport) {
	// Spalten über die Überschriften finden (Zeile der Kopfzeile und die Zeile darüber)
	cols := map[string]int{}
	find := func(key string, match func(string) bool) {
		for _, r := range []int{hr, hr - 1} {
			if r < 0 {
				continue
			}
			for c := 0; c < 40; c++ {
				t := strings.ToLower(strings.Join(strings.Fields(g.s(r, c)), " "))
				if t != "" && match(t) {
					if _, ok := cols[key]; !ok {
						cols[key] = c
					}
					return
				}
			}
		}
	}
	has := func(s string) func(string) bool { return func(t string) bool { return strings.Contains(t, s) } }
	find("menge", has("menge"))
	find("lv", has("lv"))
	find("resp", has("verantw"))
	find("verw", has("verwantw"))
	if _, ok := cols["resp"]; !ok {
		if c, ok := cols["verw"]; ok {
			cols["resp"] = c
		}
	}
	find("tb", func(t string) bool { return t == "tb" })
	find("blech", has("presswerk"))
	find("fab", has("metallbau"))
	find("tbs", has("tb start"))
	find("tbe", has("tb ende"))
	find("ps", has("produktion start"))
	find("pe", has("produktion ende"))
	find("ms", has("montage start"))
	find("me", has("montage ende"))
	find("risk", has("risiko"))
	find("qm", func(t string) bool { return t == "qm" })
	find("bem", has("bemerk"))
	for _, k := range []string{"tb", "blech", "fab", "me"} {
		if _, ok := cols[k]; !ok {
			res.Hinweise = append(res.Hinweise, "Spalte «"+map[string]string{"tb": "TB", "blech": "Presswerk", "fab": "Metallbau", "me": "Montage Ende"}[k]+"» nicht gefunden.")
		}
	}
	// Kopf: «Projektname: …», «Projekt Nr.: …», «Projektleiter: …»
	for r := 0; r < hr; r++ {
		for c := 0; c < 6; c++ {
			t := g.s(r, c)
			if i := strings.Index(t, ":"); i > 0 {
				k, v := strings.TrimSpace(t[:i]), strings.TrimSpace(t[i+1:])
				switch strings.ToLower(k) {
				case "projektname", "projekt nr.", "projektleiter":
					res.Kopf[k] = v
				case "erstellungdatum", "erstellungsdatum", "änderungsdatum", "visum":
					if d := taDate(f, sh, c+1, r); d != "" {
						res.Kopf[k] = d
					} else if v := g.s(r, c+1); v != "" {
						res.Kopf[k] = v
					}
				}
			}
		}
	}
	theme := legendThemes(f, sh, g, hr)
	cur := -1
	for r := hr + 1; r < len(g); r++ {
		a := strings.Join(strings.Fields(g.s(r, 0)), " ")
		b := strings.TrimSpace(g.s(r, 1))
		if m := reBGR.FindStringSubmatch(a); m != nil {
			res.Gruppen = append(res.Gruppen, TAGruppe{Code: strings.ToUpper(m[1]), Name: b, Items: []TAItem{}})
			cur = len(res.Gruppen) - 1
			continue
		}
		lb := strings.ToLower(b)
		if a == "" && strings.Contains(lb, "gesamtbu") {
			res.Budget = map[string]float64{}
			for _, k := range []string{"tb", "blech", "fab"} {
				if c, ok := cols[k]; ok {
					res.Budget[k] = g.n(r, c)
				}
			}
			continue
		}
		if !reTACode.MatchString(a) {
			continue
		}
		if cur < 0 {
			res.Gruppen = append(res.Gruppen, TAGruppe{Code: a[:1], Name: "", Items: []TAItem{}})
			cur = len(res.Gruppen) - 1
		}
		it := TAItem{Zeile: r + 1, Code: a, Name: b, Std: map[string]float64{}, Termin: map[string]string{}, Status: map[string]int{}}
		cell := func(k string) string {
			if c, ok := cols[k]; ok {
				return strings.TrimSpace(g.s(r, c))
			}
			return ""
		}
		it.Menge, it.Resp, it.QM, it.Bem = cell("menge"), cell("resp"), cell("qm"), cell("bem")
		if c, ok := cols["lv"]; ok {
			it.LV = lvText(f, sh, c, r, g.s(r, c))
		}
		if it.Menge == "0" {
			it.Menge = ""
		}
		if it.LV == "0" || it.LV == "0.000" {
			it.LV = ""
		}
		for _, k := range []string{"tb", "blech", "fab"} {
			if c, ok := cols[k]; ok {
				if v, ok := g.f(r, c); ok {
					it.Std[k] = math.Round(v*100) / 100
				}
			}
		}
		for _, k := range []string{"tbs", "tbe", "ps", "pe", "ms", "me"} {
			if c, ok := cols[k]; ok {
				if d := taDate(f, sh, c, r); d != "" {
					it.Termin[k] = d
				}
			}
		}
		// Status aus der Zellfarbe der Termine (Farbenskala oben im Blatt)
		for ph, ks := range map[string][]string{"tb": {"tbs", "tbe"}, "prod": {"ps", "pe"}, "mon": {"ms", "me"}} {
			for _, k := range ks {
				if c, ok := cols[k]; ok {
					if st := theme[fillTheme(f, sh, c, r)]; st > 0 {
						it.Status[ph] = st
						break
					}
				}
			}
		}
		rk := strings.ToUpper(cell("risk"))
		if rk == "A" || rk == "B" || rk == "C" {
			it.Risk = rk
		} else if c, ok := cols["risk"]; ok {
			it.Risk = map[string]string{"FF00B050": "A", "FFFFC000": "B", "FFFF0000": "C"}[fillRGB(f, sh, c, r)]
		}
		res.Gruppen[cur].Items = append(res.Gruppen[cur].Items, it)
	}
}

// lvText gibt Positionsnummern, die Excel als Zahl speichert (552.130), mit drei Stellen zurück.
func lvText(f *excelize.File, sh string, c, r int, v string) string {
	name, _ := excelize.CoordinatesToCellName(c+1, r+1)
	if t, _ := f.GetCellType(sh, name); t == excelize.CellTypeNumber || t == excelize.CellTypeUnset {
		if x, err := strconv.ParseFloat(strings.TrimSpace(v), 64); err == nil {
			return fmtPos(x)
		}
	}
	return strings.TrimSpace(v)
}

func taDate(f *excelize.File, sh string, c, r int) string {
	name, _ := excelize.CoordinatesToCellName(c+1, r+1)
	v, err := f.GetCellValue(sh, name, excelize.Options{RawCellValue: true})
	if err != nil || v == "" {
		return ""
	}
	x, err := strconv.ParseFloat(v, 64)
	if err != nil || x < 30000 || x > 80000 {
		return ""
	}
	t, err := excelize.ExcelDateToTime(math.Floor(x+1e-9), false)
	if err != nil {
		return ""
	}
	return t.Format("2006-01-02")
}

func cellFill(f *excelize.File, sh string, c, r int) *excelize.Style {
	name, _ := excelize.CoordinatesToCellName(c+1, r+1)
	id, err := f.GetCellStyle(sh, name)
	if err != nil || id == 0 {
		return nil
	}
	st, err := f.GetStyle(id)
	if err != nil {
		return nil
	}
	return st
}

// fillTheme liefert die Designfarbe (Theme-Nummer) der Zellfüllung, -1 wenn keine.
func fillTheme(f *excelize.File, sh string, c, r int) int {
	name, _ := excelize.CoordinatesToCellName(c+1, r+1)
	id, err := f.GetCellStyle(sh, name)
	if err != nil || id == 0 {
		return -1
	}
	if _, err := f.GetStyle(id); err != nil || f.Styles == nil || f.Styles.CellXfs == nil || id >= len(f.Styles.CellXfs.Xf) {
		return -1
	}
	xf := f.Styles.CellXfs.Xf[id]
	if xf.FillID == nil || f.Styles.Fills == nil || *xf.FillID >= len(f.Styles.Fills.Fill) {
		return -1
	}
	pf := f.Styles.Fills.Fill[*xf.FillID].PatternFill
	if pf == nil || pf.PatternType != "solid" || pf.FgColor == nil || pf.FgColor.Theme == nil {
		return -1
	}
	return *pf.FgColor.Theme
}

func fillRGB(f *excelize.File, sh string, c, r int) string {
	st := cellFill(f, sh, c, r)
	if st == nil || len(st.Fill.Color) == 0 {
		return ""
	}
	return "FF" + strings.TrimPrefix(strings.ToUpper(st.Fill.Color[0]), "#")
}

// legendThemes liest die Farbenskala («in Arbeit», «unterbrochen», «abgeschlossen») über der Kopfzeile.
func legendThemes(f *excelize.File, sh string, g grid, hr int) map[int]int {
	out := map[int]int{}
	for r := 0; r < hr; r++ {
		for c := 0; c < 30; c++ {
			st := map[string]int{"in arbeit": 1, "unterbrochen": 2, "abgeschlossen": 3}[strings.ToLower(strings.TrimSpace(g.s(r, c)))]
			if st == 0 {
				continue
			}
			if th := fillTheme(f, sh, c, r); th >= 0 {
				if _, ok := out[th]; !ok {
					out[th] = st
				}
			}
		}
	}
	delete(out, -1)
	return out
}

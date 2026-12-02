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

// Stückliste aus Excel (Vorlage mit Blättern Zusammenbau, Blech-Stahl, Blech-Materialauszug, Stabbearbeitung,
// SSG Verarbeitung, Einsatzelemente, Daten). Gleiche Teile aus mehreren Blättern werden zu einer Zeile.

type SLImport struct {
	Kopf     map[string]string `json:"kopf"`
	Rows     []SLRow           `json:"rows"`
	Tafeln   []SLTafel         `json:"tafeln"`
	Material []SLMaterial      `json:"material"`
	Lager    []SLLager         `json:"lager"`
	Hinweise []string          `json:"hinweise"`
}

type SLRow struct {
	K      string   `json:"k"`
	Art    string   `json:"art,omitempty"` // "" Teil, "text" Überschrift
	BT     string   `json:"bt,omitempty"`
	Pos    string   `json:"pos,omitempty"`
	Bezug  string   `json:"bezug,omitempty"`
	Stk    string   `json:"stk,omitempty"` // Zahl oder Ausdruck, z. B. 484+16 oder [44156]*2
	Idx    string   `json:"idx,omitempty"`
	Mat    string   `json:"mat,omitempty"`
	Bez    string   `json:"bez,omitempty"`
	Dicke  *float64 `json:"dicke,omitempty"`
	Breite *float64 `json:"breite,omitempty"`
	Laenge *float64 `json:"laenge,omitempty"`
	ArtNr  string   `json:"artnr,omitempty"`
	Anfr   string   `json:"anfr,omitempty"`
	Lief   string   `json:"lief,omitempty"`
	Plan   string   `json:"plan,omitempty"`
	Bem    string   `json:"bem,omitempty"`
	Ofl    string   `json:"ofl,omitempty"`
	KgM    *float64 `json:"kgm,omitempty"`
	Abw    *float64 `json:"abw,omitempty"`
	Tafel  string   `json:"tafel,omitempty"`
	Ber    []string `json:"ber"`
}

type SLTafel struct {
	Mat   string  `json:"mat"`
	Dicke float64 `json:"dicke"`
	B     float64 `json:"b"`
	L     float64 `json:"l"`
	Anz   float64 `json:"anz"`
}

type SLMaterial struct {
	Name   string  `json:"name"`
	Dichte float64 `json:"dichte"`
}

type SLLager struct {
	Lager string  `json:"lager"`
	Typ   string  `json:"typ"`
	Dicke float64 `json:"dicke"`
	ArtNr string  `json:"artnr"`
}

var slSheets = []struct{ name, ber string }{
	{"zusammenbau", "zb"}, {"blech-stahl", "blech"}, {"blech-materialauszug", "mat"}, {"stabbearbeitung", "stab"}, {"ssg", "ssg"}, {"einsatz", "einsatz"},
}

var (
	reCellD  = regexp.MustCompile(`\$?D\$?(\d+)`)
	reSumD   = regexp.MustCompile(`(?i)SUM\(\$?D\$?(\d+):\$?D\$?(\d+)\)`)
	reSimple = regexp.MustCompile(`^[0-9.+\-*/() \[\]]+$`)
)

// ParseStueckliste liest eine Stückliste. Formeln in der Stückzahl werden in Ausdrücke mit
// Verweisen auf Teilnummern übersetzt, damit z. B. Nieten mit den Blechen mitrechnen.
func ParseStueckliste(r io.Reader) (SLImport, error) {
	res := SLImport{Kopf: map[string]string{}, Rows: []SLRow{}, Tafeln: []SLTafel{}, Material: []SLMaterial{}, Lager: []SLLager{}, Hinweise: []string{}}
	f, err := excelize.OpenReader(r)
	if err != nil {
		return res, fmt.Errorf("Datei kann nicht gelesen werden: %v", err)
	}
	defer f.Close()
	byKey := map[string]int{}
	texts := map[string]bool{}
	found := false
	n := 0
	for _, sh := range f.GetSheetList() {
		low := strings.ToLower(sh)
		if strings.HasPrefix(low, "daten") {
			readSLDaten(f, sh, &res)
			continue
		}
		ber := ""
		for _, x := range slSheets {
			if strings.HasPrefix(low, x.name) {
				ber = x.ber
				break
			}
		}
		g, err := readSheet(f, sh)
		if err != nil {
			continue
		}
		hr := -1
		for i := 0; i < len(g) && i < 40; i++ {
			if strings.EqualFold(strings.TrimSpace(g.s(i, 0)), "BT") && strings.HasPrefix(strings.TrimSpace(g.s(i, 1)), "Pos") {
				hr = i
				break
			}
		}
		if hr < 0 {
			continue
		}
		found = true
		if ber == "" {
			ber = "zb"
		}
		if len(res.Kopf) == 0 {
			readSLKopf(f, sh, g, hr, &res)
		}
		cols := slCols(g, hr)
		c := func(r int, k string) string {
			if i, ok := cols[k]; ok {
				return strings.TrimSpace(g.s(r, i))
			}
			return ""
		}
		num := func(r int, k string) *float64 {
			if i, ok := cols[k]; ok {
				if v, ok := g.f(r, i); ok && v != 0 {
					v = math.Round(v*1000) / 1000
					return &v
				}
			}
			return nil
		}
		rowKey := map[int]int{} // Excel-Zeilennummer (ab 1) -> Index in res.Rows
		partsSeen := false
		for r := hr + 1; r < len(g); r++ {
			bt, pos, bez, mat := c(r, "bt"), c(r, "pos"), c(r, "bez"), c(r, "mat")
			stkCell := ""
			if i, ok := cols["stk"]; ok {
				stkCell, _ = excelize.CoordinatesToCellName(i+1, r+1)
			}
			if bt == "" && pos == "" && bez == "" {
				if mat == "" {
					continue
				}
				d := num(r, "dicke")
				anz := num(r, "stk")
				if ber == "mat" && !partsSeen && d != nil && anz != nil {
					t := SLTafel{Mat: mat, Dicke: *d, Anz: *anz}
					if b := num(r, "breite"); b != nil {
						t.B = *b
					}
					if l := num(r, "laenge"); l != nil {
						t.L = *l
					}
					res.Tafeln = append(res.Tafeln, t)
					continue
				}
				if anz == nil && ber != "mat" && !texts[strings.ToLower(mat)] { // Überschrift
					texts[strings.ToLower(mat)] = true
					n++
					res.Rows = append(res.Rows, SLRow{K: fmt.Sprintf("i%d", n), Art: "text", Bez: mat, Ber: []string{}})
				}
				continue
			}
			partsSeen = true
			row := SLRow{BT: slNum(bt), Pos: slNum(pos), Bezug: c(r, "bezug"), Idx: c(r, "idx"), Mat: mat, Bez: bez, Dicke: num(r, "dicke"), Breite: num(r, "breite"),
				Laenge: num(r, "laenge"), ArtNr: c(r, "artnr"), Anfr: c(r, "anfr"), Lief: c(r, "lief"), Plan: c(r, "plan"), Bem: c(r, "bem"), Ofl: c(r, "ofl"),
				KgM: num(r, "kgm"), Abw: num(r, "abw"), Ber: []string{}}
			if ber == "mat" { // Materialauszug: Tafelformat steht in der Bemerkung, «Plan-Nr.» = Anzahl Tafeln
				if regexp.MustCompile(`^\d+\s*x\s*\d+`).MatchString(row.Bem) {
					row.Tafel, row.Bem = row.Bem, ""
				}
				row.Plan = ""
			}
			if row.Bezug == "x" {
				row.Bezug = ""
			}
			if row.BT == "x" {
				row.BT = ""
			}
			if row.Pos == "x" {
				row.Pos = ""
			}
			filt := strings.ToUpper(c(r, "filter"))
			b := ber
			if b == "mat" {
				b = "blech"
			}
			bs := []string{b}
			if filt == "BEF" {
				bs = []string{"bef"}
			}
			nr := row.Pos
			if nr == "" {
				nr = row.BT
			}
			key := strings.ToLower(nr + "|" + row.Bez)
			if nr == "" {
				key += "|" + strconv.Itoa(len(res.Rows)) // Kleinteile ohne Nummer nicht zusammenlegen
				if ber != "zb" {
					key = strings.ToLower("||" + row.Bez + "|" + row.Mat + "|" + c(r, "anfr"))
				}
			}
			row.Stk = slStk(f, sh, stkCell, g, r, cols, func(er int) string {
				if i, ok := rowKey[er]; ok {
					x := res.Rows[i]
					if x.Pos != "" {
						return "[" + x.Pos + "]"
					}
					if x.BT != "" {
						return "[" + x.BT + "]"
					}
				}
				return ""
			})
			if i, ok := byKey[key]; ok {
				mergeSL(&res.Rows[i], row, bs, sh, ber == "mat", &res.Hinweise)
				rowKey[r+1] = i
				continue
			}
			n++
			row.K = fmt.Sprintf("i%d", n)
			row.Ber = bs
			res.Rows = append(res.Rows, row)
			byKey[key] = len(res.Rows) - 1
			rowKey[r+1] = len(res.Rows) - 1
		}
	}
	if !found {
		return res, fmt.Errorf("Keine Stückliste gefunden: Es fehlt eine Kopfzeile mit «BT» und «Pos.».")
	}
	return res, nil
}

func slNum(s string) string {
	if x, err := strconv.ParseFloat(s, 64); err == nil && x == math.Trunc(x) {
		return strconv.FormatInt(int64(x), 10)
	}
	return s
}

func slCols(g grid, hr int) map[string]int {
	cols := map[string]int{"bt": 0, "pos": 1}
	for c := 0; c < 30; c++ {
		t := strings.ToLower(strings.Join(strings.Fields(g.s(hr, c)), " "))
		set := func(k string) {
			if _, ok := cols[k]; !ok {
				cols[k] = c
			}
		}
		switch {
		case t == "":
		case strings.HasPrefix(t, "bezug"):
			set("bezug")
		case strings.HasPrefix(t, "stk"):
			set("stk")
		case t == "index":
			set("idx")
		case strings.HasPrefix(t, "material"):
			set("mat")
			cols["bez"] = c + 1
		case t == "dicke":
			set("dicke")
		case t == "breite":
			set("breite")
		case t == "länge":
			set("laenge")
		case strings.HasPrefix(t, "art-nr"):
			set("artnr")
		case strings.HasPrefix(t, "anfrage"):
			set("anfr")
		case strings.HasPrefix(t, "werkzeug"):
			set("lief")
		case strings.HasPrefix(t, "plan"):
			set("plan")
		case strings.HasPrefix(t, "bemerk"):
			set("bem")
		case strings.HasPrefix(t, "ausführung"):
			set("ofl")
		case strings.HasPrefix(t, "hilfsspalte"):
			set("filter")
		case strings.HasPrefix(t, "abwicklung"):
			set("abw")
		case strings.HasPrefix(t, "kg/m") || strings.Contains(t, "gew. profil"):
			set("kgm")
		}
	}
	return cols
}

// slStk übersetzt die Stückzahl: Zahl, einfache Formel (484+16) oder Verweise auf andere Zeilen (=SUM(D19:D25)*2).
func slStk(f *excelize.File, sh, cell string, g grid, r int, cols map[string]int, ref func(int) string) string {
	val := ""
	if i, ok := cols["stk"]; ok {
		if v, ok := g.f(r, i); ok {
			val = strconv.FormatFloat(math.Round(v*1000)/1000, 'f', -1, 64)
		}
	}
	if cell == "" {
		return val
	}
	fx := strings.TrimPrefix(strings.ReplaceAll(formula(f, sh, cell), " ", ""), "=")
	if fx == "" {
		return val
	}
	ok := true
	fx = reSumD.ReplaceAllStringFunc(fx, func(m string) string {
		p := reSumD.FindStringSubmatch(m)
		a, _ := strconv.Atoi(p[1])
		b, _ := strconv.Atoi(p[2])
		var terms []string
		for er := a; er <= b; er++ {
			if t := ref(er); t != "" {
				terms = append(terms, t)
			} else if v, okv := g.f(er-1, cols["stk"]); okv && v != 0 {
				ok = false
			}
		}
		if len(terms) == 0 {
			ok = false
			return "0"
		}
		return "(" + strings.Join(terms, "+") + ")"
	})
	fx = reCellD.ReplaceAllStringFunc(fx, func(m string) string {
		er, _ := strconv.Atoi(reCellD.FindStringSubmatch(m)[1])
		if t := ref(er); t != "" {
			return t
		}
		ok = false
		return "0"
	})
	fx = strings.TrimPrefix(fx, "+")
	if !ok || !reSimple.MatchString(fx) {
		return val
	}
	if strings.HasPrefix(fx, "(") && strings.HasSuffix(fx, ")") && strings.Count(fx, "(") == 1 {
		fx = fx[1 : len(fx)-1]
	}
	return fx
}

// Der Materialauszug ist eine Ableitung: er ergänzt nur leere Felder.
func mergeSL(dst *SLRow, src SLRow, bs []string, sh string, derived bool, hints *[]string) {
	for _, b := range bs {
		has := false
		for _, x := range dst.Ber {
			has = has || x == b
		}
		if !has {
			dst.Ber = append(dst.Ber, b)
		}
	}
	nr := dst.Pos
	if nr == "" {
		nr = dst.BT
	}
	name := strings.TrimSpace(nr + " " + dst.Bez)
	str := func(field string, d *string, s string) {
		if s == "" || *d == s {
			return
		}
		if *d == "" {
			*d = s
			return
		}
		if derived {
			return
		}
		*hints = append(*hints, fmt.Sprintf("%s: %s im Blatt «%s» «%s», sonst «%s». Übernommen: «%s».", name, field, sh, s, *d, s))
		*d = s
	}
	fl := func(field string, d **float64, s *float64) {
		if s == nil || (*d != nil && **d == *s) {
			return
		}
		if *d == nil {
			*d = s
			return
		}
		if derived {
			return
		}
		*hints = append(*hints, fmt.Sprintf("%s: %s im Blatt «%s» %s, sonst %s. Übernommen: %s.", name, field, sh, strconv.FormatFloat(*s, 'f', -1, 64), strconv.FormatFloat(**d, 'f', -1, 64), strconv.FormatFloat(*s, 'f', -1, 64)))
		*d = s
	}
	// Stückzahl: im Zusammenbau massgebend, Abweichungen nur melden
	if src.Stk != "" && dst.Stk != "" && src.Stk != dst.Stk && !strings.Contains(src.Stk+dst.Stk, "[") && !derived {
		*hints = append(*hints, fmt.Sprintf("%s: Stückzahl im Blatt «%s» %s, im Zusammenbau %s. Übernommen: %s.", name, sh, src.Stk, dst.Stk, dst.Stk))
	} else if dst.Stk == "" {
		dst.Stk = src.Stk
	}
	str("Material", &dst.Mat, src.Mat)
	fl("Dicke", &dst.Dicke, src.Dicke)
	fl("Breite", &dst.Breite, src.Breite)
	fl("Länge", &dst.Laenge, src.Laenge)
	for _, x := range []struct {
		d *string
		s string
	}{{&dst.Bezug, src.Bezug}, {&dst.Idx, src.Idx}, {&dst.ArtNr, src.ArtNr}, {&dst.Anfr, src.Anfr}, {&dst.Lief, src.Lief}, {&dst.Plan, src.Plan}, {&dst.Tafel, src.Tafel}} {
		if *x.d == "" {
			*x.d = x.s
		}
	}
	if src.Bem != "" && !strings.Contains(dst.Bem, src.Bem) {
		dst.Bem = strings.TrimSpace(strings.Trim(dst.Bem+" · "+src.Bem, " ·"))
	}
	if dst.Ofl == "" { // Zusammenbau: fertige Oberfläche, Blech-Stahl: Zustand in der Fertigung (meist «Roh»)
		dst.Ofl = src.Ofl
	}
	if dst.KgM == nil {
		dst.KgM = src.KgM
	}
	if dst.Abw == nil {
		dst.Abw = src.Abw
	}
}

func readSLKopf(f *excelize.File, sh string, g grid, hr int, res *SLImport) {
	for r := 0; r < hr; r++ {
		for c := 0; c < 22; c++ {
			t := strings.TrimSpace(g.s(r, c))
			if d := taDate(f, sh, c, r); d != "" && res.Kopf["Datum"] == "" && c > 10 {
				res.Kopf["Datum"] = d
			}
			if !strings.HasSuffix(t, ":") || strings.HasPrefix(t, "Datum") {
				continue
			}
			k := strings.TrimSuffix(t, ":")
			for cc := c + 1; cc < c+5 && cc < 24; cc++ {
				s := strings.TrimSpace(g.s(r, cc))
				if s == "" || strings.HasSuffix(s, ":") {
					continue
				}
				if len(s) < 60 && !strings.Contains(s, "\n") && !strings.Contains(s, "BGR") && res.Kopf[k] == "" {
					res.Kopf[k] = s
				}
				break
			}
		}
	}
}

func readSLDaten(f *excelize.File, sh string, res *SLImport) {
	g, err := readSheet(f, sh)
	if err != nil {
		return
	}
	for r := 0; r < len(g); r++ {
		if m := strings.TrimSpace(g.s(r, 2)); m != "" {
			if d, ok := g.f(r, 3); ok && d > 0 && d < 30 {
				res.Material = append(res.Material, SLMaterial{Name: m, Dichte: d})
			}
		}
		if l, t := strings.TrimSpace(g.s(r, 5)), strings.TrimSpace(g.s(r, 6)); l != "" && t != "" && l != "Lager" {
			d, _ := g.f(r, 7)
			res.Lager = append(res.Lager, SLLager{Lager: l, Typ: t, Dicke: d, ArtNr: slNum(strings.TrimSpace(g.s(r, 9)))})
		}
	}
}

// Package importer liest Leistungsverzeichnisse und bestehende Excel-Kalkulationen ein.
package importer

import (
	"errors"
	"fmt"
	"io"
	"math"
	"regexp"
	"strconv"
	"strings"

	"fahrni/kalkulation/internal/store"

	"github.com/xuri/excelize/v2"
)

// grid ist ein Blatt als Zeilen mit Rohwerten (Formeln liefern den zuletzt berechneten Wert).
type grid [][]string

func readSheet(f *excelize.File, sheet string) (grid, error) {
	rows, err := f.GetRows(sheet, excelize.Options{RawCellValue: true})
	return grid(rows), err
}

func (g grid) s(r, c int) string { // r, c ab 0
	if r < 0 || r >= len(g) || c < 0 || c >= len(g[r]) {
		return ""
	}
	return strings.TrimSpace(g[r][c])
}

func (g grid) f(r, c int) (float64, bool) {
	v := g.s(r, c)
	if v == "" {
		return 0, false
	}
	x, err := strconv.ParseFloat(strings.ReplaceAll(strings.ReplaceAll(v, "'", ""), ",", "."), 64)
	return x, err == nil
}

func (g grid) n(r, c int) float64 { x, _ := g.f(r, c); return x }

func col(name string) int { // "A" → 0
	n, _ := excelize.ColumnNameToNumber(name)
	return n - 1
}

func fmtPos(x float64) string { return strconv.FormatFloat(math.Round(x*1000)/1000, 'f', 3, 64) }

var reHeader = map[string]*regexp.Regexp{
	"pos":   regexp.MustCompile(`(?i)^lv-?pos`),
	"typ":   regexp.MustCompile(`(?i)^typ`),
	"text":  regexp.MustCompile(`(?i)bezeichnung|beschrieb|text`),
	"b":     regexp.MustCompile(`(?i)^breite`),
	"h":     regexp.MustCompile(`(?i)^höhe|^hoehe`),
	"stk":   regexp.MustCompile(`(?i)^stk|^stück|^anzahl`),
	"menge": regexp.MustCompile(`(?i)^masse|^menge`),
	"einh":  regexp.MustCompile(`(?i)^einh`),
	"bem":   regexp.MustCompile(`(?i)^bemerk`),
}

// LVResult beschreibt das Ergebnis eines LV-Imports.
type LVResult struct {
	Positions []store.Position `json:"positions"`
	Typen     int              `json:"typen"`
	Titel     string           `json:"titel"`
}

// ParseLV liest ein LV im Excel-Format (Spalten LV-Pos., Typ-Nr, Kurz-Bezeichnung, Breite, Höhe, Stk., Masse, Einh., Bemerkungen).
func ParseLV(r io.Reader) (LVResult, error) {
	f, err := excelize.OpenReader(r)
	if err != nil {
		return LVResult{}, fmt.Errorf("Excel-Datei kann nicht gelesen werden: %w", err)
	}
	defer f.Close()
	var res LVResult
	for _, sh := range f.GetSheetList() {
		g, err := readSheet(f, sh)
		if err != nil {
			continue
		}
		hdr, cols := findHeader(g)
		if hdr < 0 {
			continue
		}
		for r := 0; r < hdr; r++ {
			if t := g.s(r, 0); t != "" && res.Titel == "" {
				res.Titel = t
			}
		}
		parseLVRows(g, hdr+1, cols, &res)
		if len(res.Positions) > 0 {
			return res, nil
		}
	}
	return res, errors.New("keine LV-Positionen gefunden: es fehlt eine Kopfzeile mit «LV-Pos.», «Breite», «Höhe», «Einh.»")
}

func findHeader(g grid) (int, map[string]int) {
	for r := 0; r < len(g) && r < 60; r++ {
		cols := map[string]int{}
		for c := range g[r] {
			v := g.s(r, c)
			for k, re := range reHeader {
				if _, done := cols[k]; !done && v != "" && re.MatchString(v) {
					cols[k] = c
					break
				}
			}
		}
		if _, ok := cols["pos"]; ok {
			if _, ok := cols["einh"]; ok {
				return r, cols
			}
		}
	}
	return -1, nil
}

func parseLVRows(g grid, start int, c map[string]int, res *LVResult) {
	get := func(r int, k string) string {
		if i, ok := c[k]; ok {
			return g.s(r, i)
		}
		return ""
	}
	num := func(r int, k string) (float64, bool) {
		if i, ok := c[k]; ok {
			return g.f(r, i)
		}
		return 0, false
	}
	textCol := c["text"]
	typCol := c["typ"]
	var grp, typ, typTitle string
	typen := map[string]bool{}
	for r := start; r < len(g); r++ {
		posS, typS, text := get(r, "pos"), g.s(r, typCol), g.s(r, textCol)
		einh := get(r, "einh")
		_, hasB := num(r, "b")
		if posS == "" && typS == "" && text == "" {
			continue
		}
		low := strings.ToLower(typS + " " + text)
		if strings.HasPrefix(low, "total") || strings.HasPrefix(low, "gesamttotal") || strings.HasPrefix(typS, "**") {
			continue
		}
		// Gruppentitel: Text in der Typ-Spalte ohne Bezeichnung, ohne Einheit
		if typS != "" && text == "" && einh == "" && !hasB {
			grp, typ, typTitle = typS, "", ""
			continue
		}
		// Typ-Kopf: Typ-Nr + Bezeichnung, ohne Masse/Einheit
		if text != "" && einh == "" && !hasB {
			typ, typTitle = typS, text
			continue
		}
		if einh == "" && !hasB {
			continue
		}
		pv, ok := g.f(r, c["pos"])
		if !ok {
			continue
		}
		p := store.Position{Pos: fmtPos(pv), Typ: typ, TypTitle: typTitle, Grp: grp, Text: text, Einh: einh, Ort: get(r, "bem"), TB: 1}
		if p.Typ == "" {
			p.Typ = typS
		}
		if p.Text == "" {
			p.Text = typTitle
		}
		if p.TypTitle == "" {
			p.TypTitle = p.Text
		}
		if b, ok := num(r, "b"); ok {
			p.B = &b
		}
		if h, ok := num(r, "h"); ok {
			p.H = &h
		}
		// Menge: bei m2-Positionen zählt die Stückzahl (Fläche ergibt sich aus B × H),
		// bei m1, kg, p usw. die Masse aus dem LV.
		st, hasStk := num(r, "stk")
		m, hasM := num(r, "menge")
		switch {
		case hasStk && (strings.EqualFold(einh, "m2") || strings.EqualFold(einh, "m²") || strings.HasPrefix(strings.ToLower(einh), "st")):
			p.Stk = st
		case hasM:
			p.Stk = m
		case hasStk:
			p.Stk = st
		}
		if p.Typ != "" {
			typen[p.Typ] = true
		}
		res.Positions = append(res.Positions, p)
	}
	res.Typen = len(typen)
}

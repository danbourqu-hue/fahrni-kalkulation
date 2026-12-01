package server

import (
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"

	"fahrni/kalkulation/internal/calc"
	"fahrni/kalkulation/internal/store"
)

// einkaufXLSX liefert für eine Materialgruppe (z. B. Glas) eine Excel-Liste:
// Blatt «Anfrage» ohne Preise für den Lieferanten, Blatt «Zielpreis intern» mit den kalkulierten Preisen.
func (s *Server) einkaufXLSX(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	g := strings.TrimSpace(r.URL.Query().Get("g"))
	t := strings.TrimSpace(r.URL.Query().Get("t"))
	if g == "" && t == "" {
		return bad("Produkt fehlt")
	}
	p, err := s.st.Project(id)
	if err != nil {
		return err
	}
	ps, err := s.st.Positions(id)
	if err != nil {
		return err
	}
	var want map[int64]bool
	if q := r.URL.Query().Get("ids"); q != "" {
		want = map[int64]bool{}
		for _, f := range strings.Split(q, ",") {
			if n, err := strconv.ParseInt(strings.TrimSpace(f), 10, 64); err == nil {
				want[n] = true
			}
		}
	}

	f := excelize.NewFile()
	defer f.Close()
	const sa, si = "Anfrage", "Zielpreis intern"
	f.SetSheetName("Sheet1", sa)
	f.NewSheet(si)
	bold, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}})
	head, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true, Color: "FFFFFF"}, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"001489"}}})
	num, _ := f.NewStyle(&excelize.Style{NumFmt: 4})
	qty, _ := f.NewStyle(&excelize.Style{CustomNumFmt: strPtr("#,##0.000")})

	prod := strings.TrimSpace(strings.Join(nonEmpty(g, quote(t)), " "))
	title := fmt.Sprintf("%s · %s", prod, strings.TrimSpace(p.KalkNr+" "+p.Name))
	cols := []string{"Pos.", "Typ", "Beschrieb", "Ort", "Stk.", "B m", "H m", "Bezeichnung", "Menge pro Stk.", "Menge total"}
	for _, sh := range []string{sa, si} {
		f.SetCellValue(sh, "A1", title)
		f.SetCellStyle(sh, "A1", "A1", bold)
		f.SetCellValue(sh, "A2", "Stand "+time.Now().Format("02.01.2006"))
		c := cols
		if sh == si {
			c = append(append([]string{}, cols...), "EP CHF", "Faktor", "Total CHF")
		}
		for i, h := range c {
			cell, _ := excelize.CoordinatesToCellName(i+1, 4)
			f.SetCellValue(sh, cell, h)
		}
		end, _ := excelize.CoordinatesToCellName(len(c), 4)
		f.SetCellStyle(sh, "A4", end, head)
		f.SetColWidth(sh, "C", "C", 40)
		f.SetColWidth(sh, "H", "H", 24)
		f.SetColWidth(sh, "I", "M", 14)
		f.SetPanes(sh, &excelize.Panes{Freeze: true, YSplit: 4, TopLeftCell: "A5", ActivePane: "bottomLeft"})
	}
	row := 5
	var sumQ, sumCHF float64
	names := map[string]bool{}
	for _, x := range ps {
		if want != nil && !want[x.ID] {
			continue
		}
		for _, l := range x.Lines {
			if !calc.MatchLine(l, g, t) {
				continue
			}
			tot := l.Total(x.B, x.H)
			if tot == 0 && l.Qty(x.B, x.H) == 0 {
				continue
			}
			q := l.Qty(x.B, x.H)
			vals := []any{x.Pos, x.Typ, x.Text, x.Ort, x.Stk, fp(x.B), fp(x.H), l.Text, q, q * x.Stk}
			for _, sh := range []string{sa, si} {
				v := vals
				if sh == si {
					v = append(append([]any{}, vals...), l.EP, l.Faktor, tot*x.Stk)
				}
				cell, _ := excelize.CoordinatesToCellName(1, row)
				f.SetSheetRow(sh, cell, &v)
				a, _ := excelize.CoordinatesToCellName(9, row)
				b, _ := excelize.CoordinatesToCellName(10, row)
				f.SetCellStyle(sh, a, b, qty)
			}
			f.SetCellStyle(si, fmt.Sprintf("K%d", row), fmt.Sprintf("K%d", row), num)
			f.SetCellStyle(si, fmt.Sprintf("M%d", row), fmt.Sprintf("M%d", row), num)
			names[l.Text] = true
			sumQ += q * x.Stk
			sumCHF += tot * x.Stk
			row++
		}
	}
	for _, sh := range []string{sa, si} {
		f.SetCellValue(sh, fmt.Sprintf("H%d", row+1), "Total")
		f.SetCellFormula(sh, fmt.Sprintf("J%d", row+1), fmt.Sprintf("SUM(J5:J%d)", max(row-1, 5)))
		f.SetCellStyle(sh, fmt.Sprintf("H%d", row+1), fmt.Sprintf("J%d", row+1), bold)
	}
	f.SetCellFormula(si, fmt.Sprintf("M%d", row+1), fmt.Sprintf("SUM(M5:M%d)", max(row-1, 5)))
	f.SetCellStyle(si, fmt.Sprintf("M%d", row+1), fmt.Sprintf("M%d", row+1), bold)
	if sumQ > 0 && len(names) == 1 { // Durchschnitt nur bei einer einzigen Bezeichnung sinnvoll (gleiche Einheit)
		f.SetCellValue(si, fmt.Sprintf("H%d", row+2), "Ø CHF pro Mengeneinheit")
		f.SetCellValue(si, fmt.Sprintf("M%d", row+2), sumCHF/sumQ)
		f.SetCellStyle(si, fmt.Sprintf("M%d", row+2), fmt.Sprintf("M%d", row+2), num)
	}
	f.SetCellValue(si, "A3", "Intern: Zielpreis Einkauf = kalkulierte Kosten (Menge × EP × Faktor). Dieses Blatt nicht an Lieferanten senden.")
	f.SetCellValue(sa, "A3", "Bitte Preise pro Position offerieren.")
	f.SetActiveSheet(0)

	name := fmt.Sprintf("Einkauf %s %s.xlsx", strings.Trim(strings.NewReplacer("«", "", "»", "").Replace(prod), " "), p.KalkNr)
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(strings.ReplaceAll(name, "/", "-")))
	return f.Write(w)
}

func fp(v *float64) any {
	if v == nil {
		return ""
	}
	return *v
}

func strPtr(s string) *string { return &s }

func quote(t string) string {
	if t == "" {
		return ""
	}
	return "«" + t + "»"
}

func nonEmpty(xs ...string) []string {
	var out []string
	for _, x := range xs {
		if x != "" {
			out = append(out, x)
		}
	}
	return out
}

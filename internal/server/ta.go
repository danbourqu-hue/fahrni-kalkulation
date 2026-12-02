package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"

	"fahrni/kalkulation/internal/importer"
	"fahrni/kalkulation/internal/store"
)

// TA-Struktur: Baugruppen und Teilabschnitte eines Projekts. Die Oberfläche rechnet Mengen,
// Stunden und Termine aus den Positionen; gespeichert wird nur, was der PL eingibt.

type taIn struct {
	Version int64           `json:"version"`
	Data    json.RawMessage `json:"data"`
}

func (s *Server) getTA(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	t, err := s.st.TAStruct(id)
	if err != nil {
		return err
	}
	return writeJSON(w, t)
}

func (s *Server) putTA(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in taIn
	if err := readJSON(r, &in); err != nil {
		return err
	}
	if len(in.Data) == 0 || !json.Valid(in.Data) || in.Data[0] != '{' {
		return bad("TA-Struktur unvollständig")
	}
	t, err := s.st.SaveTAStruct(id, in.Version, in.Data, u)
	if err != nil {
		return err
	}
	return writeJSON(w, t)
}

// importTA liest eine TA-Struktur aus Excel und gibt sie zurück; gespeichert wird erst in der Oberfläche.
func (s *Server) importTA(w http.ResponseWriter, r *http.Request, u store.User) error {
	f, name, err := uploadFile(r)
	if err != nil {
		return err
	}
	defer f.Close()
	res, err := importer.ParseTA(f)
	if err != nil {
		return bad(err.Error())
	}
	id, _ := pathID(r)
	s.st.Audit(u.ID, id, "ta", id, "eingelesen", "TA-Struktur aus "+name)
	return writeJSON(w, res)
}

// taCell ist eine Zelle des Excel-Exports: t = s (Text), n (Zahl), d (Datum JJJJ-MM-TT), k (KW).
type taCell struct {
	V   any    `json:"v"`
	T   string `json:"t"`
	Ovr bool   `json:"ovr,omitempty"`
	Bg  string `json:"bg,omitempty"`
}

type taRow struct {
	Art   string   `json:"art"` // g = Baugruppe, t = Teilabschnitt, s = Summe, k = Kontrolle
	Cells []taCell `json:"cells"`
}

type taExport struct {
	Datei string      `json:"datei"`
	Blatt string      `json:"blatt"`
	Titel string      `json:"titel"`
	Kopf  [][2]string `json:"kopf"`
	Cols  []string    `json:"cols"`
	Rows  []taRow     `json:"rows"`
}

// taXLSX schreibt die Tabelle, wie sie die Oberfläche anzeigt, als Excel-Datei.
func (s *Server) taXLSX(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	p, err := s.st.Project(id)
	if err != nil {
		return err
	}
	var in taExport
	if err := readJSON(r, &in); err != nil {
		return err
	}
	f := excelize.NewFile()
	defer f.Close()
	sh := "TA-Struktur"
	if b := strings.TrimSpace(in.Blatt); b != "" && len(b) <= 31 && !strings.ContainsAny(b, `[]:*?/\`) {
		sh = b
	}
	f.SetSheetName("Sheet1", sh)
	bold, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}})
	title, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true, Size: 14}})
	head, _ := f.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true, Color: "FFFFFF"}, Fill: excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"33373D"}},
		Alignment: &excelize.Alignment{WrapText: true, Vertical: "center"}})
	styles := map[string]int{}
	style := func(c taCell, art string) int {
		key := c.T + "|" + art + "|" + c.Bg + fmt.Sprint(c.Ovr)
		if id, ok := styles[key]; ok {
			return id
		}
		st := &excelize.Style{Alignment: &excelize.Alignment{WrapText: c.T == "s", Vertical: "top"}}
		switch c.T {
		case "n":
			st.CustomNumFmt = strPtr("#,##0")
		case "d":
			st.CustomNumFmt = strPtr("dd.mm.yyyy")
		}
		if art == "g" || art == "s" || art == "k" {
			st.Font = &excelize.Font{Bold: true}
		}
		if art == "g" {
			st.Fill = excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"E6E8EB"}}
		}
		if c.Bg != "" {
			st.Fill = excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{strings.TrimPrefix(c.Bg, "#")}}
		}
		if c.Ovr {
			st.Fill = excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{"FFF3B0"}}
		}
		id, _ := f.NewStyle(st)
		styles[key] = id
		return id
	}
	t := in.Titel
	if t == "" {
		t = "TA-Struktur " + strings.TrimSpace(p.KalkNr+" "+p.Name)
	}
	f.SetCellValue(sh, "A1", t)
	f.SetCellStyle(sh, "A1", "A1", title)
	row := 2
	for _, kv := range in.Kopf {
		f.SetCellValue(sh, fmt.Sprintf("A%d", row), kv[0])
		f.SetCellValue(sh, fmt.Sprintf("B%d", row), kv[1])
		f.SetCellStyle(sh, fmt.Sprintf("A%d", row), fmt.Sprintf("A%d", row), bold)
		row++
	}
	row++
	for i, c := range in.Cols {
		cell, _ := excelize.CoordinatesToCellName(i+1, row)
		f.SetCellValue(sh, cell, c)
		f.SetCellStyle(sh, cell, cell, head)
	}
	f.SetRowHeight(sh, row, 30)
	f.SetPanes(sh, &excelize.Panes{Freeze: true, YSplit: row, TopLeftCell: fmt.Sprintf("A%d", row+1), ActivePane: "bottomLeft"})
	row++
	for _, rw := range in.Rows {
		for i, c := range rw.Cells {
			cell, _ := excelize.CoordinatesToCellName(i+1, row)
			switch c.T {
			case "d":
				if s, ok := c.V.(string); ok && s != "" {
					if d, err := time.Parse("2006-01-02", s); err == nil {
						f.SetCellValue(sh, cell, d)
					}
				}
			case "n", "k":
				if x, ok := c.V.(float64); ok {
					f.SetCellValue(sh, cell, x)
				}
			default:
				if c.V != nil {
					f.SetCellValue(sh, cell, fmt.Sprint(c.V))
				}
			}
			f.SetCellStyle(sh, cell, cell, style(c, rw.Art))
		}
		row++
	}
	for i := range in.Cols {
		name, _ := excelize.ColumnNumberToName(i + 1)
		wd := 11.0
		switch i {
		case 0:
			wd = 9
		case 1:
			wd = 34
		case 3:
			wd = 22
		}
		if strings.HasPrefix(in.Cols[i], "KW") {
			wd = 5
		}
		if strings.HasPrefix(in.Cols[i], "Bemerk") {
			wd = 36
		}
		f.SetColWidth(sh, name, name, wd)
	}
	f.SetPageLayout(sh, &excelize.PageLayoutOptions{Size: intPtr(8), Orientation: strPtr("landscape"), FitToWidth: intPtr(1), FitToHeight: intPtr(0)})
	name := "TA-Struktur " + strings.TrimSpace(p.KalkNr+" "+p.Name) + ".xlsx"
	if d := strings.TrimSpace(in.Datei); d != "" && len(d) < 120 {
		name = d + ".xlsx"
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(strings.ReplaceAll(name, "/", "-")))
	return f.Write(w)
}

func intPtr(i int) *int { return &i }

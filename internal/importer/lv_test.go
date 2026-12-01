package importer

import (
	"bytes"
	"testing"

	"github.com/xuri/excelize/v2"
)

// Synthetisches LV im Aufbau eines Kunden-LVs (ohne echte Projektdaten).
func TestParseLV(t *testing.T) {
	f := excelize.NewFile()
	sh := f.GetSheetName(0)
	rows := [][]any{
		{"Musterbau Testhausen"},
		{},
		{"LV-Pos.", "Typ-Nr", "Kurz-Bezeichnung", nil, "Breite", "Höhe", "Stk.", nil, "Masse", "Einh.", nil, "EP/Einh.", "GP", "Bemerkungen"},
		{552, "Fensterelemente, Beschrieb gemäss Pos. 542"},
		{"552.1.1", "FER-01", "Fensterelemente 3-feldrig"},
		{552.101, "FER-01", "2 Felder fest / 1 Lüftungsklappe", nil, 2.5, 2, 3, nil, 15, "m2", nil, 0, 0, "Haus A, Fassade West"},
		{552.102, "FER-01", "2 Felder fest / 1 Lüftungsklappe", nil, 2.5, 2.2, 1, nil, 5.5, "m2", nil, 0, 0, "Haus B, Fassade Ost"},
		{"552.2.1", "ZU-01", "Abdichtung"},
		{552.103, "ZU-01", "Folienanschluss", nil, "-", 0.78, 100, nil, 78, "m1", nil, 0, 0, "Alle Häuser"},
		{nil, "Total Pos. 552"},
	}
	for i, r := range rows {
		cell, _ := excelize.CoordinatesToCellName(1, i+1)
		f.SetSheetRow(sh, cell, &r)
	}
	var buf bytes.Buffer
	f.Write(&buf)
	res, err := ParseLV(&buf)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Positions) != 3 || res.Typen != 2 {
		t.Fatalf("erwartet 3 Positionen in 2 Typen, erhalten %d/%d: %+v", len(res.Positions), res.Typen, res.Positions)
	}
	p := res.Positions[0]
	if p.Pos != "552.101" || p.Typ != "FER-01" || p.TypTitle != "Fensterelemente 3-feldrig" || p.Stk != 3 || *p.B != 2.5 || p.Ort != "Haus A, Fassade West" {
		t.Errorf("Position 1 falsch: %+v", p)
	}
	if q := res.Positions[2]; q.Stk != 78 || q.Einh != "m1" || q.B != nil {
		t.Errorf("m1-Position soll Masse als Menge nehmen: %+v", q)
	}
}

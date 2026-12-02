package importer

import (
	"bytes"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"
)

func TestParseTA(t *testing.T) {
	f := excelize.NewFile()
	sh := "Sheet1"
	set := func(c string, v any) { f.SetCellValue(sh, c, v) }
	set("A1", "Projektname:  Demo")
	set("U11", "QM")
	set("V11", "Bemerkungen")
	for c, v := range map[string]string{"A12": "BGR  TA", "B12": "Bauteil", "C12": "Menge", "D12": "LV Position", "E12": "Verantwortlich",
		"F12": "TB", "G12": "Presswerk ", "H12": "Metallbau", "I12": "TB Start", "K12": "TB Ende", "M12": "Produktion\nStart",
		"O12": "Produktion\nEnde", "Q12": "Montage\nStart", "S12": "Montage\nEnde", "U12": "Risikobeurteilung"} {
		set(c, v)
	}
	set("A13", "BGR A")
	set("B13", "Fensterfassade")
	set("A14", "A010")
	set("B14", "Elemente")
	set("C14", "12 Stk")
	set("D14", 552.13)
	set("E14", "ABC")
	set("F14", 40)
	set("G14", 2)
	set("H14", 80)
	set("S14", time.Date(2027, 5, 31, 0, 0, 0, 0, time.UTC))
	set("U14", "B")
	set("V14", "knapp")
	set("B16", "Gesamtbutget")
	set("F16", 100)
	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		t.Fatal(err)
	}
	r, err := ParseTA(&buf)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Gruppen) != 1 || len(r.Gruppen[0].Items) != 1 {
		t.Fatalf("Gruppen: %+v", r.Gruppen)
	}
	it := r.Gruppen[0].Items[0]
	if it.Code != "A010" || it.LV != "552.130" || it.Std["fab"] != 80 || it.Termin["me"] != "2027-05-31" || it.Risk != "B" || it.Bem != "knapp" || it.Resp != "ABC" {
		t.Fatalf("Item: %+v", it)
	}
	if r.Budget["tb"] != 100 || r.Kopf["Projektname"] != "Demo" {
		t.Fatalf("Kopf/Budget: %+v %+v", r.Kopf, r.Budget)
	}
}

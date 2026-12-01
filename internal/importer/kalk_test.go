package importer

import "testing"

import "github.com/xuri/excelize/v2"

// Handeingaben in Budget-Formeln werden als Zuschlag bzw. Abzug erkannt (synthetische Datei).
func TestBudgetOverrides(t *testing.T) {
	f := excelize.NewFile()
	f.NewSheet("Budget")
	f.SetCellValue("Budget", "A22", "Netto exkl. MWST")
	f.SetCellFormula("Budget", "G22", "G20-G21-300")
	f.SetCellValue("Budget", "A34", "./. 30400 Systemprofile")
	f.SetCellValue("Budget", "D34", "Werkzeug")
	f.SetCellFormula("Budget", "G34", "Total_Material_4+28300")
	f.SetCellFormula("Budget", "G21", "=ROUND((G20*B21%)/0.05,0)*0.05")
	f.SetCellFormula("Budget", "G48", "=+Budget_Betrag*0.8%")
	zs, abzug, note := budgetOverrides(f)
	if abzug != 300 || note == "" {
		t.Errorf("Abzug: %v %q", abzug, note)
	}
	if len(zs) != 1 || zs[0].CHF != 28300 || zs[0].Text != "30400 Systemprofile" {
		t.Errorf("Zuschläge: %+v", zs)
	}
}

func TestInRoundAbzug(t *testing.T) {
	m := reInRound.FindStringSubmatch("ROUND((G20*B21%+300)/0.05,0)*0.05")
	if m == nil || m[1] != "+" || m[2] != "300" {
		t.Fatalf("nicht erkannt: %v", m)
	}
	if reInRound.FindStringSubmatch("ROUND((G20*B21%)/0.05,0)*0.05") != nil {
		t.Fatal("Standardformel fälschlich erkannt")
	}
}

func TestFactorFormel(t *testing.T) {
	for _, c := range []struct {
		in string
		ok bool
	}{{"Total_Oberfläche_3/100*99", true}, {"Total_Glas*0.98", true}, {"+Budget_Betrag*0.8%", false}, {"Total_Material_4+35400", false}} {
		if got := reFactor.MatchString(c.in); got != c.ok {
			t.Errorf("%q: %v, erwartet %v", c.in, got, c.ok)
		}
	}
}

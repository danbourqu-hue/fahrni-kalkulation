package importer

import (
	"fmt"
	"math"
	"regexp"
	"strings"

	"github.com/xuri/excelize/v2"
)

// ExcelRef hält die Resultate, die in der eingelesenen Excel-Kalkulation stehen.
// Die App vergleicht sie im Prüfbericht mit ihren eigenen, laufend gerechneten Zahlen.
type ExcelRef struct {
	Datei      string             `json:"datei"`
	Werte      map[string]float64 `json:"werte"`   // brutto, rabatt, skonto, bauabzug, netto, mwst, inkl, material, direkt, db_chf, db_pct
	Prozent    map[string]float64 `json:"prozent"` // rabatt, skonto, bauabzug, mwst in %
	Konten     []ExcelKonto       `json:"konten"`
	Stunden    []ExcelStunden     `json:"stunden"`
	Positionen int                `json:"positionen"`
	DeviBrutto float64            `json:"devi_brutto"` // Summe G-Preis der übernommenen Devi-Zeilen
	Hinweise   []Hinweis          `json:"hinweise"`
}

// ExcelKonto ist eine Zeile der Kostenzusammenstellung im Blatt «Budget».
type ExcelKonto struct {
	Zeile  int     `json:"zeile"`
	Konto  string  `json:"konto"`  // Kontonummer, z. B. 30100
	Label  string  `json:"label"`  // Text aus Spalte A
	Gruppe string  `json:"gruppe"` // Materialgruppe der App, «=transport» bzw. «=finanz» für die Sonderkonten
	CHF    float64 `json:"chf"`
	Bem    string  `json:"bem,omitempty"`
}

// ExcelStunden ist eine Zeile der Arbeitsstunden im Blatt «Budget».
type ExcelStunden struct {
	Zeile  int     `json:"zeile"`
	Key    string  `json:"key"` // fab, blech, tb, glas, mon
	Label  string  `json:"label"`
	Std    float64 `json:"std"`
	Ansatz float64 `json:"ansatz"`
	CHF    float64 `json:"chf"`
}

// Hinweis ist eine Auffälligkeit beim Einlesen, die eine Differenz erklären kann.
type Hinweis struct {
	Art   string  `json:"art"` // warn = kann Zahlen verändern, info = zur Kenntnis
	Thema string  `json:"thema"`
	Text  string  `json:"text"`
	Zelle string  `json:"zelle,omitempty"`
	Pos   string  `json:"pos,omitempty"`
	CHF   float64 `json:"chf,omitempty"`
}

var kontoGruppe = map[string]string{
	"30100": "Stangenmaterial / Profile", "30050": "Leichtmetallbleche", "30000": "Stahl-/CNS-Bleche",
	"30400": "Systemprofile Fenster/Türen", "30420": "Pfosten-Riegel", "32002": "Befestigungsmaterial",
	"32004": "Beschläge / Hilfsmaterial", "30710": "Elementfassade", "33200": "Oberfläche", "33210": "Verzinken",
	"30620": "Fremdbauteile", "30200": "Glas", "32042": "Folien/Fugen/Iso", "30600": "Sonnenschutz",
	"30610": "Autom. Türen", "33030": "Fremdmontage", "36150": "=transport", "36900": "=finanz",
}

// Standardformeln im Blatt «Budget» (Vorlage Kalkulation_Fenster). Abweichungen kommen in den Prüfbericht.
var budgetStd = map[string]string{
	"G16": "=Total_brutto", "G17": "=ROUND((G16*B17%)/0.05,0)*0.05", "G18": "=G16-G17", "G19": "=ROUND((G18*B19%)/0.05,0)*0.05",
	"G20": "=G18-G19", "G21": "=ROUND((G20*B21%)/0.05,0)*0.05", "G22": "=G20-G21", "G23": "=ROUND((G22*B23%)/0.05,0)*0.05", "G24": "=G22+G23",
	"G31": "=Total_Material_Allhemein", "G32": "=Total_Material_2", "G33": "=Total_Material_3", "G34": "=Total_Material_4",
	"G35": "=Total_Material_5", "G36": "=Total_Material_6", "G37": "=Total_material_7", "G38": "=Total_Sandwiche",
	"G39": "=Total_Oberfläche", "G40": "=Total_Oberfläche_2", "G41": "=Total_Oberfläche_3", "G42": "=Total_Glas",
	"G43": "=Total_Fugen", "G44": "=Total_Storen", "G45": "=Total_Türen", "G46": "=Total_ext_mon", "G47": "=Total_trans",
	"G48": "=Budget_Betrag*0.8%", "G49": "=Total_Diverses_2", "G50": "=Total_Diverses", "G51": "=Total_Diverses_3",
	"G52": "=SUM(G31:G51)", "C54": "=INDEX(C93:C94,Auftrags_Typ)", "E54": "=INDEX(E93:E94,Auftrags_Typ)",
	"C55": "=INDEX(C96:C97,Auftrags_Typ)", "E55": "=INDEX(E96:E97,Auftrags_Typ)", "C57": "=E57/Ansatz_Tb_in_fr", "E57": "=A89+B89+C89",
	"C59": "=IF(Auftrags_Typ=1,C94,C93)", "E59": "=IF(Auftrags_Typ=1,E94,E93)", "C60": "=IF(Auftrags_Typ=1,C97,C96)", "E60": "=IF(Auftrags_Typ=1,E97,E96)",
	"G63": "=G61", "G65": "=G29-G63",
}

var reKonto = regexp.MustCompile(`\b(3\d{4})\b`)

func normFx(s string) string {
	s = strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(s), " ", ""))
	s = strings.TrimPrefix(s, "=")
	return strings.TrimPrefix(s, "+")
}

// readExcelRef liest die Resultate aus dem Blatt «Budget» und prüft dessen Formeln.
func readExcelRef(f *excelize.File) *ExcelRef {
	b, err := readSheet(f, "Budget")
	if err != nil {
		return nil
	}
	ref := &ExcelRef{Werte: map[string]float64{}, Prozent: map[string]float64{}, Konten: []ExcelKonto{}, Stunden: []ExcelStunden{}, Hinweise: []Hinweis{}}
	g := func(row int, c string) float64 { return b.n(row-1, col(c)) }
	for k, row := range map[string]int{"brutto": 16, "rabatt": 17, "skonto": 19, "zt1": 18, "zt2": 20, "bauabzug": 21, "netto": 22, "mwst": 23, "inkl": 24, "material": 52, "direkt": 63, "db_chf": 65} {
		ref.Werte[k] = g(row, "G")
	}
	ref.Werte["db_pct"] = g(65, "H")
	for k, row := range map[string]int{"rabatt": 17, "skonto": 19, "bauabzug": 21, "mwst": 23} {
		ref.Prozent[k] = g(row, "B")
	}
	for row := 31; row <= 51; row++ {
		label := strings.TrimSpace(b.s(row-1, col("A")))
		if label == "" {
			continue
		}
		k := ExcelKonto{Zeile: row, Label: strings.TrimSpace(strings.TrimLeft(label, "./ ")), CHF: g(row, "G"),
			Bem: strings.TrimSpace(strings.Join([]string{b.s(row-1, col("C")), b.s(row-1, col("D")), b.s(row-1, col("E"))}, " "))}
		if m := reKonto.FindStringSubmatch(label); m != nil {
			k.Konto, k.Gruppe = m[1], kontoGruppe[m[1]]
		} else if strings.Contains(strings.ToLower(label), "divers") {
			k.Gruppe = "Diverses"
		}
		ref.Konten = append(ref.Konten, k)
	}
	for _, s := range []struct {
		row      int
		key, txt string
	}{{54, "fab", "Metallbau"}, {55, "blech", "Presswerk"}, {57, "tb", "TB/AVOR"}, {59, "glas", "Glaseinsatz"}, {60, "mon", "Montage"}} {
		ref.Stunden = append(ref.Stunden, ExcelStunden{Zeile: s.row, Key: s.key, Label: s.txt, Std: g(s.row, "C"), Ansatz: g(s.row, "D"), CHF: g(s.row, "E")})
	}
	// Formeln, die von der Vorlage abweichen, und von Hand eingetippte Zahlen
	cells := make([]string, 0, len(budgetStd))
	for c := range budgetStd {
		cells = append(cells, c)
	}
	sortCells(cells)
	for _, cell := range cells {
		std := budgetStd[cell]
		c, r, _ := excelize.CellNameToCoordinates(cell)
		v := b.n(r-1, c-1)
		fx := formula(f, "Budget", cell)
		lbl := budgetLabel(b, r)
		switch {
		case fx == "" && v != 0:
			ref.Hinweise = append(ref.Hinweise, Hinweis{Art: "warn", Thema: "Budget", Zelle: "Budget!" + cell, CHF: v,
				Text: fmt.Sprintf("%s: Zahl von Hand eingetragen statt Formel (%s). Die App rechnet diesen Wert aus den Positionen.", lbl, fmtCHF(v))})
		case fx != "" && normFx(fx) != normFx(std):
			ref.Hinweise = append(ref.Hinweise, Hinweis{Art: "warn", Thema: "Budget", Zelle: "Budget!" + cell, CHF: v,
				Text: fmt.Sprintf("%s: Formel geändert, «=%s» statt «%s».", lbl, strings.TrimPrefix(fx, "="), std)})
		}
	}
	return ref
}

func budgetLabel(b grid, row int) string {
	l := strings.TrimSpace(strings.TrimLeft(b.s(row-1, col("A")), "./ "))
	if l == "" {
		l = fmt.Sprintf("Zeile %d", row)
	}
	return l
}

func sortCells(cs []string) {
	key := func(c string) int { x, y, _ := excelize.CellNameToCoordinates(c); return y*100 + x }
	for i := 1; i < len(cs); i++ {
		for j := i; j > 0 && key(cs[j]) < key(cs[j-1]); j-- {
			cs[j], cs[j-1] = cs[j-1], cs[j]
		}
	}
}

func fmtCHF(v float64) string {
	neg := v < 0
	v = math.Abs(v)
	s := fmt.Sprintf("%.2f", v)
	ip, dp := s[:len(s)-3], s[len(s)-2:]
	var out []byte
	for i, ch := range ip {
		if i > 0 && (len(ip)-i)%3 == 0 {
			out = append(out, '\'')
		}
		out = append(out, byte(ch))
	}
	r := "CHF " + string(out) + "." + dp
	if neg {
		r = "−" + r
	}
	return r
}

// Package calc enthält die Rechenlogik der Fahrni-Kalkulation.
// Sie bildet die Formeln der Excel-Blätter «Kalkulation», «Devi» und «Budget» nach.
package calc

import "math"

// Line ist eine Material- oder Fremdleistungszeile: Menge × EP × Faktor.
type Line struct {
	Gruppe string  `json:"g"`
	Text   string  `json:"t"`
	Menge  float64 `json:"m"`
	EP     float64 `json:"ep"`
	Faktor float64 `json:"f"`
}

// Labor ist eine Arbeitszeile: Stück × Stunden + Stück × Minuten / 60.
type Labor struct {
	Bereich string  `json:"k"` // blech, fab, mon, glas
	Text    string  `json:"t"`
	Stk     float64 `json:"stk"`
	Std     float64 `json:"std"`
	Stk2    float64 `json:"stk2"`
	Min     float64 `json:"min"`
}

func (l Labor) Hours() float64 { return l.Stk*l.Std + l.Stk2*l.Min/60 }
func (l Line) Total() float64  { return l.Menge * l.EP * l.Faktor }

// Settings sind die Ansätze (Blatt «Ansätze») und Konditionen (Blatt «Budget»).
type Settings struct {
	Rates         map[string]float64 `json:"rates"` // blech, fab, mon, glas, tb (CHF/h)
	TB            map[string]float64 `json:"tb"`    // "1","2","3" → %
	Transport     float64            `json:"transport"`
	DB            float64            `json:"db"`
	Rabatt        float64            `json:"rabatt"`
	Skonto        float64            `json:"skonto"`
	Bauabzug      float64            `json:"bauabzug"`
	Pauschalabzug float64            `json:"pauschalabzug"`
	MWST          float64            `json:"mwst"`
	Finanz        float64            `json:"finanz"`
	Zuschlaege    []Zuschlag         `json:"zuschlaege"`
}

type Zuschlag struct {
	Text string  `json:"t"`
	CHF  float64 `json:"v"`
}

// DefaultSettings entspricht den Werten im Blatt «Ansätze» (Stand 2025).
func DefaultSettings() Settings {
	return Settings{
		Rates:     map[string]float64{"blech": 75, "fab": 75, "mon": 70, "glas": 70, "tb": 90},
		TB:        map[string]float64{"1": 12, "2": 6, "3": 3},
		Transport: 3.5, DB: 16.7, Rabatt: 0, Skonto: 0, Bauabzug: 0, Pauschalabzug: 0,
		MWST: 8.1, Finanz: 0.8,
	}
}

// Position ist eine LV-Position mit ihrer Kalkulation.
type Position struct {
	Stk      float64  `json:"stk"`
	B        *float64 `json:"b"`
	H        *float64 `json:"h"`
	TB       int      `json:"tb"`
	Pauschal *float64 `json:"pauschal"` // fixer Nettopreis ohne Zuschläge
	Lines    []Line   `json:"lines"`
	Labor    []Labor  `json:"labor"`
}

var Bereiche = []string{"blech", "fab", "mon", "glas"}

type Result struct {
	Material   float64            `json:"material"`
	Hours      map[string]float64 `json:"hours"`
	Arbeit     float64            `json:"arbeit"`
	HK         float64            `json:"hk"`
	Transport  float64            `json:"transport"`
	TB         float64            `json:"tb"`
	Selbstk    float64            `json:"selbstkosten"`
	DB         float64            `json:"db"`
	EP         float64            `json:"ep"`
	GP         float64            `json:"gp"`
	Flaeche    float64            `json:"flaeche"`
	FlaecheTot float64            `json:"flaeche_total"`
}

// Calc rechnet eine Position wie Blatt «Devi», Spalten AN–AU.
func Calc(p Position, s Settings) Result {
	r := Result{Hours: map[string]float64{}}
	for _, l := range p.Lines {
		r.Material += l.Total()
	}
	for _, l := range p.Labor {
		r.Hours[l.Bereich] += l.Hours()
	}
	for k, h := range r.Hours {
		r.Arbeit += h * s.Rates[k]
	}
	r.HK = r.Material + r.Arbeit
	if p.Pauschal != nil {
		r.Selbstk = r.HK
		r.EP = *p.Pauschal
	} else {
		r.Transport = r.HK * s.Transport / 100
		r.TB = r.HK * s.TB[itoa(p.TB)] / 100
		r.Selbstk = r.HK + r.Transport + r.TB
		r.DB = r.Selbstk * s.DB / 100
		r.EP = excelRound(r.Selbstk + r.DB)
	}
	r.GP = r.EP * p.Stk
	if p.B != nil && p.H != nil {
		r.Flaeche = *p.B * *p.H
		r.FlaecheTot = r.Flaeche * p.Stk
	}
	return r
}

func itoa(i int) string {
	if i < 1 || i > 3 {
		return "1"
	}
	return string(rune('0' + i))
}

// excelRound rundet wie Excel ROUND(x;0): kaufmännisch, weg von null.
func excelRound(x float64) float64 {
	return math.Round(x)
}

// round5 rundet auf 5 Rappen wie im Blatt «Budget».
func round5(x float64) float64 { return math.Round(x/0.05) * 0.05 }

// Totals entspricht dem Blatt «Budget».
type Totals struct {
	Brutto        float64            `json:"brutto"`
	Rabatt        float64            `json:"rabatt"`
	Skonto        float64            `json:"skonto"`
	Bauabzug      float64            `json:"bauabzug"`
	Pauschalabzug float64            `json:"pauschalabzug"`
	Netto         float64            `json:"netto"`
	MWST          float64            `json:"mwst"`
	Inkl          float64            `json:"inkl"`
	Flaeche       float64            `json:"flaeche"`
	Stueck        float64            `json:"stueck"`
	ByGroup       map[string]float64 `json:"by_group"`
	Zuschlaege    float64            `json:"zuschlaege"`
	Hours         map[string]float64 `json:"hours"`
	ArbeitCHF     map[string]float64 `json:"arbeit_chf"`
	Transport     float64            `json:"transport"`
	TB            float64            `json:"tb"`
	Finanz        float64            `json:"finanz"`
	Direkt        float64            `json:"direkt"`
	DBCHF         float64            `json:"db_chf"`
	DBPct         float64            `json:"db_pct"`
}

func Sum(ps []Position, s Settings) Totals {
	t := Totals{ByGroup: map[string]float64{}, Hours: map[string]float64{}, ArbeitCHF: map[string]float64{}}
	for _, p := range ps {
		r := Calc(p, s)
		t.Brutto += r.GP
		t.Flaeche += r.FlaecheTot
		t.Stueck += p.Stk
		t.Transport += r.Transport * p.Stk
		t.TB += r.TB * p.Stk
		for _, l := range p.Lines {
			t.ByGroup[l.Gruppe] += l.Total() * p.Stk
		}
		for k, h := range r.Hours {
			t.Hours[k] += h * p.Stk
		}
	}
	t.Rabatt = round5(t.Brutto * s.Rabatt / 100)
	z1 := t.Brutto - t.Rabatt
	t.Skonto = round5(z1 * s.Skonto / 100)
	z2 := z1 - t.Skonto
	t.Bauabzug = round5(z2 * s.Bauabzug / 100)
	t.Pauschalabzug = s.Pauschalabzug
	t.Netto = z2 - t.Bauabzug - s.Pauschalabzug
	t.MWST = round5(t.Netto * s.MWST / 100)
	t.Inkl = t.Netto + t.MWST
	for _, z := range s.Zuschlaege {
		t.Zuschlaege += z.CHF
	}
	t.Finanz = t.Netto * s.Finanz / 100
	t.Direkt = t.Zuschlaege + t.Transport + t.Finanz + t.TB
	for _, v := range t.ByGroup {
		t.Direkt += v
	}
	for k, h := range t.Hours {
		t.ArbeitCHF[k] = h * s.Rates[k]
		t.Direkt += t.ArbeitCHF[k]
	}
	t.DBCHF = t.Netto - t.Direkt
	if t.Netto != 0 {
		t.DBPct = t.DBCHF / t.Netto * 100
	}
	return t
}

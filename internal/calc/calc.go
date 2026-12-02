// Package calc enthält die Rechenlogik der Fahrni-Kalkulation.
// Sie bildet die Formeln der Excel-Blätter «Kalkulation», «Devi» und «Budget» nach.
package calc

import (
	"math"
	"strings"
)

// Override ist ein von Hand eingesetzter Wert anstelle des berechneten.
// Der berechnete Wert bleibt erhalten und wird daneben angezeigt.
type Override struct {
	V    float64 `json:"v"`
	By   string  `json:"by,omitempty"`
	At   string  `json:"at,omitempty"`
	Note string  `json:"note,omitempty"`
}

// Line ist eine Material- oder Fremdleistungszeile: Menge × EP × Faktor.
type Line struct {
	Gruppe string    `json:"g"`
	Text   string    `json:"t"`
	Menge  float64   `json:"m"`
	Fx     string    `json:"fx,omitempty"` // Mengenformel: "=m2" (B × H) oder "=U" (Umfang)
	EP     float64   `json:"ep"`
	Faktor float64   `json:"f"`
	Ovr    *Override `json:"ovr,omitempty"` // Total von Hand
}

// Labor ist eine Arbeitszeile: Stück × Stunden + Stück × Minuten / 60.
type Labor struct {
	Bereich string    `json:"k"` // blech, fab, mon, glas
	Text    string    `json:"t"`
	Stk     float64   `json:"stk"`
	Std     float64   `json:"std"`
	Stk2    float64   `json:"stk2"`
	Min     float64   `json:"min"`
	Fak     *float64  `json:"f,omitempty"`   // Stundenfaktor (Excel Spalte O, z. B. 0.8 für Montage); leer = 1
	Ovr     *Override `json:"ovr,omitempty"` // Stunden von Hand
}

// CalcHours sind die Stunden nach Formel, Hours berücksichtigt eine Handeingabe.
func (l Labor) CalcHours() float64 { return (l.Stk*l.Std + l.Stk2*l.Min/60) * l.Faktor() }

// Faktor ist der Stundenfaktor der Zeile, 1 wenn keiner gesetzt ist.
func (l Labor) Faktor() float64 {
	if l.Fak == nil {
		return 1
	}
	return *l.Fak
}
func (l Labor) Hours() float64 {
	if l.Ovr != nil {
		return l.Ovr.V
	}
	return l.CalcHours()
}

// Qty ist die Menge, bei einer Mengenformel aus den Massen der Position.
func (l Line) Qty(b, h *float64) float64 {
	if b != nil && h != nil {
		switch l.Fx {
		case "=m2":
			return *b * *h
		case "=U":
			return 2 * (*b + *h)
		}
	}
	return l.Menge
}
func (l Line) CalcTotal(b, h *float64) float64 { return l.Qty(b, h) * l.EP * l.Faktor }
func (l Line) Total(b, h *float64) float64 {
	if l.Ovr != nil {
		return l.Ovr.V
	}
	return l.CalcTotal(b, h)
}

// Keys der Handeingaben auf Positionsebene.
const (
	OvrEP        = "ep"
	OvrTransport = "transport"
	OvrTB        = "tb"
	OvrDB        = "db"
)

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
	PauschalNote  string             `json:"pauschalabzug_note,omitempty"`
	// AbzugRabatt ist ein fester Abzug direkt nach dem Rabatt, vor Skonto und Bauabzügen
	// (im Excel z. B. Budget!G18 =G16-G17+E18 mit E18 = -50'000).
	AbzugRabatt     float64        `json:"abzug_rabatt,omitempty"`
	AbzugRabattNote string         `json:"abzug_rabatt_note,omitempty"`
	MWST            float64        `json:"mwst"`
	Finanz          float64        `json:"finanz"`
	Zuschlaege      []Zuschlag     `json:"zuschlaege"`
	Regie           *Regie         `json:"regie,omitempty"`
	Detailbudgets   []Detailbudget `json:"detailbudgets,omitempty"`
	Offerte         *OfferText     `json:"offerte,omitempty"`
}

// OfferText sind Briefangaben und Textbausteine der Offerte, aufgebaut wie der Fahrni-Brief:
// Seite 1 Brief, danach die Zusammenstellung. Sie gehören zum Projekt; Sachbearbeiter,
// Unterschriften und Bausteine kommen aus der Projektvorlage.
type OfferText struct {
	Sachbearbeiter string `json:"sachbearbeiter"` // «Es schreibt Ihnen»
	Bereich        string `json:"bereich"`        // Geschäftsbereich
	Kontakt        string `json:"kontakt"`        // E-Mail und Telefon, eine Angabe pro Zeile
	Ort            string `json:"ort"`            // Ort vor dem Datum, z. B. «Lyss»
	Empfaenger     string `json:"empfaenger"`     // Adressblock
	Objekt         string `json:"objekt"`
	Betreff        string `json:"betreff"`
	Anrede         string `json:"anrede"`
	Brieftext      string `json:"brieftext"`
	Gruss          string `json:"gruss"`
	Unterschrift1  string `json:"unterschrift1"`
	Funktion1      string `json:"funktion1"`
	Unterschrift2  string `json:"unterschrift2"`
	Funktion2      string `json:"funktion2"`
	Bemerkungen    string `json:"bemerkungen"` // optional unter der Zusammenstellung (Konditionen, Vorbehalte)
	MitMassen      bool   `json:"mit_massen"`  // Breite × Höhe in der Beschreibung
	MitOrt         bool   `json:"mit_ort"`     // Ort / Bemerkung der Position in der Beschreibung
}

// DefaultOfferte sind die Startwerte der Textbausteine.
func DefaultOfferte() *OfferText {
	return &OfferText{
		Ort:       "Lyss",
		Anrede:    "Sehr geehrte Damen und Herren",
		Brieftext: "Herzlichen Dank für Ihre geschätzte Angebotsanfrage zum oben erwähnten Objekt. Gerne offerieren wir Ihnen die nachfolgenden Leistungen.\n\nIm Falle einer Auftragserteilung sichern wir Ihnen eine sorgfältige und qualitativ hochstehende Ausführung zu.\n\nWir würden uns freuen, diese Arbeiten für Sie ausführen zu dürfen.",
		Gruss:     "Freundliche Grüsse",
		MitMassen: true,
	}
}

// Detailbudget ist ein Budget für eine Auswahl von Positionen (z. B. Haus A, Etappe 1).
type Detailbudget struct {
	Name string  `json:"name"`
	IDs  []int64 `json:"ids"`
	Note string  `json:"note,omitempty"` // womit ausgewählt wurde (Filter)
	// Produkt grenzt auf eine Materialgruppe ein (z. B. «Glas»): Zielpreis für den Einkauf.
	Produkt string `json:"produkt,omitempty"`
	Zeile   string `json:"zeile,omitempty"` // zusätzlich Text in der Bezeichnung, z. B. «Dichtung»
}

// Match sagt, ob eine Materialzeile zu Produkt und Bezeichnung passt (leer = alle).
func (d Detailbudget) Match(l Line) bool {
	return MatchLine(l, d.Produkt, d.Zeile)
}

func MatchLine(l Line, g, t string) bool {
	if g != "" && l.Gruppe != g {
		return false
	}
	return t == "" || strings.Contains(strings.ToLower(l.Text), strings.ToLower(strings.TrimSpace(t)))
}

// Regie sind die Ansätze für Regiearbeiten, getrennt von den Kalkulationsansätzen.
type Regie struct {
	Quelle     string          `json:"quelle,omitempty"`
	Kat        []RegieKat      `json:"kat"`
	Zuschlaege []RegieZuschlag `json:"zuschlaege"`
	Fahrzeuge  []RegieFahrzeug `json:"fahrzeuge"`
	Material   float64         `json:"material"` // Zuschlag % auf Material in Regie
}

// RegieKat ist ein Stundenansatz pro Personalkategorie (CHF/h exkl. MWST).
type RegieKat struct {
	Text string  `json:"t"`
	CHF  float64 `json:"v"`
}

// RegieZuschlag ist ein prozentualer Zuschlag auf die Stundenansätze (Abend, Nacht …).
type RegieZuschlag struct {
	Text string  `json:"t"`
	Zeit string  `json:"zeit,omitempty"`
	Pct  float64 `json:"pct"`
}

// RegieFahrzeug ist ein Fahrzeug- oder Transportansatz.
type RegieFahrzeug struct {
	Text string  `json:"t"`
	CHF  float64 `json:"v"`
	Einh string  `json:"einh"`
}

// DefaultRegie: Regiepreisempfehlungen 2026 von AM Suisse Nordwest (exkl. 8.1 % MWST) als Startwerte.
func DefaultRegie() *Regie {
	return &Regie{
		Quelle: "Startwerte: AM Suisse Nordwest, Regiepreisempfehlungen gültig ab 1.1.2026, exkl. MWST",
		Kat: []RegieKat{
			{"Metallbau-Techniker, Metallbau-Meister HF", 166},
			{"Metallbauplaner / Projektleiter", 148},
			{"Vorarbeiter, Chefmonteur", 139},
			{"Metallbauer, Monteur, Schweisser EFZ", 126},
			{"Metallbaupraktiker EBA", 105},
			{"Angelernte", 98},
			{"Lernende", 60},
			{"Reparatur- und Unterhaltsarbeiten (Einheitsansatz)", 155},
		},
		Zuschlaege: []RegieZuschlag{
			{"Abend", "Mo–Fr 20–23 Uhr", 25},
			{"Nacht", "Mo–Sa 23–6 Uhr", 50},
			{"Samstag", "Sa 6–18 Uhr", 25},
			{"Samstag ab 18 Uhr, Sonn- und Feiertag", "0–24 Uhr", 100},
			{"Überstunden", "über 8 h pro Tag", 25},
		},
		Fahrzeuge: []RegieFahrzeug{
			{"Servicefahrzeug pauschal bis 5 km", 25, "Pauschale"},
			{"Servicefahrzeug jeder weitere km", 3, "km"},
			{"PW", 2.5, "km"},
			{"Servicewagen", 3, "km"},
			{"Autotransport bis 3.5 t", 4, "km"},
		},
	}
}

// Zuschlag ist ein von Hand eingesetzter Betrag im Budget, der keiner Position gehört.
type Zuschlag struct {
	Text string  `json:"t"`
	CHF  float64 `json:"v"`
	Note string  `json:"note,omitempty"`
	By   string  `json:"by,omitempty"`
	At   string  `json:"at,omitempty"`
}

// DefaultSettings entspricht den Werten im Blatt «Ansätze» (Stand 2025).
func DefaultSettings() Settings {
	return Settings{
		Rates:     map[string]float64{"blech": 75, "fab": 75, "mon": 70, "glas": 70, "tb": 90},
		TB:        map[string]float64{"1": 12, "2": 6, "3": 3},
		Transport: 3.5, DB: 16.7, Rabatt: 0, Skonto: 0, Bauabzug: 0, Pauschalabzug: 0,
		MWST: 8.1, Finanz: 0.8, Regie: DefaultRegie(), Offerte: DefaultOfferte(),
	}
}

// Position ist eine LV-Position mit ihrer Kalkulation.
type Position struct {
	Stk   float64              `json:"stk"`
	B     *float64             `json:"b"`
	H     *float64             `json:"h"`
	TB    int                  `json:"tb"`
	Ovr   map[string]*Override `json:"ovr"` // ep, transport, tb, db
	Lines []Line               `json:"lines"`
	Labor []Labor              `json:"labor"`
}

// Manual zählt die Handeingaben einer Position.
func (p Position) Manual() int {
	n := 0
	for _, o := range p.Ovr {
		if o != nil {
			n++
		}
	}
	for _, l := range p.Lines {
		if l.Ovr != nil {
			n++
		}
	}
	for _, l := range p.Labor {
		if l.Ovr != nil {
			n++
		}
	}
	return n
}

// WithoutOverrides gibt die Position so zurück, wie sie ohne Handeingaben gerechnet würde.
func (p Position) WithoutOverrides() Position {
	q := p
	q.Ovr = nil
	q.Lines = make([]Line, len(p.Lines))
	for i, l := range p.Lines {
		l.Ovr = nil
		q.Lines[i] = l
	}
	q.Labor = make([]Labor, len(p.Labor))
	for i, l := range p.Labor {
		l.Ovr = nil
		q.Labor[i] = l
	}
	return q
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
	EPCalc     float64            `json:"ep_calc"` // EP ohne Handeingabe beim EP selbst
	GP         float64            `json:"gp"`
	Flaeche    float64            `json:"flaeche"`
	FlaecheTot float64            `json:"flaeche_total"`
}

// Calc rechnet eine Position wie Blatt «Devi», Spalten AN–AU.
// Handeingaben ersetzen den jeweiligen berechneten Wert, alles danach rechnet damit weiter.
func Calc(p Position, s Settings) Result {
	r := Result{Hours: map[string]float64{}}
	for _, l := range p.Lines {
		r.Material += l.Total(p.B, p.H)
	}
	for _, l := range p.Labor {
		r.Hours[l.Bereich] += l.Hours()
	}
	for k, h := range r.Hours {
		r.Arbeit += h * s.Rates[k]
	}
	r.HK = r.Material + r.Arbeit
	ov := func(k string, calc float64) float64 {
		if o := p.Ovr[k]; o != nil {
			return o.V
		}
		return calc
	}
	r.Transport = ov(OvrTransport, r.HK*s.Transport/100)
	r.TB = ov(OvrTB, r.HK*s.TB[itoa(p.TB)]/100)
	r.Selbstk = r.HK + r.Transport + r.TB
	r.DB = ov(OvrDB, r.Selbstk*s.DB/100)
	r.EPCalc = excelRound(r.Selbstk + r.DB)
	r.EP = ov(OvrEP, r.EPCalc)
	if p.Ovr[OvrEP] != nil {
		r.DB = r.EP - r.Selbstk // effektiver DB bei fixem EP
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
	Brutto         float64            `json:"brutto"`
	Rabatt         float64            `json:"rabatt"`
	Skonto         float64            `json:"skonto"`
	Bauabzug       float64            `json:"bauabzug"`
	Pauschalabzug  float64            `json:"pauschalabzug"`
	AbzugRabatt    float64            `json:"abzug_rabatt"`
	Netto          float64            `json:"netto"`
	MWST           float64            `json:"mwst"`
	Inkl           float64            `json:"inkl"`
	Flaeche        float64            `json:"flaeche"`
	Stueck         float64            `json:"stueck"`
	ByGroup        map[string]float64 `json:"by_group"`
	Zuschlaege     float64            `json:"zuschlaege"`
	Hours          map[string]float64 `json:"hours"`
	ArbeitCHF      map[string]float64 `json:"arbeit_chf"`
	Transport      float64            `json:"transport"`
	TB             float64            `json:"tb"`
	Finanz         float64            `json:"finanz"`
	Direkt         float64            `json:"direkt"`
	DBCHF          float64            `json:"db_chf"`
	DBPct          float64            `json:"db_pct"`
	Manuell        int                `json:"manuell"`         // Anzahl Handeingaben in Positionen
	ManuellWirkung float64            `json:"manuell_wirkung"` // Wirkung der Handeingaben auf das Brutto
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
			t.ByGroup[l.Gruppe] += l.Total(p.B, p.H) * p.Stk
		}
		if n := p.Manual(); n > 0 {
			t.Manuell += n
			t.ManuellWirkung += r.GP - Calc(p.WithoutOverrides(), s).GP
		}
		for k, h := range r.Hours {
			t.Hours[k] += h * p.Stk
		}
	}
	t.Rabatt = round5(t.Brutto * s.Rabatt / 100)
	t.AbzugRabatt = s.AbzugRabatt
	z1 := t.Brutto - t.Rabatt - s.AbzugRabatt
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

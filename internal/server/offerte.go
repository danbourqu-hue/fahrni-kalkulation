package server

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"fahrni/kalkulation/internal/calc"
	"fahrni/kalkulation/internal/store"
)

// Offerte: Positionen mit EP und GP, Offertsumme und Textbausteine. Interne Zahlen
// (Kosten, Stunden, DB) gehören nicht hinein.

type offerPos struct {
	Pos   string   `json:"pos"`
	Typ   string   `json:"typ"`
	Titel string   `json:"titel"`
	Text  string   `json:"text"`
	Ort   string   `json:"ort"`
	Einh  string   `json:"einh"`
	B     *float64 `json:"b"`
	H     *float64 `json:"h"`
	Stk   float64  `json:"stk"`
	EP    float64  `json:"ep"`
	GP    float64  `json:"gp"`
}

type offerSum struct {
	Brutto        float64 `json:"brutto"`
	Rabatt        float64 `json:"rabatt"`
	RabattPct     float64 `json:"rabatt_pct"`
	Skonto        float64 `json:"skonto"`
	SkontoPct     float64 `json:"skonto_pct"`
	Bauabzug      float64 `json:"bauabzug"`
	BauabzugPct   float64 `json:"bauabzug_pct"`
	Pauschalabzug float64 `json:"pauschalabzug"`
	AbzugRabatt   float64 `json:"abzug_rabatt"`
	Netto         float64 `json:"netto"`
	MWST          float64 `json:"mwst"`
	MWSTPct       float64 `json:"mwst_pct"`
	Inkl          float64 `json:"inkl"`
}

type offerData struct {
	Nr          int             `json:"nr"` // 0 = Entwurf
	Datum       string          `json:"datum"`
	Von         string          `json:"von"`
	KalkNr      string          `json:"kalk_nr"`
	Projekt     string          `json:"projekt"`
	ProjektOrt  string          `json:"projekt_ort"`
	Head        json.RawMessage `json:"head"`
	Text        calc.OfferText  `json:"text"`
	Positionen  []offerPos      `json:"positionen"`
	Summe       offerSum        `json:"summe"`
	Weggelassen int             `json:"weggelassen"` // Positionen mit Stück 0
}

func (s *Server) buildOffer(p store.Project, u store.User, nr int) (offerData, error) {
	ps, err := s.st.Positions(p.ID)
	if err != nil {
		return offerData{}, err
	}
	d := offerData{Nr: nr, Datum: time.Now().Format("2006-01-02"), Von: u.Name, KalkNr: p.KalkNr, Projekt: p.Name, ProjektOrt: p.Ort, Head: p.Head}
	if p.Settings.Offerte != nil {
		d.Text = *p.Settings.Offerte
	} else {
		d.Text = *calc.DefaultOfferte()
	}
	cps := make([]calc.Position, len(ps))
	for i, x := range ps {
		cps[i] = x.Calc()
		if x.Stk == 0 {
			d.Weggelassen++
			continue
		}
		r := calc.Calc(cps[i], p.Settings)
		d.Positionen = append(d.Positionen, offerPos{Pos: x.Pos, Typ: x.Typ, Titel: x.TypTitle, Text: x.Text, Ort: x.Ort, Einh: x.Einh, B: x.B, H: x.H, Stk: x.Stk, EP: r.EP, GP: r.GP})
	}
	t := calc.Sum(cps, p.Settings)
	st := p.Settings
	d.Summe = offerSum{Brutto: t.Brutto, Rabatt: t.Rabatt, RabattPct: st.Rabatt, Skonto: t.Skonto, SkontoPct: st.Skonto,
		Bauabzug: t.Bauabzug, BauabzugPct: st.Bauabzug, Pauschalabzug: t.Pauschalabzug, AbzugRabatt: t.AbzugRabatt, Netto: t.Netto, MWST: t.MWST, MWSTPct: st.MWST, Inkl: t.Inkl}
	return d, nil
}

// offerDraft liefert die Offerte im aktuellen Stand, ohne sie zu speichern (Vorschau).
func (s *Server) offerDraft(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	p, err := s.st.Project(id)
	if err != nil {
		return err
	}
	d, err := s.buildOffer(p, u, 0)
	if err != nil {
		return err
	}
	return writeJSON(w, d)
}

func (s *Server) listOffers(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	os, err := s.st.Offers(id)
	if err != nil {
		return err
	}
	return writeJSON(w, os)
}

// createOffer friert den aktuellen Stand als Offerte mit der nächsten Nummer ein.
func (s *Server) createOffer(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	p, err := s.st.Project(id)
	if err != nil {
		return err
	}
	nr := s.st.NextOfferNr(id)
	d, err := s.buildOffer(p, u, nr)
	if err != nil {
		return err
	}
	if len(d.Positionen) == 0 {
		return bad("Die Offerte hat keine Positionen mit Stückzahl.")
	}
	data, _ := json.Marshal(d)
	o, err := s.st.CreateOffer(id, nr, data, d.Summe.Netto, d.Summe.Inkl, u)
	if err != nil {
		return err
	}
	return writeJSON(w, o)
}

func (s *Server) getOffer(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	oid, err := strconv.ParseInt(r.PathValue("oid"), 10, 64)
	if err != nil {
		return bad("ungültige ID")
	}
	o, err := s.st.Offer(oid)
	if err != nil {
		return err
	}
	if o.ProjectID != id {
		return store.ErrNotFound
	}
	return writeJSON(w, o)
}

// allOffers liefert die Offertstände aller Projekte, die der Benutzer sehen darf (Dashboard).
func (s *Server) allOffers(w http.ResponseWriter, r *http.Request, u store.User) error {
	ps, err := s.st.Projects(true)
	if err != nil {
		return err
	}
	vis := map[int64]bool{}
	for _, p := range ps {
		if u.CanSee(p) {
			vis[p.ID] = true
		}
	}
	os, err := s.st.AllOffers()
	if err != nil {
		return err
	}
	out := []store.Offer{}
	for _, o := range os {
		if vis[o.ProjectID] {
			out = append(out, o)
		}
	}
	return writeJSON(w, out)
}

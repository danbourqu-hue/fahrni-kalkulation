package server

import (
	"encoding/json"
	"strings"
	"testing"

	"fahrni/kalkulation/internal/calc"
	"fahrni/kalkulation/internal/store"
)

func TestReleasedSL(t *testing.T) {
	raw := json.RawMessage(`{"status":"entwurf","index":"B","head":{},"tafeln":[{"mat":"Alu"}],
	 "rows":[{"k":"x","bez":"neu nach Freigabe","ber":["blech"]}],
	 "hist":[{"idx":"A","status":"frei","rows":[{"k":"h","art":"text","bez":"Kleinteile"},{"k":"a","bez":"Blech","ber":["zb","blech"]},
	   {"k":"t","art":"text","bez":"Befestigung"},{"k":"b","bez":"Niete","ber":["bef"]}]},
	   {"idx":"B","status":"anfrage","rows":[]}]}`)
	b, err := releasedSL(raw, prodBereiche("Presswerk"))
	if err != nil {
		t.Fatal(err)
	}
	var d struct {
		Index  string           `json:"index"`
		Rows   []map[string]any `json:"rows"`
		Tafeln []any            `json:"tafeln"`
	}
	json.Unmarshal(b, &d)
	if d.Index != "A" || len(d.Rows) != 2 || d.Rows[1]["bez"] != "Blech" || len(d.Tafeln) != 1 {
		t.Fatalf("falscher Stand: %s", b)
	}
	b, _ = releasedSL(raw, prodBereiche("Metallbau"))
	json.Unmarshal(b, &d)
	if len(d.Rows) != 4 || len(d.Tafeln) != 0 {
		t.Fatalf("Metallbau: %s", b)
	}
	if _, err := releasedSL(json.RawMessage(`{"rows":[],"hist":[]}`), nil); err == nil {
		t.Fatal("ohne Freigabe darf nichts sichtbar sein")
	}
}

func TestKonstrRoutes(t *testing.T) {
	for _, r := range []string{"GET /api/projekte/{id}/total", "GET /api/projekte/{id}/einkauf.xlsx", "GET /api/projekte/{id}/offerten",
		"GET /api/projekte/{id}/offerte-entwurf", "GET /api/projekte/{id}/protokoll", "GET /api/vorlage", "PUT /api/projekte/{id}/ta", "PUT /api/positionen/{id}"} {
		if _, ok := konstrAllowed[r]; ok {
			t.Errorf("Konstruktion darf %s nicht", r)
		}
	}
	b, h := 2.0, 3.0
	ps := konstrPositions([]store.Position{{ID: 1, Pos: "1.1", B: &b, H: &h, Stk: 2, Lines: []calc.Line{{EP: 100, Faktor: 1}}}}, calc.DefaultSettings())
	j, _ := json.Marshal(ps)
	for _, k := range []string{"lines", "ep", "gp", "labor", "ovr"} {
		if strings.Contains(string(j), `"`+k+`"`) {
			t.Errorf("Feld %s darf nicht in der Antwort sein: %s", k, j)
		}
	}
}

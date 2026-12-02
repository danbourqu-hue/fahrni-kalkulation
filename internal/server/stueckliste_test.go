package server

import (
	"encoding/json"
	"testing"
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

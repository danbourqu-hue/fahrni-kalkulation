package store

import "testing"

func TestCanSee(t *testing.T) {
	p := Project{PL: 2, Stv: 3, CreatedBy: 4, Standort: "Lyss", Abteilung: "Fenster"}
	cases := []struct {
		name string
		u    User
		want bool
	}{
		{"Admin", User{ID: 9, Role: "admin", Sicht: "eigene"}, true},
		{"Geschäftsleitung", User{ID: 9, Role: "gl", Sicht: "eigene"}, true},
		{"PL", User{ID: 2, Role: "kalkulation", Sicht: "eigene"}, true},
		{"Stv", User{ID: 3, Role: "verkauf", Sicht: "eigene"}, true},
		{"Ersteller", User{ID: 4, Role: "kalkulation", Sicht: "eigene"}, true},
		{"fremd", User{ID: 9, Role: "kalkulation", Sicht: "eigene"}, false},
		{"gleiche Abteilung", User{ID: 9, Role: "kalkulation", Sicht: "abteilung", Abteilung: "fenster"}, true},
		{"andere Abteilung", User{ID: 9, Role: "kalkulation", Sicht: "abteilung", Abteilung: "Fassade"}, false},
		{"Abteilungssicht ohne Abteilung", User{ID: 9, Role: "kalkulation", Sicht: "abteilung"}, false},
		{"gleicher Standort", User{ID: 9, Role: "verkauf", Sicht: "standort", Standort: "Lyss"}, true},
		{"anderer Standort", User{ID: 9, Role: "verkauf", Sicht: "standort", Standort: "Bern"}, false},
		{"Sicht alle", User{ID: 9, Role: "verkauf", Sicht: "alle"}, true},
	}
	for _, c := range cases {
		if got := c.u.CanSee(p); got != c.want {
			t.Errorf("%s: %v, erwartet %v", c.name, got, c.want)
		}
	}
	if (User{ID: 9, Role: "kalkulation"}).CanSee(Project{}) {
		t.Error("Projekt ohne Zuteilung darf nicht für alle sichtbar sein")
	}
}

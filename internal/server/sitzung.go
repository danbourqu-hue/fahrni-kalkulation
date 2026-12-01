package server

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"fahrni/kalkulation/internal/store"
)

// Sitzungsprotokolle (Aufgaben und Pendenzen) pro Projekt.

type meetingIn struct {
	ProjectID int64           `json:"project_id"`
	Bereich   string          `json:"bereich"`
	Offen     bool            `json:"offen"`
	Version   int64           `json:"version"`
	Datum     string          `json:"datum"`
	Data      json.RawMessage `json:"data"`
}

// canSeeMeeting prüft ein Protokoll zu einem Projekt über das Projekt, sonst über den Bereich.
func (s *Server) canSeeMeeting(u store.User, m store.Meeting, projects map[int64]store.Project) bool {
	if m.ProjectID == 0 {
		return u.CanSeeMeeting(m)
	}
	p, ok := projects[m.ProjectID]
	if !ok {
		var err error
		if p, err = s.st.Project(m.ProjectID); err != nil {
			return false
		}
	}
	return u.CanSee(p)
}

func (s *Server) meetingOf(r *http.Request, u store.User) (store.Meeting, error) {
	mid, err := strconv.ParseInt(r.PathValue("mid"), 10, 64)
	if err != nil {
		return store.Meeting{}, bad("ungültige ID")
	}
	m, err := s.st.Meeting(mid)
	if err != nil {
		return m, err
	}
	if !s.canSeeMeeting(u, m, nil) {
		return m, store.ErrNotFound
	}
	return m, nil
}

func (s *Server) listProjectMeetings(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	ms, err := s.st.Meetings(id)
	if err != nil {
		return err
	}
	return writeJSON(w, ms)
}

func (s *Server) listMeetings(w http.ResponseWriter, r *http.Request, u store.User) error {
	ms, err := s.st.AllMeetings()
	if err != nil {
		return err
	}
	ps, err := s.st.Projects(true)
	if err != nil {
		return err
	}
	pm := map[int64]store.Project{}
	for _, p := range ps {
		pm[p.ID] = p
	}
	out := []store.Meeting{}
	for _, m := range ms {
		if s.canSeeMeeting(u, m, pm) {
			out = append(out, m)
		}
	}
	return writeJSON(w, out)
}

func (s *Server) getMeeting(w http.ResponseWriter, r *http.Request, u store.User) error {
	m, err := s.meetingOf(r, u)
	if err != nil {
		return err
	}
	return writeJSON(w, m)
}

func readMeeting(r *http.Request) (meetingIn, error) {
	var in meetingIn
	if err := readJSON(r, &in); err != nil {
		return in, err
	}
	in.Bereich = strings.TrimSpace(in.Bereich)
	if len(in.Data) == 0 || !json.Valid(in.Data) || in.Data[0] != '{' {
		return in, bad("Protokoll unvollständig")
	}
	if in.ProjectID == 0 && in.Bereich == "" {
		return in, bad("Bitte einen Bereich wählen.")
	}
	return in, nil
}

func (s *Server) createMeeting(w http.ResponseWriter, r *http.Request, u store.User) error {
	in, err := readMeeting(r)
	if err != nil {
		return err
	}
	if in.ProjectID > 0 {
		p, err := s.st.Project(in.ProjectID)
		if err != nil {
			return err
		}
		if !u.CanSee(p) {
			return store.ErrNotFound
		}
	}
	m, err := s.st.CreateMeeting(in.ProjectID, in.Bereich, in.Offen, in.Datum, in.Data, u)
	if err != nil {
		return err
	}
	return writeJSON(w, m)
}

func (s *Server) updateMeeting(w http.ResponseWriter, r *http.Request, u store.User) error {
	m, err := s.meetingOf(r, u)
	if err != nil {
		return err
	}
	in, err := readMeeting(r)
	if err != nil {
		return err
	}
	out, err := s.st.UpdateMeeting(m.ID, in.Version, in.Bereich, in.Offen, in.Datum, in.Data, u)
	if err != nil {
		return err
	}
	return writeJSON(w, out)
}

func (s *Server) deleteMeeting(w http.ResponseWriter, r *http.Request, u store.User) error {
	m, err := s.meetingOf(r, u)
	if err != nil {
		return err
	}
	if err := s.st.DeleteMeeting(m, u); err != nil {
		return err
	}
	return writeJSON(w, map[string]bool{"ok": true})
}

// Protokollvorlagen und Textbausteine gelten für alle Projekte und Bereiche.
func (s *Server) getMeetingTemplates(w http.ResponseWriter, r *http.Request, u store.User) error {
	v, err := s.st.ConfigJSON("sitzung-vorlagen")
	if err != nil {
		return err
	}
	if v == nil {
		v = json.RawMessage("null")
	}
	return writeJSON(w, v)
}

func (s *Server) putMeetingTemplates(w http.ResponseWriter, r *http.Request, u store.User) error {
	var v json.RawMessage
	if err := readJSON(r, &v); err != nil {
		return err
	}
	if len(v) == 0 || v[0] != '{' {
		return bad("Vorlagen unvollständig")
	}
	if err := s.st.SetConfigJSON("sitzung-vorlagen", v, u); err != nil {
		return err
	}
	return writeJSON(w, map[string]bool{"ok": true})
}

package server

import (
	"encoding/json"
	"net/http"
	"strconv"

	"fahrni/kalkulation/internal/store"
)

// Sitzungsprotokolle (Aufgaben und Pendenzen) pro Projekt.

type meetingIn struct {
	Version int64           `json:"version"`
	Datum   string          `json:"datum"`
	Data    json.RawMessage `json:"data"`
}

func (s *Server) meetingOf(r *http.Request) (store.Meeting, error) {
	id, err := pathID(r)
	if err != nil {
		return store.Meeting{}, err
	}
	mid, err := strconv.ParseInt(r.PathValue("mid"), 10, 64)
	if err != nil {
		return store.Meeting{}, bad("ungültige ID")
	}
	m, err := s.st.Meeting(mid)
	if err != nil {
		return m, err
	}
	if m.ProjectID != id {
		return m, store.ErrNotFound
	}
	return m, nil
}

func (s *Server) listMeetings(w http.ResponseWriter, r *http.Request, u store.User) error {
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

func (s *Server) getMeeting(w http.ResponseWriter, r *http.Request, u store.User) error {
	m, err := s.meetingOf(r)
	if err != nil {
		return err
	}
	return writeJSON(w, m)
}

func validMeeting(in meetingIn) error {
	if len(in.Data) == 0 || !json.Valid(in.Data) || in.Data[0] != '{' {
		return bad("Protokoll unvollständig")
	}
	return nil
}

func (s *Server) createMeeting(w http.ResponseWriter, r *http.Request, u store.User) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var in meetingIn
	if err := readJSON(r, &in); err != nil {
		return err
	}
	if err := validMeeting(in); err != nil {
		return err
	}
	m, err := s.st.CreateMeeting(id, in.Datum, in.Data, u)
	if err != nil {
		return err
	}
	return writeJSON(w, m)
}

func (s *Server) updateMeeting(w http.ResponseWriter, r *http.Request, u store.User) error {
	m, err := s.meetingOf(r)
	if err != nil {
		return err
	}
	var in meetingIn
	if err := readJSON(r, &in); err != nil {
		return err
	}
	if err := validMeeting(in); err != nil {
		return err
	}
	out, err := s.st.UpdateMeeting(m.ID, in.Version, in.Datum, in.Data, u)
	if err != nil {
		return err
	}
	return writeJSON(w, out)
}

func (s *Server) deleteMeeting(w http.ResponseWriter, r *http.Request, u store.User) error {
	m, err := s.meetingOf(r)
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

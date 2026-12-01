# Fahrni Kalkulation

Kalkulations-App für Fenster und Fassaden. Sie ersetzt die Excel-Kalkulation `Kalkulation_Fenster.xlsm`
und rechnet mit derselben Logik (Blätter Kalkulation, Devi, Budget).

Status: **Pilot, Stufe 1**. Enthalten sind Projekte, LV-Import, die Übernahme bestehender Excel-Kalkulationen,
die Positionserfassung, Abschluss/Budget, Ansätze, Benutzer mit Rollen und ein Änderungsprotokoll.

## Aufbau

- **Eine Programmdatei** `kalkulation.exe` mit eingebauter Datenbank (SQLite) und Web-Oberfläche.
- Läuft als **Windows-Dienst** auf dem Firmenserver. Die Mitarbeitenden öffnen die App im Browser
  (z. B. `http://SERVERNAME:8080`). Es wird nichts auf den Arbeitsplätzen installiert.
- Alle Daten liegen im Ordner `daten` neben der .exe: `kalkulation.db`, die automatischen Sicherungen
  in `daten\sicherung` (täglich, die letzten 30 bleiben) und `protokoll.log`.
- Die App macht **keine Verbindungen ins Internet**. Schriften, Skripte und Daten sind alle eingebaut.

## Ausprobieren auf dem eigenen PC

`kalkulation.exe` in einen eigenen Ordner legen (z. B. `C:\FahrniKalkulation-Test`) und doppelklicken.
Es öffnet sich ein schwarzes Fenster mit dem ersten Passwort für «admin», und der Browser geht auf
`http://localhost:8080` auf. Beenden: Fenster schliessen. Daten liegen im Unterordner `daten`.
Fragt Windows nach der Firewall, genügt für den Test «Abbrechen» (dann nur auf diesem PC erreichbar).

## Installation auf dem Windows-Server

1. Ordner anlegen, z. B. `C:\Programme\FahrniKalkulation`, und `kalkulation.exe` hineinkopieren.
2. Eingabeaufforderung **als Administrator** öffnen und ausführen:
   ```
   cd C:\Programme\FahrniKalkulation
   kalkulation.exe installieren -port 8080
   ```
   Der Dienst «Fahrni Kalkulation» startet sofort und danach automatisch mit dem Server.
3. In der Windows-Firewall den eingehenden TCP-Port 8080 **nur für das Firmennetz** freigeben
   (Profil «Domäne»). Den Port **nicht** im Internet-Router weiterleiten.
4. Im Ordner `daten` steht in `ERSTES-ADMIN-PASSWORT.txt` das Startpasswort für den Benutzer `admin`.
   Damit anmelden, ein eigenes Passwort setzen, die Datei löschen und unter «Benutzer» die Kalkulatoren anlegen.

Weitere Befehle:

| Befehl | Wirkung |
|---|---|
| `kalkulation.exe deinstallieren` | Dienst entfernen (Daten bleiben) |
| `kalkulation.exe sicherung` | sofort eine Sicherung in `daten\sicherung` schreiben |
| `kalkulation.exe admin-passwort` | neues Startpasswort für `admin` (falls vergessen) |
| `kalkulation.exe -port 8080` | ohne Dienst in einem Konsolenfenster starten (zum Testen) |

**Update:** Dienst in `services.msc` stoppen, `kalkulation.exe` ersetzen, Dienst starten. Die Datenbank wird automatisch angepasst.

**Sicherung:** Den Ordner `daten\sicherung` in die normale Server-Sicherung aufnehmen.
Zum Zurückholen: Dienst stoppen, eine Sicherungsdatei als `daten\kalkulation.db` hinkopieren, Dienst starten.

## Sicherheit

- Zugriff nur mit persönlichem Login. Passwörter sind mit bcrypt gespeichert, mindestens 10 Zeichen.
  Neue Benutzer müssen ihr Startpasswort bei der ersten Anmeldung ändern.
- Rollen: **Administrator** (alles, inkl. Benutzer), **Kalkulation** (Projekte bearbeiten),
  **Verkauf** (nur lesen).
- Nach 8 Fehlversuchen innerhalb von 10 Minuten wird die Anmeldung von dieser Adresse 10 Minuten gesperrt.
- Sitzungen laufen nach 12 Stunden ab. Cookies sind `HttpOnly` und `SameSite=Strict`; schreibende Anfragen
  von fremden Seiten werden abgelehnt.
- Jede Änderung steht mit Benutzer und Zeit im Protokoll des Projekts.
- Wenn mehrere gleichzeitig dieselbe Position bearbeiten, wird nichts überschrieben: wer später speichert,
  bekommt einen Hinweis und lädt die aktuelle Version.
- Optional HTTPS mit einem Zertifikat der Firmen-IT:
  `kalkulation.exe installieren -port 443 -zertifikat C:\...\cert.pem -schluessel C:\...\key.pem`
- **Kunden- und Projektdaten gehören nie in dieses Repository.** `.gitignore` schliesst Excel-Dateien,
  Datenbanken und den Datenordner aus.

## Projektvorlage und Regieansätze

Unter «Projektvorlage» stehen die Startwerte für neue Projekte: Kalkulationsansätze, Zuschläge, Konditionen und
die Regieansätze (Personalkategorien, Zeitzuschläge, Fahrzeuge, Materialzuschlag). Startwerte der Regie sind die
Regiepreisempfehlungen 2026 von AM Suisse Nordwest; alle Werte sind editierbar. Im Projekt unter «Ansätze»
lässt sich der Stand mit «Als Projektvorlage speichern» übernehmen oder mit «Vorlage laden» zurückholen.

## Rechenlogik

Pro Position (wie Blatt «Devi»):

1. Herstellkosten = Σ Material (Menge × EP × Faktor) + Σ Stunden × Stundenansatz
   (Presswerk 75, Fabrikation 75, Montage 70, Glaseinsatz 70 CHF/h)
2. \+ Transport/Kran 3.5 % der Herstellkosten
3. \+ TB/AVOR 12 % (Stufe 1), 6 % oder 3 % der Herstellkosten
4. \+ Deckungsbeitrag 16.7 % auf die Summe, gerundet auf ganze Franken = EP

### Handeingaben (von Hand eingetippte Zahlen)

Material-Total, Stunden, Transport, TB, DB und EP können statt berechnet von Hand gesetzt werden.
Der berechnete Wert bleibt daneben gespeichert, das Feld wird gelb, Wer/Wann/Begründung werden festgehalten
und im Protokoll als «Handeingabe» vermerkt. ↺ setzt auf den berechneten Wert zurück.
Ist der EP fix, ergibt sich der DB als EP − Selbstkosten. Der Abschluss listet alle Handeingaben mit ihrer Wirkung.
Der Excel-Import erkennt gelöschte Formeln (Devi AO/AP/AT, Kalkulation-Blöcke) sowie Zahlen,
die in Budget-Formeln dazugerechnet oder abgezogen werden (z. B. `=Total_Material_4+28300`, `=G20-G21-300`).

Abschluss (wie Blatt «Budget»): Brutto − Rabatt − Skonto − Bauabzüge − Pauschalabzug = Netto, + MWST,
jeweils auf 5 Rappen gerundet. Direkte Kosten = Material + Zuschläge + Transport + 0.8 % Finanzkosten + Arbeit + TB.

Der Test `internal/calc` prüft die Logik. Gegen eine echte Kalkulation (Datei bleibt lokal):
`KALK_FIXTURE=pfad\positionen.json go test ./internal/calc`.

## Entwicklung

```
go test ./...
go run ./cmd/kalkulation -port 8080 -daten ./daten
build-windows.cmd   (bzw. GOOS=windows GOARCH=amd64 go build -o dist/kalkulation.exe ./cmd/kalkulation)
```

Aufbau des Codes: `internal/calc` Rechenlogik · `internal/importer` LV- und Excel-Import ·
`internal/store` Datenbank · `internal/server` API und Anmeldung · `web/static` Oberfläche · `cmd/kalkulation` Programm und Windows-Dienst.

## Nächste Stufen

2. Offerte als PDF, Grobofferte nach m²-Preis, SIA-451-Import, Export für Pro Concept
3. Auftrag (Auftragsbegleitblatt), Nachträge, Schlussrechnung

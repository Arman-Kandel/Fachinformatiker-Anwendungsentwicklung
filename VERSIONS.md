# Versionsliste & Changelog

> **Wichtig für Agents:** Bei jeder Anpassung am Codebase muss diese Datei um die vorgenommenen Änderungen ergänzt werden.

## [0.2.3] - 2026-12-01
### Hinzugefügt
- AP2-Quellen zu FIAusbV §§ 10–16, BIBB/KMK, Datenschutz, Testmethodik, Projektmanagement, Anwendungssicherheit, HTTP und Barrierefreiheit ergänzt.
- AP2-Überblicksmodul für Anwendungsentwicklung mit 12 quellenbelegten Fragen und offiziellen Prüfungszeiten, Gewichtungen und Bestehensbedingungen.
- Neue Quiztypen: Richtig/Falsch, Mehrfachauswahl, Freitext und Reihenfolge; Lern- und Prüfungssimulation unterstützen alle Typen.

### Verbessert
- Antwortoptionen werden pro Frage stabil durchmischt; gespeicherte Antworten bleiben an den ursprünglichen Antwortwert gebunden und werden nicht invalidiert.
- Persistenz akzeptiert zusätzlich Listen- und Textantworten, ohne bestehende numerische Lernstände oder den Export zu verwerfen.
- UI mit kontrastreicher Dunkelblau-Akzentpalette überarbeitet; das Seitenmenü schließt beim Verlassen, und Header-Werkzeuge klappen einzeln aus farbigen Punkten aus.

## [0.2.2] - 2026-12-01
### Hinzugefügt
- AP1-Recherche-Skill für verifizierte, eigenständig formulierte Lerninhalte und kurze Quellenbelege.
- Sidebar-Sortierung nach Prüfungsrelevanz, Schwierigkeit, Fortschritt oder Alphabet sowie Filter für hohe Relevanz und offene Module.
- Prüfungssimulation ohne feste Fragenobergrenze mit 90 Sekunden pro Frage und einer Dauer zwischen 5 und 20 Minuten.
- Dynamischer Content-Loader für alle AP1-Module und Quiz-Dateien.
- Die sechs kleineren Bestandsmodule wurden auf jeweils acht source-backed Fragen erweitert; bestehende Fragen-IDs bleiben bestehen.
- Neun neue AP1-Module zu Netzwerktechnik, Hardware, Software/Betriebssystemen, Datenschutz, Kundenberatung, Verträgen, Qualitätssicherung, Marketing und Softwareentwicklung mit jeweils acht Fragen.

### Verbessert
- Prüfungsrelevanz ist im Modulindex typisiert und vorhandener Fortschritt bleibt bei einer geänderten Fragenzahl erhalten.

## [0.2.1] - 2026-11-17
### Behoben
- Fehlerhafte Modul-Auswahl durch unvollständige State-Initialisierung und fehlende gemeinsame Auswahl-Logik behoben.
- `data-action`-Handler wurden gegen undefinierte Variablen abgesichert; Schnelltest, Prüfung, Wiederholungs-Queue und Module-Buttons funktionieren wieder konsistent.
- Lokale Toolchain validiert: Abhängigkeiten werden über das lokale Projekt-Setup installiert und via `npm run check` verifiziert.

## [0.2.0] - 2026-11-17
### Hinzugefügt
- **100vh Single-Page UI:** Vollständig überarbeitetes Layout ohne horizontales oder vertikales Scrollen auf Seitenebene; adaptive Split-Ansicht (Sidebar + Stage).
- **Dopamine Engine (`src/lib/juice.ts`):**
  - Synthetischer Web Audio Synthesizer (Harmonische Erfolgs-Akkorde, Combo-Tonleiter, Fehler-Chimes, Siegesfanfaren).
  - Leichtgewichtiges Canvas-Partikelsystem für Konfetti-Explosionen bei richtigen Antworten und bestandener Prüfung.
  - Dynamisches XP-System ($+50 \times \text{Streak}$) und schwebende Belohnungs-Pills (`+100 XP! 🔥`).
  - Haptische visuelle Effekte: Button-Pops, Fehler-Wobble (`shake`), Glowing Border und Success-Pulsieren.
- **Portables Startskript (`start.bat`):** Ein-Klick-Starter für Windows, nutzt bevorzugt das gebündelte Node.js aus `.tools/node-v26.13.0` ohne Systeminstallation.
- **Lernmodul `ap1-04-projektmanagement`:** Grundlagen des Projektmanagements, Magisches Dreieck, Lastenheft vs. Pflichtenheft, Netzplantechnik mit kritischem Pfad und Kanban-Prinzipien.
- **Lernmodul `ap1-05-change-und-arbeitsplatz`:** IT-Arbeitsplatz nach § 9 FIAusbV, 3-Phasen-Modell nach Kurt Lewin (Unfreeze, Change, Refreeze), Kaizen/KVP und Abnahmeprotokolle.
- **Lernmodul `ap1-06-it-sicherheit`:** Schutzziele der Informationssicherheit (Vertraulichkeit, Integrität, Authentizität, Verfügbarkeit), BSI Schutzbedarfsanalyse (normal, hoch, sehr hoch) und Backup-Verfahren (Voll, differenziell, inkrementell, Großvater-Vater-Sohn).
- **Lernmodul `ap1-07-wirtschaftlichkeit`:** TCO (Total Cost of Ownership), Make-or-Buy-Entscheidungen, Stück-Deckungsbeitrag, Amortisationsrechnung und klassische Handelskalkulation (Einkauf bis Verkauf).
- **Quelleneinbindung `IT-BERUFE-PODCAST-AP1`:** Aufnahme der geprüften Zitate aus dem Prüfungskatalog-Themencluster (Stand Oktober 2024 / Frühjahr 2025) in `sources/catalog.json`.
- **Rückwärtskompatibilitäts-Garantie:** Feste Verankerung in `AGENTS.md` und `.github/copilot-instructions.md`, dass Daten- und Schemaänderungen strikt abwärtskompatibel sein müssen und niemals Nutzerfortschritt löschen dürfen.
- **Settings-Page mit Scroll-Freigabe:** Dedizierte Einstellungsseite als einziger Bereich der Anwendung mit Scroll-Funktionalität (`overflow-y: auto`), inklusive Sound-Konfiguration, Lernstand-Reset und Einbindung der Markdown-Dateien `FEATURES.md` und `VERSIONS.md` am Seitenende.
- **Agenten-Richtlinien (`AGENTS.md`):** Standardisierte Handlungsanweisungen für autonome Coding-Agents.

### Verbessert
- Navigationsfluss durch Question-Stepper-Dots und Schnellweiterschaltung ("Nächste Frage →").
- Sound-Stummschaltung (`🔊 / 🔇`) mit lokaler Speicherung.

---

## [0.1.0] - 2026-11-10
### Hinzugefügt
- Grundlegende modulare Lernplattform für Fachinformatiker Anwendungsentwicklung (AP1).
- Lokaler Speicherstatus mit Validierung und Schutz gegen fehlerhafte Importe.
- JSON-Export- und Importfunktion für den Lernfortschritt.
- Quellenregister (`sources/catalog.json`) mit Quellennachweisen für alle Fachfragen.
- Wiederholungs-Queue für falsche Antworten und Spaced-Repetition-Priorisierung.
- 5-Minuten Kurzprüfung (Exam-Session) mit Zeitmessung und Ergebnisbewertung.
- Tagesagenda für priorisiertes Lernen ("Heute üben").
- GitHub Actions Workflow für automatisches Deployment auf GitHub Pages.

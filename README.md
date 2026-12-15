# IHK Lernplattform

Eine statische Lernplattform für IHK-relevante Inhalte mit lokalem Browser-State, modularem Aufbau und GitHub Pages-Hosting.

https://arman-kandel.github.io/Fachinformatiker-Anwendungsentwicklung/

## Funktionen

- modulare Lernpfade für AP1 und AP2
- lokale, browser-basierte Persistenz ohne Backend
- JSON-Export und validierter Import des lokalen Lernstands
- Spielmünzen werden lokal gespeichert und exportiert; alte XP-Guthaben werden verlustfrei 1:1 migriert
- Münz-Shop mit freischaltbaren Cockpit-Themes und Antwort-Animationen; keine Echtgeldkäufe, Zufallskäufe oder Prüfungsvorteile
- Quellenbelege je Lernmodul und Frage
- gemischte Antwortreihenfolge sowie Single-Choice, Richtig/Falsch, Mehrfachauswahl, Freitext und Sortieraufgaben
- Wiederholungs-Queue für falsch beantwortete Fragen
- Mastery-Status, zeitbegrenzte Kurzprüfung und Ergebnisreview
- Tagesagenda mit priorisierten Wiederholungen und offenen Fragen
- kontrastreiches Lern-Cockpit mit vier gruppierten, farbigen Menüs und einem dauerhaft sichtbaren Münzstand
- statische Auslieferung über GitHub Pages

Gespeicherte Einzelantworten aus älteren Versionen bleiben als numerische Antworten erhalten. Neue Antworttypen werden zusätzlich als Listen oder Textwerte lokal gespeichert.

## Lokale Entwicklung

```bash
.\start.bat
```

## Build und Qualitätscheck

```bash
npm run check
```

## GitHub Pages

1. Repository in GitHub öffnen.
2. In den Einstellungen auf "Pages" gehen.
3. Als Quelle "GitHub Actions" auswählen.
4. Der Workflow in `.github/workflows/deploy-pages.yml` baut das Projekt automatisch nach jedem Push auf `main`.
5. Die Live-URL folgt dem Muster:
   `https://<github-username>.github.io/<repository-name>/`

> Die App ist bewusst statisch gehalten und speichert alle Lernzustände lokal im Browser.

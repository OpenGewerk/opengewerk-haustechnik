# Sicherheitsmodell

Was OpenGewerk Haustechnik schützen soll, vor wem, wie sie das tut und wo der Schutz aufhört. Gedacht für alle, die eine Instanz betreiben, prüfen oder daran bauen. Eine Sicherheitslücke bitte nicht öffentlich melden, der Weg steht in der [SECURITY.md](https://github.com/OpenGewerk/.github/blob/main/SECURITY.md).

Anmeldung, Rechte, Abgleich, Dateispeicher und Sicherung kommen aus dem Fundament, das auch die Handwerkersoftware trägt. Deren [Sicherheitsmodell](https://github.com/OpenGewerk/opengewerk/blob/main/docs/sicherheit.md) gilt dafür mit. Welche Daten über Beschäftigte die Anwendung hält und wer sie sieht, steht in der [Verfahrensbeschreibung](verfahrensbeschreibung/Verfahrensbeschreibung.md).

## Was gelten muss

1. Ein Betreiber sieht und ändert nur seine eigenen Daten, auch wenn mehrere auf einer Instanz liegen.
2. Innerhalb eines Betreibers sieht jede Person nur die Liegenschaften ihrer Bereiche, im Büro wie auf dem Telefon.
3. Wer angemeldet ist, kann nur, was seine Rolle erlaubt. Das gilt für die Oberfläche, die Schnittstelle und den Abgleich der Geräte gleichermaßen.
4. Ein Nachweis lässt sich nach der Unterschrift nicht mehr ändern. Eine Berichtigung ist ein neuer Nachweis, und der alte bleibt lesbar.
5. Wer ohne Anmeldung ein Etikett scannt, erfährt den Raum und die Kategorien für eine Störung, sonst nichts über den Betreiber.
6. Passwörter, Zugangsdaten und die Codes von Türen und Schlüsselkästen sind aus einer Kopie der Datenbank allein nicht lesbar.
7. Ohne den privaten Schlüssel des Betreibers der Instanz kann niemand eine verschlüsselte Sicherung lesen.
8. Bei einem Start aus dem Paket einer Fassung läuft nur, was der Release-Workflow dieses Repositorys gebaut und signiert hat.

## Wo Vertrauen aufhört

| Von | Nach | Was hinübergeht | Was es prüft |
| --- | --- | --- | --- |
| Browser und Geräte | Anwendung | Anmeldung, Anfragen, Dateien | TLS am Reverse Proxy, Sitzung, Prüfung der Herkunft, ein Recht je Route, Prüfung jedes Felds, Grenzen für Größe und Zahl der Anfragen |
| Jemand ohne Anmeldung | Seite eines Etiketts | Störmeldung, Foto, auf Wunsch eine E-Mail-Adresse | Die Leitung muss die Seite einschalten. Grenzen je Adresse und je Etikett, dieselbe Antwort für jedes Etikett, das keine Meldung annimmt |
| Kalender-App | Kalender-Abo | Eigene Termine einer Person | Eine Adresse mit 32 zufälligen Bytes, von der die Instanz nur die Prüfsumme hält. Sie lässt sich jederzeit beenden |
| Geräte ohne Netz | Abgleich | Änderungen aus Stunden oder Tagen | Dieselben Rechte und Regeln wie an den Routen, noch einmal auf dem Server geprüft. Was nicht gilt, kommt als Konflikt zurück |
| Anwendung | Datenbank | Abfragen im Namen eines Betreibers und einer Person | Eine Datenbankrolle ohne Eigentum an den Tabellen, Row-Level Security je Betreiber und je Bereich, Trigger für Nachweise und das Änderungsprotokoll |
| Hochgeladene Dateien | Dateispeicher | Dokumente, Fotos, Tabellen für den Import | Größe und Art, bei Dokumenten und Fotos der Virenscanner ClamAV, solange er nicht abgeschaltet ist |
| Anwendung | Renderer | HTML für ein PDF | Ein Netz ohne Internet und ohne Datenbank, ein Token, eine Policy, die dem Dokument jedes Nachladen verbietet |
| Anwendung | Mailserver, Push-Dienste | Nachrichten | Geprüfte Zertifikate bei TLS. Eine Push-Nachricht nennt keine Person, keinen Ort und keinen eingetippten Text |
| GitHub | Instanz | Neue Fassungen | Signatur über Sigstore, geprüft gegen den Release-Workflow und den Tag, dazu der Digest jedes Abbilds |

## An wen wir denken

- jemanden im Internet, der die Adresse einer Instanz kennt oder ein Etikett abfotografiert hat
- einen Beschäftigten, der mehr sehen oder ändern will, als Rolle und Bereich erlauben
- jemanden, der einen unterschriebenen Nachweis nachträglich passend machen will, auch aus der Leitung
- einen Prüfer von außen mit einem befristeten Zugang
- einen anderen Betreiber auf derselben Instanz
- jemanden, der eine präparierte Datei schickt
- jemanden, der eine Sicherung oder eine Kopie der Datenbank in die Hände bekommt
- jemanden, der ein Abbild oder ein Paket auf dem Weg zur Instanz austauscht

Nicht abgewehrt wird, wer schon Zugang zum Server, zur `.env` oder zu Docker hat. Diese Person kann alles, was der Betreiber der Instanz kann.

## Grundsätze im Entwurf

| Grundsatz | In OpenGewerk Haustechnik |
| --- | --- |
| Im Zweifel nein | Eine Route ohne Angabe eines Rechts wird abgelehnt. Eine Abfrage ohne Betreiber liefert nichts, eine ohne Person keine Zeile mit Ort. Selbst registrieren kann sich niemand |
| Jeder Zugriff wird geprüft | Ein Guard steht vor jeder Route. Ein Test zählt alle Routen auf und meldet jede ohne Recht; die ohne Anmeldung stehen in einer Liste, die niemand nebenbei verlängert |
| So wenig Rechte wie möglich | Die Anwendung kann das Schema nicht ändern. Jeder Container gibt alle Sonderrechte von root ab (`cap_drop: ALL`, `no-new-privileges`); braucht ein Dienst einzelne davon, stehen sie mit Grund in `docker/compose.yaml` |
| Mehr als eine Hürde | Rechte prüft der Server, die Grenzen von Betreiber und Bereich zusätzlich die Datenbank. Für die Leitung und den Bereich der Instanz ist ein zweiter Faktor Pflicht |
| Sichere Voreinstellung | Die Anwendung lauscht nur auf `127.0.0.1`. Der erste Start erzeugt jedes Passwort und jeden Schlüssel selbst. Die Meldeseite eines Etiketts ist aus, bis die Leitung sie einschaltet |
| Wenig gemeinsam | Renderer und Virenscanner haben eigene Netze. Zugangsdaten sind je Betreiber versiegelt |
| Offener Entwurf | Code, Konzept und diese Seite sind öffentlich. Geheim sind nur Passwörter und Schlüssel |

## Häufige Fehler und was dagegen getan ist

| Fehler | Maßnahme |
| --- | --- |
| Zugriff auf fremde Datensätze | Row-Level Security, erzwungen auch für den Eigentümer der Tabellen. Verweise zwischen Datensätzen laufen über Betreiber und Kennung zusammen. Tests fragen den Katalog der Datenbank und finden eine Tabelle mit Ort, der die Grenze ihres Bereichs fehlt |
| Nachträglich geänderte Nachweise | Ein Trigger lehnt Ändern und Löschen ab, für jede Rolle der Datenbank. Erst nach Ablauf der Aufbewahrung kann die Leitung ihn löschen lassen. Zum Nachweis gehört ein Fingerabdruck über seinen eingefrorenen Stand, zur Unterschrift einer über die gezeigte Seite |
| SQL-Injection | Abfragen entstehen über Drizzle, und Werte aus einer Anfrage gehen als gebundene Parameter hinein |
| Eingeschleuster Code im Browser (XSS) | React maskiert Ausgaben, und die Content-Security-Policy erlaubt nur Skripte und Stile der eigenen Adresse |
| Anfragen von fremden Seiten (CSRF, Clickjacking) | Prüfung der Herkunft, kein Einbetten in Rahmen |
| Erratene oder gestohlene Passwörter | Argon2id, mindestens zwölf Zeichen, begrenzte Versuche, zweiter Faktor oder Passkey, eine Geräteliste mit Widerruf |
| Schwache oder selbst gebaute Verschlüsselung | Veröffentlichte Verfahren aus Node.js, `@node-rs/argon2`, age und Sigstore: AES-256-GCM für gespeicherte Zugangsdaten und Codes, SHA-256 für Prüfsummen, Zufall aus dem Betriebssystem |
| Überlastung durch große oder viele Anfragen | Grenzen je Pfad am Proxy und in der Anwendung, Grenzen für gleichzeitige Uploads. Fotos von außen belegen nie beide Plätze des Virenscanners |
| Bekannte Lücken in fremdem Code | Dependabot meldet sie für Pakete, Abbilder und Actions. Pakete sind über `pnpm-lock.yaml` festgelegt, Abbilder über ihren Digest, das Fundament auf einen Commit seines `main` |
| Fehler, die keiner gesehen hat | Tests zu jeder Funktion und Korrektur, CodeQL und ein Security-Review an jedem Pull Request |

## Was bleibt

- **Einen veröffentlichten Prüfbericht gibt es noch nicht.** Im Oktober 2026 wurden die Störmeldung ohne Anmeldung, Anmeldung und Konten, Dateien, die Trennung der Betreiber und Bereiche und der Betrieb geprüft ([#360](https://github.com/OpenGewerk/opengewerk-haustechnik/issues/360)). Die Befunde sind seit 0.1.10 behoben, die Zusammenfassung steht noch aus.
- Das Telefon hält Daten ohne Netz im Browser, und die Anwendung verschlüsselt sie dort nicht. Dazu gehört auch der Code eines Zugangs, solange die Person an der Liegenschaft offene Arbeit hat. Vor dem Zugriff schützen die Bildschirmsperre und die Verschlüsselung des Geräts. Abmelden löscht die Daten.
- Wer die Adresse eines Kalender-Abos kennt, liest den Kalender. Sie gehört behandelt wie ein Passwort; wer sie verloren hat, erzeugt unter „Konto“ eine neue.
- Der Dienst für Aktualisierungen braucht den Socket von Docker und damit weitreichende Rechte auf dem Server. Er hat deshalb keinen Port und ein eigenes Netz, siehe [Betrieb](betrieb.md#aktualisieren).
- Wer Rechte des Eigentümers in der Datenbank hat, kann Trigger abschalten und das Änderungsprotokoll neu schreiben. Auffallen kann das nur im Vergleich mit einer älteren Sicherung.
- Die nächtliche Sicherung ist erst verschlüsselt, wenn der Betreiber der Instanz einen Schlüssel einträgt, siehe [Sichern und zurückspielen](betrieb.md#sichern-und-zurückspielen).
- Die Verschlüsselung zum Mailserver wird in den Einstellungen gewählt. Sie lässt sich abschalten, gedacht für einen Mailserver im eigenen Netz.
- Wer aus dem Quelltext statt aus dem Paket einer Fassung startet, baut selbst. Eine Signatur gibt es dann nicht zu prüfen.

Wer etwas baut, das ohne Anmeldung erreichbar ist, mit einem weiteren Server spricht oder mehr Rechte braucht, ergänzt diese Seite im selben Pull Request.

# Update

Unter **Aktualisierung** im Bereich der Instanz steht, welche Fassung läuft und ob es eine neuere gibt. Die Instanz sieht dafür einmal am Tag auf GitHub nach. Aktualisiert wird nur, wenn du den Knopf drückst und mit Passwort und Code bestätigst. Dann sichert die Instanz zuerst Datenbank und Dateispeicher, lädt die neue Fassung, prüft ihre Signatur, holt die Abbilder, migriert und startet neu. Für etwa eine Minute ist sie dabei nicht erreichbar. Wie es ausging, steht danach auf der Seite, im Protokoll der Instanz und im Änderungsprotokoll jedes Betreibers, und die Verwaltung der Instanz bekommt eine E-Mail.

Das geht auf einem Linux-Server mit einem Paket aus einem Release, ab der Fassung 0.2.9. Auf diese Fassung aktualisierst du einmal von Hand mit ihrem Paket, so wie unten beschrieben, danach geht es über den Knopf. Unter Docker Desktop auf Windows oder macOS und in einem Checkout des Quelltexts aktualisierst du immer von Hand, unter Windows in Git Bash, nicht in PowerShell oder cmd.

## Von Hand

Ein Update ist derselbe Befehl wie die Installation. Er migriert die Datenbank und tauscht erst danach die laufenden Container. Scheitert die Migration, arbeitet die Instanz auf dem Stand davor weiter.

**Mit einem Paket aus einem Release:**

1. Im Ordner der Installation sichern: `docker compose -f docker/compose.yaml --profile backup run --rm backup backup.sh`
2. Das Paket der neuen Fassung von der Seite des Releases laden und gegen seine Signatur prüfen, wie es dort steht.
3. In den Ordner über der Installation entpacken, etwa nach `/opt`: `tar --no-same-owner -xzf opengewerk-haustechnik-X.Y.Z.tar.gz -C /opt`. Das Paket legt den Inhalt in den Ordner `opengewerk-haustechnik` und überschreibt dort die Dateien der alten Fassung; die `.env` bleibt. Heißt der Ordner deiner Installation anders, entpackst du an einen anderen Ort und kopierst den Inhalt von `opengewerk-haustechnik` über deinen.
4. Im Ordner der Installation starten: `sh docker/start.sh`. Er holt die Abbilder der neuen Fassung, migriert und startet danach.
5. Im Browser anmelden und nachsehen, ob alles steht.

**In einem Checkout des Quelltexts:**

1. Vorher sichern: `docker compose -f docker/compose.yaml --profile backup run --rm backup backup.sh`
2. Den neuen Stand holen: `git pull` und danach `git submodule update --init`
3. Starten: `sh docker/start.sh`. Er baut das Abbild aus dem Quelltext neu.
4. Im Browser anmelden und nachsehen, ob alles steht.

## Auf den Geräten

Ein Gerät, auf dem die Anwendung offen ist, übernimmt die neue Fassung von selbst und lädt die Seite dafür einmal neu: beim nächsten Öffnen, wenn die Seite in den Hintergrund geht, oder beim Wechsel auf eine andere Seite. Solange ein Formular Eingaben hält, die nicht gespeichert sind, eine Unterschrift läuft oder das Gerät kein Netz hat, bleibt es bei seiner Fassung. So wird niemandem ein Formular unter den Händen ausgetauscht. Eine Seite, die lange offen steht, etwa auf einem Tablet im Technikraum, fragt jede Stunde nach einer neuen Fassung.

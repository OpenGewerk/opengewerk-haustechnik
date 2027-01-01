# Betrieb

Wie eine Instanz installiert, gesichert, zurückgespielt und aktualisiert wird, was davor gehört und wie sie neben OpenGewerk läuft. Den kürzesten Weg zur laufenden Instanz zeigt die [README](../README.md#schnellstart).

Eine Installation startet mit einem Befehl, aus einem Checkout mit dem Submodul (siehe [Entwicklung](entwicklung.md)):

```bash
sh docker/start.sh
```

Gebraucht werden Docker Engine ab 28.3.3 und Docker Compose ab 2.22; mit einer älteren Engine bricht `start.sh` ab, bevor es etwas holt oder einrichtet, beim ersten Start wie bei einem Update und nach dem Rückspielen. Vor 28.0.0 erreichen Rechner im selben Netz Ports, die nur auf `127.0.0.1` liegen, und 28.2.0 bis 28.3.2 öffnen sie nach einem Neuladen von firewalld wieder (CVE-2025-54388).

Beim ersten Mal legt das Skript `docker/.env` an, erzeugt jeden Schlüssel und fragt nach der Adresse, unter der die Instanz im Browser geöffnet wird; ohne Terminal kommt sie aus `HAUSTECHNIK_ADDRESS`. Ausgegeben werden nur Namen, nie ein Wert. Danach baut es das Abbild, spielt die Migrationen ein und startet erst dann die Anwendung, in der Reihenfolge eines Updates. Eine leere Instanz zeigt im Browser die Ersteinrichtung, die nach dem Einrichtungscode aus `docker/.env` fragt und den Betreiber, das erste Konto und dessen zweiten Faktor anlegt. Die Skripte dahinter sind die des Fundaments (`upstream/opengewerk/docker`); was sie über diese Anwendung wissen müssen, steht in `docker/application.env` und `docker/compose.yaml`.

## Aktualisieren

Ein Update ist derselbe Befehl, nach `git pull` und `git submodule update --init`. Er baut das Abbild neu, migriert und tauscht erst danach die laufenden Container; scheitert die Migration, arbeitet die Instanz auf dem Stand davor weiter.

**Eine neue Hauptfassung von PostgreSQL.** Die Datenbank läuft auf PostgreSQL 19. Eine Installation auf 18 zieht ihren Cluster beim nächsten `sh docker/start.sh` selbst um, bevor die Datenbank startet, mit `pg_upgrade` aus den Diensten `postgres-previous` und `postgres-upgrade`. Der Cluster von 18 bleibt dabei unverändert als Weg zurück liegen. Scheitert der Umzug, hält der Start an, und eine Datenbank, die vorher lief, läuft wieder auf 18. Bis der alte Cluster entfernt ist, liegt die Datenbank zweimal auf der Platte; fehlt dafür der Platz, zieht der Start nichts um und sagt es. Läuft die neue Fassung, werden der alte Cluster und die Programme von 18 von Hand entfernt, vorher eine Sicherung:

```bash
docker compose -f docker/compose.yaml exec postgres rm -rf /var/lib/postgresql/18
docker volume rm opengewerk-haustechnik_postgres-18
```

Was zu tun ist, wenn der Cluster von 18 nach dem Umzug noch einmal lief, und wie der Weg zurück geht, steht in der Anleitung zum Betrieb des Fundaments, Abschnitt [„Eine neue Hauptfassung von PostgreSQL“](https://github.com/OpenGewerk/opengewerk/blob/main/docs/betrieb.md#eine-neue-hauptfassung-von-postgresql); dort heißt das Volume `opengewerk_postgres-18`, hier `opengewerk-haustechnik_postgres-18`.

**Aus einer Fassung, ohne Quelltext.** Zu jeder Fassung gibt es auf der Seite des Releases das Paket `opengewerk-haustechnik-<fassung>.tar.gz` mit seiner Prüfsumme: der Ordner `docker` und die Skripte des Fundaments, mit denen er startet, und in seiner `compose.yaml` steht die Fassung an der Stelle von `source`. Entpackt mit `tar --no-same-owner -xzf opengewerk-haustechnik-<fassung>.tar.gz` und im Ordner `opengewerk-haustechnik` gestartet mit demselben `sh docker/start.sh`, holt es die Abbilder dieser Fassung für x86_64 und ARM64 aus ghcr.io, statt zu bauen; ein Update ist das neue Paket an derselben Stelle und derselbe Befehl, die `.env` bleibt. Die Abbilder, seit 0.2.9 neben Anwendung und Sicherung auch das des Dienstes für Aktualisierungen, sind ohne Schlüssel über Sigstore signiert, und seit 0.2.0 nennt die `compose.yaml` eines Pakets sie mit ihrem Digest, genau die Bytes, die der Release gebaut und signiert hat (opengewerk#687). Bevor `start.sh` sie holt, prüft es mit `cosign` ihre Signatur gegen den Workflow "Release" dieser Fassung; schlägt das fehl, wird nichts geholt und nichts gestartet. Ohne `cosign` auf der Maschine sagt der Start, wie man von Hand prüft, und läuft weiter. Ein solches Paket startet immer seine eigene Fassung: `HAUSTECHNIK_VERSION` in der `.env` gilt nur für einen Checkout. Den Release schreibt der Workflow "Release" zu einem Tag `v<fassung>` auf `main`, das Paket packt `docker/pack-kit.sh`, und der Lauf "Installationspaket" der CI packt und startet es bei jedem Pull Request ohne den Quelltext daneben. Ein zweiter Job spiegelt die Abbilder mit ihren Signaturen nach Docker Hub, als `opengewerk/opengewerk-haustechnik`, `opengewerk/opengewerk-haustechnik-backup` und `opengewerk/opengewerk-haustechnik-updater`, dort mit `latest` für die neueste Fassung (#494). Das Paket holt weiter aus ghcr.io, denn Docker Hub begrenzt anonyme Pulls; eine ältere Fassung holt der Workflow "Docker Hub" von Hand nach.

**Aus dem Bereich der Instanz** (#631). Unter „Aktualisierung“ im Bereich der Instanz steht, welche Fassung läuft und ob es eine neuere gibt, mit ihren Versionshinweisen. Dahinter steht der Dienst `updater` aus `docker/compose.yaml`, der des Fundaments, der mit jeder Instanz startet. Er fragt einmal am Tag die API von GitHub nach dem neuesten Release dieses Repositorys; geht das schief, versucht er es nach einer Stunde wieder. Aktualisiert wird nur, wenn jemand aus der Verwaltung der Instanz den Knopf drückt und mit Passwort und Code bestätigt. Dann startet der Dienst einen Container aus seinem eigenen Abbild, neben Compose und nicht darunter, damit er den Neustart übersteht. Der sichert zuerst mit `backup.sh`, ohne das geht nichts weiter. Dann holt er das Paket der neuen Fassung, prüft es mit `cosign verify-blob` gegen den Workflow "Release" genau ihres Tags und legt es Datei für Datei über die Installation; die `.env` bleibt. Dann `sh docker/start.sh` der neuen Fassung. Fertig ist der Lauf erst, wenn die Anwendung über `/health` die neue Fassung nennt. Wie er ausging, zeigt die Seite mit den Schritten und dem Ende des Protokolls; es steht außerdem im Protokoll der Instanz und im Änderungsprotokoll jedes Betreibers, und die Verwaltung der Instanz bekommt eine E-Mail, sofern der Mailserver der Instanz eingerichtet ist.

Der Dienst braucht den Socket von Docker und kann damit auf der Maschine, was root kann; anders geht ein Update nicht. Deshalb erreicht ihn nichts von außen: Er hat keinen Port und ein Netz für sich allein. Mit der Anwendung spricht er nur über zwei Volumes. In `update-requests` schreibt die Anwendung den Auftrag, und nur sie darf dort schreiben; in `update-status` schreibt der Dienst, was er gefunden hat und wie der Lauf steht, und die Anwendung liest es nur. Die Fassung nimmt der Dienst nicht aus dem Auftrag: Es muss die neueste sein, die er selbst gefunden hat, und neuer als die, die läuft. Ein Auftrag, der älter als zehn Minuten ist, startet kein Update.

Das geht nur mit einem Paket aus einem Release, ab 0.2.9, und nur dort, wo der Dienst den Pfad der Installation auf der Maschine kennt. Den schreibt `sh docker/start.sh` auf Linux als `HAUSTECHNIK_DIRECTORY` in die `.env`, nach einem Umzug des Ordners den neuen. Unter Docker Desktop auf Windows oder macOS bleibt er leer, weil die Engine dort andere Pfade sieht als die Konsole. Dann und in einem Checkout sagt die Seite, wie von Hand aktualisiert wird. Läuft Docker ohne root, nennt `DOCKER_SOCKET` in der `.env` seinen Socket, etwa `/run/user/1000/docker.sock`. Was der Dienst tut, zeigt `docker compose -f docker/compose.yaml logs updater`. Auf 0.2.9 selbst aktualisiert eine Instanz einmal von Hand, danach geht es über den Knopf. Beim ersten Release mit diesem Dienst ist sein Paket in ghcr.io noch privat; der Workflow "Release" hält dann an, bis es unter den Paketen der Organisation öffentlich gestellt ist.

**Zurück nach einem Update.** Vor jedes Update gehört eine Sicherung; das Update aus dem Bereich der Instanz macht sie selbst. Sie ist der Weg zurück, wenn ein Update nach der Migration abbricht, beim Neustart oder bei der Prüfung der Fassung, oder wenn eine Migration durchläuft, das Ergebnis aber nicht stimmt. Zurück geht es in dieser Reihenfolge, anders als unter „Sichern und zurückspielen“ unten. Zuerst die neue Fassung anhalten:

```bash
docker compose -f docker/compose.yaml stop app backup-schedule
```

Dann die Sicherung von vor dem Update mit ihrem Namen zurückspielen, noch mit den Dateien der neuen Fassung:

```bash
docker compose -f docker/compose.yaml --profile backup run --rm backup restore.sh <archiv>
```

Hier folgt noch kein `sh docker/start.sh`: Das der neuen Fassung brächte die Datenbank mit ihren Migrationen gleich wieder auf den neuen Stand. Nur wenn `restore.sh` ohne Fehler durchlief, geht es weiter; scheitert es, bleibt die Anwendung angehalten, bis die Ursache behoben und die Sicherung noch einmal zurückgespielt ist. Danach das Paket der alten Fassung an dieselbe Stelle entpacken und erst dann `sh docker/start.sh`. Einzelheiten, auch für den Weg zurück auf eine Fassung, deren Start die Anmeldung nach dem Zurückspielen noch nicht selbst freigibt, stehen in der Anleitung zum Betrieb des Fundaments, Abschnitt [„Aktualisieren“](https://github.com/OpenGewerk/opengewerk/blob/main/docs/betrieb.md#aktualisieren).

**Das Paket selbst ist ebenso signiert**, seit 0.2.5. Es legt fest, welche Abbilder der Start prüft und gegen welchen Workflow, also gehört es vor dem Entpacken geprüft: neben `opengewerk-haustechnik-<fassung>.tar.gz` liegt auf der Release-Seite `opengewerk-haustechnik-<fassung>.tar.gz.sigstore.json`, und `cosign verify-blob` mit dem Befehl aus den Hinweisen jedes Releases bestätigt, dass das Paket aus dem Workflow "Release" genau dieses Tags stammt. Die Prüfsumme daneben sagt nur, dass beides zusammen hochgeladen wurde.

## Sichern und zurückspielen

**Dateien und PDFs.** Was ein Betreiber ablegt, liegt im Dateispeicher, einem eigenen Volume (`files`), unter der Prüfsumme seines Inhalts; die Datenbank hält dazu je Betreiber eine Zeile. Jede Sicherung nimmt Datenbank und Dateispeicher zusammen mit, und das Rückspielen prüft jede Datei gegen ihren Namen. Ein PDF druckt der Renderer, ein Chromium in einem eigenen Container, auf derselben festen Fassung wie im Fundament. Er hängt in einem eigenen, internen Netz allein mit der Anwendung und erreicht weder die Datenbank noch das Internet (opengewerk#686). Er startet von Haus aus mit, weil die Vorlage `COMPOSE_PROFILES=renderer` setzt, und braucht rund 340 MB Arbeitsspeicher und knapp 4 GB auf der Platte. Wer nie ein PDF braucht, schaltet ihn in `docker/.env` mit einem leeren `COMPOSE_PROFILES=` ab; alles andere läuft dann weiter, und wer ein PDF verlangt, bekommt einen Satz, der das sagt. Eine Installation von vor dem Renderer bekommt seine beiden Zeilen beim nächsten `sh docker/start.sh` in ihre `.env`. Die Bytes einer Datei, auf die kein Betreiber mehr verweist und die seit einem Tag niemand abgelegt hat, nimmt die Anwendung einmal am Tag aus dem Speicher, dazu Reste abgebrochener Schreibvorgänge (opengewerk#657); eine Sicherung, die eine solche Datei noch enthält, bringt sie mit ihrer Zeile zurück, und eine ohne Zeile geht am nächsten Tag wieder. Eine geschlossene Instanz räumt nicht auf.

Die Sicherung läuft jede Nacht von selbst, zu der Uhrzeit, die der Bereich der Instanz festlegt, und holt eine verpasste nach. Von Hand sichern, etwa vor einem Update, und eine Sicherung prüfen:

```bash
docker compose -f docker/compose.yaml --profile backup run --rm backup backup.sh
docker compose -f docker/compose.yaml --profile backup run --rm backup verify.sh latest
```

Zum Rückspielen werden zuerst die Anwendung und die nächtliche Sicherung angehalten, dann wird zurückgespielt, und erst wenn beides ohne Fehler durchlief, startet `sh docker/start.sh` die Instanz wieder (#628). Das führt wie nach einem Update die Migrationen aus, falls die Sicherung von einer älteren Fassung stammt. Die Anmeldung, die `restore.sh` der Anwendung für die Dauer des Rückspielens nimmt, gibt es nach einem vollständigen Lauf selbst zurück, nach einer älteren Sicherung aber erst nach diesen Migrationen:

```bash
docker compose -f docker/compose.yaml stop app backup-schedule &&
  docker compose -f docker/compose.yaml --profile backup run --rm backup restore.sh latest &&
  sh docker/start.sh
```

Bei einem verschlüsselten Archiv braucht `restore.sh` den privaten Schlüssel, mit denselben Schaltern `-v` und `-e` vor `backup restore.sh latest` wie unten beim Prüfen. Für die Datei gilt dasselbe wie dort: lesbar nur für root, bei Docker ohne root nur für den Benutzer, unter dem es läuft, und nach dem Rückspielen wird sie gelöscht.

Eine Datei, die in der Sicherung beschädigt ist, findet `restore.sh`, bevor es etwas ändert; Datenbank und Dateispeicher bleiben dann, wie sie waren, und `sh docker/start.sh` startet die Instanz auf dem alten Stand, oder es wird eine andere Sicherung zurückgespielt. Bleibt ein Rückspielen dagegen auf halbem Weg stehen, startet `sh docker/start.sh` weder die Anwendung noch die nächtliche Sicherung und sagt das, und eine Sicherung von Hand lehnt `backup.sh` ebenso ab, damit kein halber Stand zur neuesten Sicherung wird. Dann die Ursache beheben und die drei Befehle oben noch einmal ausführen; ihre Anmeldung bekommt die Anwendung erst mit einem vollständigen Lauf zurück.

**Der Schlüssel der Sicherung.** Verschlüsselt wird ein Archiv nur, wenn `BACKUP_AGE_RECIPIENT` in `docker/.env` einen öffentlichen Schlüssel nennt (age). In einer neuen Installation ist der Wert leer, und die Archive liegen unverschlüsselt auf dem Ziel. Ein verschlüsseltes öffnet nur der private Schlüssel dazu. Das Paar legt dieser Befehl an, am besten auf einem anderen Rechner mit Docker:

```bash
docker run --rm --network none --log-driver none --entrypoint age-keygen ghcr.io/opengewerk/opengewerk-haustechnik-backup:0.3.0 -pq
```

Das Abbild von `0.3.0` genügt, auch wenn eine neuere Fassung läuft; eine ältere Instanz wird vorher aktualisiert. Wie man vorher die Signatur des Abbilds prüft, steht in den Hinweisen des Releases (`cosign verify`). Mit `-pq` entsteht ein Schlüssel, der auch einem Quantencomputer standhalten soll.

- Der private Schlüssel ist die Zeile, die mit `AGE-SECRET-KEY-PQ-1` beginnt. Er steht nur in dieser Ausgabe und gehört gleich an einen sicheren Ort, etwa in einen Passwortmanager, nicht auf den Server. Geht er verloren, lässt sich kein Archiv mehr öffnen, das für ihn verschlüsselt ist.
- Der öffentliche beginnt mit `age1pq1` und ist rund 2.000 Zeichen lang. Er kommt vollständig in eine Zeile, als `BACKUP_AGE_RECIPIENT` in `docker/.env`. Danach `sh docker/start.sh` ausführen: Bis dahin läuft die nächtliche Sicherung mit dem alten Wert weiter, während eine von Hand schon den neuen nimmt. Ist `BACKUP_AGE_RECIPIENT` auch in der Umgebung der Shell gesetzt, gilt der Wert von dort und nicht der aus der `.env`; dann vorher `unset BACKUP_AGE_RECIPIENT` ausführen. Ältere Archive ändern sich nicht: Was bisher unverschlüsselt auf dem Ziel liegt, bleibt es, bis die Aufbewahrung (`BACKUP_KEEP`) es löscht oder man es selbst tut. Prüfen und zurückspielen lässt sich so eines danach mit `-e BACKUP_AGE_RECIPIENT=` vor `backup verify.sh haustechnik-2026-12-01T020000Z.tar.gz` oder ebenso vor `backup restore.sh`, mit dem Namen des eigenen Archivs: Der Schlüssel gilt dann für diesen einen Lauf als nicht gesetzt, und die Prüfsumme wird weiter verglichen.

**Prüfen, ob der private Schlüssel passt.** Von Hand sichern und das Archiv mit ihm öffnen lassen. Die Datei mit dem privaten Schlüssel, hier `/root/schluessel.txt`, liegt nur für diese Prüfung auf dem Server, lesbar allein für root (`chmod 600`), und wird danach gleich gelöscht. Läuft Docker ohne root, liegt sie stattdessen im Verzeichnis des Benutzers, unter dem es läuft, und nur er kann sie lesen; im Befehl steht dann dieser Pfad statt `/root/schluessel.txt`. Bliebe sie neben den Archiven liegen, schützte die Verschlüsselung vor niemandem, der an diesen Server kommt.

```bash
docker compose -f docker/compose.yaml --profile backup run --rm backup backup.sh &&
  docker compose -f docker/compose.yaml --profile backup run --rm \
    -v /root/schluessel.txt:/schluessel.txt:ro \
    -e BACKUP_AGE_IDENTITY=/schluessel.txt \
    backup verify.sh latest
```

**Von einem älteren Schlüssel umsteigen.** Ein Schlüssel mit rund 60 Zeichen gilt weiter, aber was er verschlüsselt, könnte ein künftiger Quantencomputer lesen, auch in einer Kopie, die jemand heute mitnimmt (#749). Bei jeder Sicherung mit ihm, beim Prüfen und beim Zurückspielen steht deshalb eine englische Warnung von age im Protokoll. Zum Umsteigen ein neues Paar anlegen, den öffentlichen Schlüssel ersetzen, `sh docker/start.sh` ausführen und prüfen, alles wie oben. Der alte private Schlüssel wird gebraucht, solange es Archive gibt, die mit dem alten verschlüsselt sind, auch in Kopien an einem anderen Ort. Wer ein neues Archiv ohne das Abbild der Sicherung öffnet, braucht age ab Fassung 1.3.

Wohin ein Archiv gehört, steht in `docker/.env.example`. Die Archive heißen nach der Datenbank (`haustechnik-<zeit>.tar.gz`), ein Ziel lässt sich also mit einer Installation von OpenGewerk teilen: jede Anwendung findet, behält und löscht nur ihre eigenen. Das gilt auch für ein Archiv, das statt `latest` mit seinem Namen genannt wird: eines der anderen Anwendung lehnen `restore.sh` und `verify.sh` ab, bevor sie die Datenbank fragen.

Zurückgespielt wird nur ein Archiv, das diese Instanz selbst geschrieben hat: jede Sicherung hält Name und Prüfsumme ihres Archivs im Volume `backup-status` fest, und `restore.sh` und `verify.sh` prüfen ein Archiv dagegen, bevor sie es lesen. Ist eine Installation verschlüsselt, lehnen sie ein unverschlüsseltes Archiv ab. Auf einer neuen Maschine, die dieses Verzeichnis nicht hat, und für Archive von vor dieser Fassung steht der Schalter `--skip-origin-check` vor dem Archiv; er hebt beide Prüfungen auf, also nur für ein Archiv, dessen Herkunft man kennt:

```bash
docker compose -f docker/compose.yaml --profile backup run --rm backup restore.sh --skip-origin-check <archiv>
```

Einzelheiten in der Anleitung zum Betrieb des Fundaments, Abschnitt [„Sicherung und Rückspielen“](https://github.com/OpenGewerk/opengewerk/blob/main/docs/betrieb.md#sicherung-und-rückspielen).

## Weitere Einstellungen

**Speicher.** Die Anwendung hat eine Speichergrenze von 4 GB, ihr Heap endet bei drei Vierteln davon. Läuft sie voll, startet Docker die Anwendung neu, statt dass der Kernel irgendeinen Prozess beendet, womöglich die Datenbank. Auf einer kleineren Maschine gehört die Grenze unter ihren Speicher, mit Platz für Datenbank und Renderer, in `docker/.env`, etwa `HAUSTECHNIK_MEMORY_LIMIT=2g`. Jeder Dienst gibt dazu die Rechte von root ab, die Docker sonst lässt; wo einer etwas behält, steht der Grund an ihm in `docker/compose.yaml`.

**Neben OpenGewerk auf einem Server.** Die Haustechnik hat ein eigenes Compose-Projekt (`opengewerk-haustechnik`), einen eigenen Port (23800 statt 23700), eine eigene Datenbank in einem eigenen PostgreSQL-Container und eigene Volumes, und ihre Variablen beginnen mit `HAUSTECHNIK_`. Davor gehört ein eigener Hostname: ein Browser hält Cookies je Hostname und nicht je Port, zwei Anwendungen unter einem Namen meldeten sich gegenseitig ab.

Die Kommandozeile ist der Rückweg, wenn sich jemand ausgesperrt hat, und der einzige Weg auf einem Rechner ohne Browser. Das Passwort eines neuen Kontos fragt jeder Befehl verdeckt ab; aus einem Skript kommt es aus `HAUSTECHNIK_PASSWORD`, nie aus einem Argument, denn ein Argument steht in der Prozessliste und im Verlauf der Shell.

```bash
docker compose -f docker/compose.yaml exec app node dist/add-staff.js <kennung-des-betreibers> <e-mail> "<name>" technician
docker compose -f docker/compose.yaml exec app node dist/reset-password.js <e-mail>
docker compose -f docker/compose.yaml exec app node dist/appoint-operator.js <e-mail>
docker compose -f docker/compose.yaml exec app node dist/add-tenant.js "<name des betreibers>" <e-mail> "<name der leitung>"
docker compose -f docker/compose.yaml exec app node dist/reset-second-factor.js <e-mail>
```

**Zweiter Faktor verloren.** Wer seinen einzigen zweiten Faktor verloren hat, bekommt ihn von der Leitung unter „Zugänge“ zurückgesetzt („Faktor zurücksetzen“). Arbeitet das Konto auch für einen anderen Betreiber dieser Instanz oder gehört es zu ihrer Verwaltung, geht das nur auf dem Server mit `reset-second-factor`; ebenso für die Leitung des einzigen Betreibers. Die App und alle Passkeys gehen, alle Geräte werden abgemeldet, das Passwort bleibt, und jeder Betreiber, für den das Konto arbeitet, hat es im Änderungsprotokoll. Hat ein Konto einen zweiten Faktor, ändert eine Anmeldung ohne ihn nichts mehr daran: wer sich mit dem Passwort allein angemeldet hat, meldet sich für eine neue App, einen Passkey oder die Bestätigung unter „Konto“ mit dem Passkey oder dem Code aus der App neu an.

**Eine neue E-Mail-Adresse gilt erst mit ihrem Link.** Wer unter „Konto“ eine neue Adresse einträgt oder als Leitung die Adresse eines Zugangs unter „Zugänge“ berichtigt, ändert sie nicht sofort: an die neue Adresse geht über den Mailserver der Instanz ein Link, der einen Tag und einmal gilt, und erst er macht sie zur Adresse des Kontos. Bis dahin meldet sich das Konto mit der bisherigen an, und beide Bildschirme zeigen die wartende Adresse mit „Mail erneut senden“ und „Verwerfen“. Danach steht die Änderung im Änderungsprotokoll jedes Betreibers, für den das Konto arbeitet, und die bisherige Adresse bekommt einen Hinweis. Ohne Mailserver der Instanz ändert sich keine Adresse, der Name schon.

Ein Konto, das nur über seine Adresse gefunden wird, findet die Anwendung nur über eine bestätigte: beim Benennen für die Verwaltung der Instanz, bei `add-staff` und `add-tenant` für ein Konto, das es schon gibt, und beim Einlösen einer Einladung per Link. Bestätigt ist jede Adresse, die es beim Update auf diese Fassung schon gab, jede, die ein Link bestätigt hat, und jede aus einer Einladung per Mail. Eine Einladung per Link legt ein Konto mit einer Adresse an, die noch nicht bestätigt ist; unter „Konto“ geht dafür mit „Adresse bestätigen“ ein Link an sie.

**Grenzen für einen Betreiber** stehen im Bereich der Instanz unter „Einstellungen“, Karte „Betreiber“. „Speicher je Betreiber“ begrenzt, was ein Betreiber im Dateispeicher ablegt, alles zusammen, in GB; leer heißt ohne Grenze, und so beginnt jede Instanz. Ein Betreiber an seiner Grenze bekommt beim Hochladen eine Absage, alle anderen legen weiter ab; Drucke, die der Server erzeugt, fragen diese Grenze nicht, zählen aber mit. Wie viel jeder belegt, steht in der Liste der Betreiber. Arbeiten mehrere Betreiber auf der Instanz, hält eine Grenze einen davon ab, den Speicher für alle zu füllen; ohne sie schützt nur die freie Reserve von 2 GB, die dann für alle zugleich gilt. „Leitungen dürfen weitere Betreiber anlegen“ kommt aus dem Fundament, das einer Leitung erlaubt, höchstens fünf eigene Betreiber anzulegen, solange der Haken gesetzt ist. Die Haustechnik bietet das einer Leitung bisher nicht an; einen weiteren Betreiber legt die Verwaltung der Instanz an, im Bereich der Instanz unter „Betreiber“ oder mit `add-tenant`, und der Haken ändert daran nichts.

Der Lauf der Fristen läuft in der Anwendung, zehn Sekunden nach dem Start und danach jede Minute, und führt die Termine der Pflichten (#25); im Büro sagt `GET /deadlines/run`, wann er einen Betreiber zuletzt durchgegangen ist. Die Dienste für Dateien, PDFs, E-Mail und Push liegen seit #23 im Fundament; E-Mail und Push sind seit #126 gebunden (Abschnitt [Benachrichtigungen](entwicklung.md#benachrichtigungen) der Entwicklung), ihre Jobs laufen wie der Lauf der Fristen jede Minute. Dateispeicher und Renderer sind seit #96 gebunden: der Server nimmt den Inhalt einer Datei unter `PUT /files/<prüfsumme>` von dem an, der Dokumente ablegen darf, und reicht den Renderer an alles, was druckt; die Dokumente, die Etiketten und das PDF eines Nachweises bauen darauf auf. E-Mail und Push gehören zu den Benachrichtigungen. Den Mailserver richtet die Leitung in der Oberfläche ein; ohne ihn geht eine Einladung als Link hinaus.

**Virenscanner.** Seit #723 prüft ClamAV jede hochgeladene Datei, bevor sie gespeichert wird: Dokumente und Fotos aus Büro und Vor-Ort-Ansicht, das Foto einer Störmeldung, auch einer von außen über das Etikett, und den Nachweis einer Qualifikation. PDFs, die die Anwendung selbst erzeugt, etwa ein unterschriebener Ausdruck, gehen nicht durch ihn. Findet er etwas, wird die Datei nicht gespeichert, wer sie geschickt hat, bekommt den Grund genannt, und alle, die Zugänge verwalten, bekommen eine E-Mail und eine Push-Nachricht, einmal je Person und Tag. Die E-Mail nennt den Fund, die Art und Größe der Datei und ihre Prüfsumme, die Push-Nachricht nur, dass eine Datei abgewiesen wurde; keine von beiden nennt, wer die Datei hochgeladen hat; welches Konto die Datei geschickt hat, und jeder weitere Fund des Tages, steht im Log der Anwendung (`docker compose -f docker/compose.yaml logs app`). Ist der Scanner nicht zu erreichen, etwa in der Minute, in der er nach einem Neustart seine Signaturen lädt (beim ersten Start einige Minuten, ohne dass `docker/start.sh` darauf wartet), oder antwortet er mit einem Fehler oder nicht rechtzeitig, wird die Datei für diesmal abgelehnt. Was im Ausgang des Abgleichs liegt, schickt ein angemeldetes Gerät beim nächsten Abgleich noch einmal. Das Foto einer Störmeldung und der Nachweis einer Qualifikation gehen dagegen direkt hoch: Scheitert der Scanner dort, sagt das Formular es, die Meldung oder die Qualifikation ist nicht gespeichert, und wer sie anlegt, schickt sie noch einmal ab. Die Seite von außen über das Etikett versucht ein Foto nur zweimal nach, nach 5 und nach 15 Sekunden; geht es auch dann nicht, sagt sie, dass das Foto nicht angekommen ist, und die Meldung bleibt ohne Foto. Der Dienst `scanner` hält seine Signaturen selbst aktuell und braucht dafür das Internet, über ein eigenes Netz ohne die anderen Dienste; die Anwendung erreicht ihn nur über ein internes Netz der beiden. Seine Grenzen stehen in `docker/scanner/clamd.conf` und reichen weit über die größte Datei, die die Anwendung annimmt (25 MB). Ein Archiv mit Passwort wird abgelehnt, ein PDF mit Passwort nicht. Er braucht rund 1 GiB Speicher, hat eine Grenze von 3,2 GB und prüft höchstens zwei Dateien zugleich, je Betreiber und je Konto eine. Fotos von außen über das Etikett belegen zusammen höchstens einen der beiden Plätze der Instanz und nie den Platz eines Betreibers; solange eines geprüft wird, bleibt für die Beschäftigten aller Betreiber der andere Platz.

Er startet von Haus aus mit. Wer den Speicher nicht hat, schaltet ihn in `docker/.env` mit `SCANNER_REPLICAS=0` ab, mit einem Wert und nicht durch Löschen der Zeile, die `setup.sh` sonst aus der Vorlage nachträgt; bei einer bestehenden Instanz kommt die Zeile so mit dem Update und schaltet den Scanner ein. Ohne Scanner wird jede Datei ungeprüft gespeichert, und das steht dann überall, wo Dateien hereinkommen, für jeden, der Dokumente ablegen darf.

## Reverse Proxy

Vor die Anwendung gehört ein Reverse Proxy mit TLS; sie lauscht absichtlich nur auf `127.0.0.1:23800`. Zwei Vorlagen liegen unter `docker/proxy/`, auch im Installationspaket: [`apache.conf`](../docker/proxy/apache.conf) für Apache 2.4 und [`nginx.conf`](../docker/proxy/nginx.conf) für nginx. Jede ist für sich vollständig, mit der Weiterleitung von HTTP auf HTTPS, dem Zertifikat unter dem Pfad, den certbot anlegt, dem Proxy samt Host, Protokoll und `X-Forwarded-For`, den Grenzen je Pfad und einer Zeitgrenze für lange Drucke. Wie sie eingesetzt wird, steht in ihrem Kopf, und jede Zeile, die zur eigenen Instanz passen muss, trägt einen Kommentar. Der Name darin ist `haustechnik.example.org`: neben OpenGewerk braucht die Haustechnik einen eigenen Hostnamen (siehe oben). Die Gründe stehen ausführlich in der Anleitung zum Betrieb des Fundaments, Abschnitt [„Reverse Proxy“](https://github.com/OpenGewerk/opengewerk/blob/main/docs/betrieb.md#reverse-proxy); hier steht, was man beim Einrichten wissen muss.

**`X-Forwarded-For` wird ergänzt, nicht durchgereicht.** Die Grenzen je Adresse, etwa für falsche Passwörter, zählen nach dem letzten Eintrag dieses Headers, und das ist der, den der Proxy selbst anhängt. Reicht er den Header nur weiter, wählt ein Client seine Adresse selbst, und alle Anfragen ohne den Header teilen sich einen Zähler: dann sperren wenige Fehlversuche eines Fremden die Anmeldung für alle. Apache mit `ProxyPass` und Caddy hängen von sich aus an, nginx nur mit `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. Die Vorlage für nginx hat die Zeile im `server`-Block; bekommt dort ein `location`-Block ein eigenes `proxy_set_header`, erbt er sie nicht mehr. Ob es stimmt, zeigt nach einer Anmeldung „Konto“ unter „Angemeldete Geräte“: dort steht beim eigenen Gerät die Netzadresse, von der es kam.

**Der Proxy begrenzt Anfragen je Pfad.** Überall reichen 2 MB, groß wird es nur, wo eine Datei kommt. Dort setzt die Anwendung die eigentliche Grenze selbst, mit einem Satz dazu, und liest eine Datei erst, wenn feststeht, wer sie schickt:

| Pfad | Anwendung | Proxy |
| --- | --- | --- |
| `/files/`, Dokumente und andere Dateien der Ablage | 25 MB | 50 MB |
| `POST /sync`, der Postausgang eines Geräts | 8 MB je Übertragung | 50 MB |
| `/imports/`, Import aus Tabellen | 10 MB die Tabelle, 16 MB mit ihrer Zuordnung | 50 MB |
| `PUT /fault-reports/photos/<prüfsumme>`, das Foto einer Meldung | 25 MB | 50 MB |
| `PUT /qualifications/certificates/<prüfsumme>`, der Nachweis einer Qualifikation | 25 MB | 50 MB |
| `POST /pdf-checks`, ein PDF unter „PDF prüfen“ | 25 MB | 50 MB |
| `PUT /fault-reports/by-label/<code>/photo/<beleg>`, das Foto einer Meldung über ein Etikett | 10 MB | 12 MB |

Das Foto über ein Etikett kommt ohne Anmeldung; die Anwendung nimmt es nur zu einer Meldung an, die gerade angekommen ist, und der Proxy lässt dort nur knapp mehr durch als sie. Was der Proxy ablehnt, kommt als 413 ohne Satz an, und ein Postausgang, der daran scheitert, bleibt hängen, bis der Proxy es durchlässt. nginx nimmt ohne Angabe nur 1 MB an. Apache wendet `LimitRequestBody` auf eine Anfrage, die es mit `ProxyPass` weiterreicht, gar nicht an; die Vorlage vergleicht deshalb mit mod_rewrite die Länge, die eine Anfrage angibt.

**Ein Druck darf dauern.** Der Renderer bekommt für ein PDF bis zu 60 Sekunden, und das Buch einer Anlage oder das Verzeichnis mit den Nachweisen dahinter druckt jeden Nachweis, der noch keinen Druck hat. nginx bricht ohne Angabe nach 60 Sekunden mit 504 ab, Apache nach seinem `Timeout`, von Haus aus ebenfalls 60 Sekunden; die Vorlagen warten 600.

**Die offene Leitung** unter `/sync/changes` braucht hinter den Vorlagen nichts; was ein eigener Proxy wissen muss, steht unten unter [„Änderungen sofort anzeigen“](#änderungen-sofort-anzeigen-die-offene-leitung).

**Sicherheits-Header und Cache sind Sache der Anwendung.** Sie setzt `Strict-Transport-Security`, `Content-Security-Policy` und die übrigen Sicherheits-Header selbst, ein zweiter aus dem Proxy wäre falsch und nicht strenger. Der Proxy setzt keinen davon ein zweites Mal, ersetzt `Cache-Control` nicht und speichert keine Antwort zwischen; setzt er über eine globale Vorgabe Header, nimmt er sie für diese Instanz heraus. Ob jeder genau einmal ankommt, zeigt `curl -sI https://<adresse>/`.

### Änderungen sofort anzeigen: die offene Leitung

Trägt jemand etwas ein, erscheint es bei allen anderen von selbst. Dafür hält jede sichtbare Seite eine Verbindung zu `GET /sync/changes` offen, über die der Server sofort Bescheid sagt. Kommt sie nicht zustande oder bleibt sie stumm, fragt die Seite alle zehn Sekunden nach. Das geht hinter jedem Proxy und braucht keine Einrichtung; Änderungen erscheinen dann nur etwas später.

**Hinter den Vorlagen unter `docker/proxy/` ist nichts zu tun**, auch nicht hinter ihrem Stand bis 0.3.0.

**Apache 2.4** braucht keine eigene Zeile. `mod_proxy_http` reicht jedes Wort weiter, sobald es da ist, auch wenn `mod_deflate` alle Antworten komprimiert. `flushpackets` hilft hier nicht, die Option wirkt nur bei AJP und FastCGI.

**nginx** sammelt Antworten von Haus aus, lässt es bei dieser aber, weil der Server darum bittet (`X-Accel-Buffering: no`). Nur wenn die eigene Konfiguration diese Bitte mit `proxy_ignore_headers X-Accel-Buffering` übergeht, bleibt die Leitung stumm. Dann kommt dieser Block, den die Vorlage nach 0.3.0 mitbringt, in den `server`-Block für Port 443 neben die anderen `location`-Blöcke:

```nginx
location = /sync/changes {
    proxy_buffering off;
    proxy_pass http://opengewerk_haustechnik;
}
```

`opengewerk_haustechnik` ist der Name des `upstream`-Blocks aus der Vorlage; ohne ihn steht dort `http://127.0.0.1:23800`. Danach prüfen und neu laden:

```sh
nginx -t && systemctl reload nginx
```

Was die Leitung sonst braucht:

- **Eine Zeitgrenze über 30 Sekunden.** Der Server sagt spätestens alle 25 Sekunden etwas, damit kein Proxy die Leitung für tot hält. `ProxyTimeout` und `proxy_read_timeout` stehen von Haus aus auf 60 Sekunden, in den Vorlagen auf 600.
- **Einen freien Platz je sichtbarer Seite.** Eine Seite im Hintergrund legt ihre Leitung auf. Bei Apache belegt jede offene einen der `MaxRequestWorkers`, von Haus aus 150.

**Ob es klappt**, zeigt der Browser: angemeldet die Entwicklerwerkzeuge mit F12 öffnen, unter „Netzwerk“ nach `/sync/` filtern und die Seite neu laden. Nach etwa zehn Sekunden steht dort ein Eintrag `changes`, der offen bleibt, und in seiner Antwort kommt mit jeder Änderung eine Zeile dazu. Kommt stattdessen alle zehn Sekunden ein neuer Eintrag `mark`, läuft der Ersatz: Dann hält der Proxy die Leitung zurück oder trennt sie.

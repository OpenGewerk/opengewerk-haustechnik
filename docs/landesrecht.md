# Das Landesrecht im Katalog

Was das Paket [`landesrecht`](../pakete/landesrecht/README.md) je Land vorschlägt, wie es dazu kommt und woher es
stammt. Wie das Paket aufgebaut ist und was es nicht abdeckt, steht in seiner README.

## Baden-Württemberg

Das Land hat keine eigene Prüfverordnung. Die Prüfungen stehen in drei Sonderbauverordnungen, und
nur dort: Versammlungsstättenverordnung (VStättVO), Verkaufsstättenverordnung (VkVO) und
Garagenverordnung (GaVO). Wer prüft, sagt die Bausachverständigenverordnung (BauSVO): ein von der
obersten Baurechtsbehörde anerkannter Sachverständiger, ein in einem anderen Land anerkannter oder
ein sachkundiger Bediensteter einer Verwaltung für deren eigene Anlagen (§ 1 BauSVO).

| Pflichtart | Gebäudeart | Anlagenarten | Fundstelle | Frist | Wer prüft |
| --- | --- | --- | --- | --- | --- |
| Anlagen einer Versammlungsstätte prüfen lassen | Versammlungs- oder Sportstätte | Lüftungsanlage, Klimaanlage, Rauch- und Wärmeabzug, Druckbelüftungsanlage, Feuerlöschanlage, Wandhydrant, Brandmeldeanlage, Alarmierungsanlage, Sicherheitsstromversorgung, Sicherheitsbeleuchtung | § 37 Abs. 1 Nr. 1 bis 6 VStättVO BW | 3 Jahre | anerkannter Sachverständiger |
| Blitzschutz einer Versammlungsstätte prüfen lassen | Versammlungs- oder Sportstätte | Blitzschutzanlage | § 37 Abs. 4 VStättVO BW | 3 Jahre | Sachkundige |
| Anlagen einer Verkaufsstätte prüfen lassen | Verkaufsstätte | Feuerlöschanlage, Rauch- und Wärmeabzug, Sicherheitsbeleuchtung, Brandmeldeanlage, Sicherheitsstromversorgung | § 30 Abs. 1 VkVO BW | 3 Jahre | anerkannter Sachverständiger |
| Anlagen einer Garage prüfen lassen | Garage | Rauch- und Wärmeabzug, Feuerlöschanlage, Wandhydrant, Sicherheitsbeleuchtung, Sicherheitsstromversorgung, Lüftungsanlage, CO-Warnanlage | § 16 Abs. 1 GaVO BW | 3 Jahre | anerkannter Sachverständiger |

Jede Prüfung kommt vor der ersten Inbetriebnahme, nach einer wesentlichen Änderung und dann
wiederkehrend. Die Frist ist eine Höchstfrist und zählt ab dem Tag der letzten Prüfung; die Berichte
werden mindestens fünf Jahre aufbewahrt. Die Fristen und die Aufbewahrung stehen als Regeln in
`pakete/landesrecht/regeln/baden-wuerttemberg.json`, jede mit `"scope": "DE-BW"` und vom Tag an, seit dem ihr
Paragraf so gilt: 1. Juli 2004 (VStättVO), 1. April 1997 (VkVO) und 1. Februar 2021 (GaVO). Bis
Januar 2021 verlangte die GaVO kürzere Fristen; diese Fassung steht nicht im Paket. Geprüft ist
jede Fundstelle am 14.10.2026 an der aktuellen Gesamtausgabe auf landesrecht-bw.de, Stand der
Änderung vom 12. Juni 2025.

Was eine Verordnung an Größe verlangt, ist keine Gebäudeart und steht im Text der Pflichtart: die
VStättVO gilt für Versammlungsräume ab mehr als 200 Besuchern, Versammlungsstätten im Freien ab
mehr als 1000 und Sportstadien ab mehr als 5000, die VkVO für Verkaufsstätten mit mehr als
2000 m² Verkaufsfläche samt Ladenstraßen, die GaVO für geschlossene Mittel- und Großgaragen ab
100 m² Nutzfläche. Ein kleineres Gebäude bekommt den Vorschlag trotzdem, und der Betreiber verwirft
ihn: ein Vorschlag zu viel wird verworfen, einer zu wenig fällt niemandem auf (ADR 0002, Nachtrag
vom 03.10.2026).

Ebenso steht im Text, was eine Anlagenart weiter fasst als die Verordnung: die VkVO nennt von den
Feuerlöschanlagen nur die Sprinkleranlagen, die GaVO vom Rauchabzug nur den maschinellen und von der
Lüftung nur die maschinelle Zu- und Abluft, die VStättVO vom Wandhydranten nur den an einer nassen
Steigleitung und von den Lüftungsanlagen keine, die einzelne Räume im selben Geschoss unmittelbar ins
Freie be- oder entlüftet. Eine Klimaanlage ist eine Lüftungsanlage.

Die Lüftungs- und CO-Warnanlagen kamen mit der Fassung 1.1.0 als zweite Fassung der Prüfungen in
Versammlungsstätten und Garagen dazu, vom selben Tag an wie die erste, denn ihre Paragrafen nennen sie
seit dem 1. Juli 2004 und dem 1. Februar 2021. Eine bestätigte Pflicht meldet die neue Fassung
(Abschnitt 2.3 des Konzepts); eine Lüftungs- oder CO-Warnanlage bekommt sie als Vorschlag. Wer die Prüfung
bisher als eigene Pflicht geführt hat, nennt sie beim Bestätigen des Vorschlags; sie endet dann, und ihr
letzter Nachweis zählt für den Termin der neuen.

Die dritte Fassung der Prüfung in Versammlungsstätten (1.3.0) nimmt die Druckbelüftungsanlagen dazu, ebenfalls
vom 1. Juli 2004 an: § 37 Abs. 1 Nr. 2 VStättVO nennt neben den Rauchabzugsanlagen die maschinellen Anlagen,
die Rettungswege rauchfrei halten.

## Die übrigen Länder

Die meisten Länder haben eine eigene Prüfverordnung nach demselben Muster. Geprüft wird vor der ersten
Nutzung, nach einer wesentlichen Änderung der Anlage und danach in der Frist aus der Tabelle; sie ist eine
Höchstfrist und zählt ab der letzten Prüfung. Brandenburg, Bremen, Hamburg, Hessen, Mecklenburg-Vorpommern
und Schleswig-Holstein verlangen die Prüfung auch nach einer technischen Änderung am Gebäude, Bayern nach einer
wesentlichen; das ist ein eigener Anlass. In Berlin gelten die ersten beiden nicht für Sicherheitsbeleuchtung und Schutzvorhang. Die Grundliste sind die Lüftungs- und Klimaanlage, die
CO-Warnanlage, der Rauchabzug, die Druckbelüftung, die Feuerlöschanlage, der Wandhydrant, die Brandmelde-
und die Alarmierungsanlage und die Sicherheitsstromversorgung.

<!-- Prüfungen -->

| Land | Pflichtart | Anlagen | Gebäude | Fundstelle | Frist | Wer prüft |
| --- | --- | --- | --- | --- | --- | --- |
| Bayern | `by_installation_inspection` v1 | Lüftung, Klima, CO-Warnung, Rauchabzug, Druckbelüftung, Löschanlage | Hochhaus, Verkauf, Gewerbe, Büro, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Gaststätte, Justizvollzug, Garage, Sonstiges | §§ 1 und 2 SPrüfV BY | 3 Jahre | Prüfsachverständige |
| Bayern | `by_alarm_and_power_inspection` v2 | Wandhydrant, Brandmeldeanlage, Alarmierung, Sicherheitsstrom | Hochhaus, Verkauf, Gewerbe, Büro, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Gaststätte, Justizvollzug, Garage, Sonstiges | § 2 Abs. 1 bis 3 SPrüfV BY | 3 Jahre | Sachkundige |
| Bayern | `by_dry_riser_check` v1 | trockene Steigleitung, vorgeschlagen am Wandhydranten | Hochhaus, Verkauf, Gewerbe, Büro, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Gaststätte, Justizvollzug, Garage, Sonstiges | § 2 Abs. 4 SPrüfV BY | keine genannt | Sachkundige |
| Bayern | `by_fire_safety_component_check` v1 | Brandschutztür, verriegelte Tür, Schutzvorhang, Brandschutzklappe, Feuerlöscher | Hochhaus, Verkauf, Gewerbe, Büro, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Gaststätte, Justizvollzug, Garage, Sonstiges | § 2 Abs. 4 SPrüfV BY | keine genannt | Sachkundige |
| Bayern | `by_sliding_door_check` v1 | Schiebetür im Rettungsweg | Hochhaus, Verkauf, Gewerbe, Büro, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Gaststätte, Justizvollzug, Garage, Sonstiges | § 2 Abs. 4 SPrüfV BY | keine genannt | Sachkundige |
| Bayern | `by_lightning_protection_check` v1 | Blitzschutz | Hochhaus, Verkauf, Gewerbe, Büro, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Gaststätte, Justizvollzug, Garage, Sonstiges | § 2 Abs. 4 SPrüfV BY | keine genannt | Sachkundige |
| Berlin | `be_installation_inspection` v1 | Grundliste | jedes | § 2 BetrVO BE | 3 Jahre | Prüfsachverständige |
| Berlin | `be_safety_lighting_inspection` v1 | Sicherheitsbeleuchtung | jedes | § 2 Abs. 5 BetrVO BE | 3 Jahre | Sachkundige |
| Berlin | `be_safety_curtain_inspection` v1 | Schutzvorhang | jedes | § 2 Abs. 5 BetrVO BE | 3 Jahre | Sachkundige |
| Brandenburg | `bb_installation_inspection` v1 | Grundliste und Sicherheitsbeleuchtung | jedes | §§ 1 bis 3 BbgSGPrüfV | 3 Jahre | Prüfsachverständige |
| Bremen | `hb_installation_inspection` v1 | Grundliste | Hochhaus, Verkauf, Schule, Versammlung, Krankenhaus, Beherbergung, Garage | §§ 1 bis 3 BremAnlPrüfV | 3 Jahre | Prüfsachverständige |
| Hamburg | `hh_installation_inspection` v1 | Grundliste und Sicherheitsbeleuchtung, Niederspannungsanlage | Hochhaus, Verkauf, Gewerbe, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage | §§ 1 und 2 PrüfVO HH | 3 Jahre | Prüfsachverständige |
| Hamburg | `hh_school_safety_power_inspection` v2 | Sicherheitsstrom, Sicherheitsbeleuchtung | Schule | § 1 Abs. 1 Nr. 7 und § 2 PrüfVO HH | 3 Jahre | Prüfsachverständige |
| Hessen | `he_installation_inspection` v1 | Grundliste | Hochhaus, Verkauf, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage | §§ 1 bis 4 TPrüfV HE | 3 Jahre | Prüfsachverständige |
| Mecklenburg-Vorpommern | `mv_installation_inspection` v1 | Grundliste | Hochhaus, Verkauf, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage | §§ 28 und 29 BauPrüfVO M-V | 3 Jahre | Prüfsachverständige |
| Niedersachsen | `ni_installation_inspection` v1 | Grundliste und Sicherheitsbeleuchtung | jedes | § 30 DVO-NBauO | 3 Jahre | Prüfsachverständige |
| Niedersachsen | `ni_installation_inspection` v2 | Grundliste und Sicherheitsbeleuchtung | jedes | § 30 DVO-NBauO | 3 Jahre | Prüfsachverständige |
| Nordrhein-Westfalen | `nw_installation_inspection` v1 | Lüftung, Klima, CO-Warnung, Druckbelüftung, Löschanlage, Brandmeldeanlage, Alarmierung, Sicherheitsstrom, Sicherheitsbeleuchtung | Hochhaus, Verkauf, Gewerbe, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage, Sonstiges | §§ 1 und 2 PrüfVO NRW | 3 Jahre | Prüfsachverständige |
| Nordrhein-Westfalen | `nw_electrical_and_hydrant_inspection` v1 | Niederspannungsanlage, Wandhydrant | Hochhaus, Verkauf, Gewerbe, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage, Sonstiges | §§ 1 und 2 PrüfVO NRW | 6 Jahre | Prüfsachverständige |
| Nordrhein-Westfalen | `nw_mechanical_smoke_extraction_inspection` v1 | maschineller Rauchabzug | Hochhaus, Verkauf, Gewerbe, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage, Sonstiges | §§ 1 und 2 PrüfVO NRW | 3 Jahre | Prüfsachverständige |
| Nordrhein-Westfalen | `nw_natural_smoke_extraction_inspection` v1 | natürlicher Rauchabzug | Hochhaus, Verkauf, Gewerbe, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage, Sonstiges | §§ 1 und 2 PrüfVO NRW | 6 Jahre | Prüfsachverständige |
| Rheinland-Pfalz | `rp_installation_inspection` v1 | Lüftung, Klima, CO-Warnung, Druckbelüftung, Löschanlage, Brandmeldeanlage, Alarmierung, Sicherheitsstrom, Sicherheitsbeleuchtung | jedes | §§ 1 und 2 und Anlage AnlPrüfVO RP | 3 Jahre | Prüfsachverständige |
| Rheinland-Pfalz | `rp_electrical_and_hydrant_inspection` v1 | Niederspannungsanlage, Wandhydrant | jedes | §§ 1 und 2 und Anlage AnlPrüfVO RP | 6 Jahre | Prüfsachverständige |
| Rheinland-Pfalz | `rp_mechanical_smoke_extraction_inspection` v1 | maschineller Rauchabzug | jedes | §§ 1 und 2 und Anlage AnlPrüfVO RP | 3 Jahre | Prüfsachverständige |
| Rheinland-Pfalz | `rp_natural_smoke_extraction_inspection` v1 | natürlicher Rauchabzug | jedes | §§ 1 und 2 und Anlage AnlPrüfVO RP | 6 Jahre | Prüfsachverständige |
| Saarland | `sl_installation_inspection` v1 | Grundliste | Hochhaus, Verkauf, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage | §§ 1 bis 3 TPrüfVO SL | 3 Jahre | Prüfsachverständige |
| Sachsen | `sn_installation_inspection` v1 | Grundliste | Hochhaus, Verkauf, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage | §§ 1 bis 3 SächsTechPrüfVO | 3 Jahre | Prüfsachverständige |
| Sachsen-Anhalt | `st_installation_inspection` v1 | Grundliste ohne Rauchabzug und Sicherheitsbeleuchtung | jedes | §§ 1 bis 3 TAnlVO ST | 3 Jahre | Prüfsachverständige |
| Sachsen-Anhalt | `st_mechanical_smoke_extraction_inspection` v1 | maschineller Rauchabzug | jedes | §§ 1 bis 3 TAnlVO ST | 3 Jahre | Prüfsachverständige |
| Sachsen-Anhalt | `st_automatic_smoke_extraction_inspection` v1 | natürlicher Rauchabzug, automatisch ausgelöst | jedes | §§ 1 bis 3 TAnlVO ST | 3 Jahre | Prüfsachverständige |
| Sachsen-Anhalt | `st_natural_smoke_extraction_inspection` v1 | natürlicher Rauchabzug, von Hand oder durch Schmelzlot ausgelöst | jedes | §§ 1 bis 3 TAnlVO ST | 3 Jahre | Sachkundige |
| Sachsen-Anhalt | `st_door_inspection` v1 | Feststellanlage, verriegelte Tür | jedes | §§ 1 bis 3 TAnlVO ST | 3 Jahre | Sachkundige |
| Sachsen-Anhalt | `st_sliding_door_inspection` v1 | Schiebetür im Rettungsweg | jedes | §§ 1 bis 3 TAnlVO ST | 3 Jahre | Sachkundige |
| Sachsen-Anhalt | `st_lightning_protection_inspection` v1 | Blitzschutz | jedes | §§ 1 bis 3 TAnlVO ST | 5 Jahre | Sachkundige |
| Schleswig-Holstein | `sh_installation_inspection` v1 | Grundliste und Sicherheitsbeleuchtung | Hochhaus, Verkauf, Schule, Pflege, Versammlung, Krankenhaus, Beherbergung, Garage | §§ 1 bis 3 PrüfVO SH | 3 Jahre | Prüfsachverständige |
| Thüringen | `th_installation_inspection` v1 | Grundliste | Hochhaus, Verkauf, Schule, Versammlung, Krankenhaus, Beherbergung, Garage | §§ 1 bis 3 ThürTechPrüfVO | 3 Jahre | Prüfsachverständige |

<!-- /Prüfungen -->

Die Berichte sind in Hessen, Nordrhein-Westfalen und Rheinland-Pfalz sechs Jahre aufzuheben, in den
übrigen Ländern fünf. In Rheinland-Pfalz bleiben sie im Katalog länger, siehe unten. In Hamburg nennt die Prüfverordnung keine Dauer, aber § 17 BauVorlVO verlangt, die
Bescheinigungen der Prüfsachverständigen aufzuheben, bis das Gebäude beseitigt oder so geändert oder umgenutzt
wird, dass es die Genehmigung berührt. Der Katalog hält sie dort, solange das Gebäude steht, und schlägt sie nie zum
Löschen vor: Wann ein Gebäude beseitigt ist, hält die Anwendung nicht fest.
Die Fristen stehen je Land in `pakete/landesrecht/regeln/<land>.json`. Zwei Verordnungen laufen aus, die hessische am
31.12.2027 und die bayerische am 31.12.2028, und ihre Regeln enden mit ihnen. Danach nennt der Katalog dort
keine Höchstfrist mehr, bis die neue Fassung im Paket steht. Für die Aufbewahrung zählt dann die nächstgelegene
Fassung, auch bei einem Nachweis von vor dem Beginn der ersten. Eine bestätigte Pflicht läuft mit
ihrer Frist weiter; ihre Seite meldet, dass der Katalog keinen Wert mehr nennt. Vorgeschlagen wird die Prüfung
weiter, bestätigen lässt sie sich erst wieder mit der neuen Fassung. In Bremen lag im Juli 2026 eine Neufassung als Entwurf vor.

### Wie aus dem Gesetz ein Vorschlag wird

Es gilt derselbe Grundsatz wie oben: lieber ein Vorschlag zu viel. Daraus folgt:

- **Gebäude:** Wo eine Verordnung auch für andere Gebäude gilt, sobald das Bauordnungsrecht die Anlage
  fordert (Berlin, Rheinland-Pfalz, Sachsen-Anhalt und, in den zwei Fällen des § 1 Abs. 2 BbgSGPrüfV, Brandenburg), wird die Prüfung in jedem Gebäude
  vorgeschlagen; ob die Anlage gefordert ist, weiß die Software nicht. Ebenso in Niedersachsen, wo ein
  Sicherheitstreppenraum genügt. Eine Gewerbe- oder Industriehalle ist hier ein Gewerbegebäude, eine Messehalle ein
  sonstiges Gebäude. Bayern meint jeden Sonderbau, deshalb stehen dort auch Büro, Gaststätte und
  Justizvollzug.
- **Anordnung im Einzelfall:** In Hessen, Nordrhein-Westfalen, im Saarland, in Sachsen und
  Schleswig-Holstein kann die Bauaufsicht die Prüfung in einem anderen Sonderbau verlangen. Das bekommt der
  Betreiber schriftlich, und er legt sie als eigene Pflicht an.
- **Größen** wie die Zahl der Gastbetten stehen im Text der Pflichtart.
- **Rauchabzug:** Nordrhein-Westfalen und Rheinland-Pfalz geben dem natürlichen Rauchabzug sechs Jahre,
  und in Sachsen-Anhalt genügt für ihn ein Sachkundiger, solange er nur von Hand oder zusätzlich durch ein
  Schmelzlot auslöst. Dort hat jede Art ihre eigene Pflichtart. Es entscheidet das Merkmal „Art“ der Anlage,
  in Sachsen-Anhalt dazu die „Auslösung“. Fehlt ein Merkmal, werden alle vorgeschlagen, die in Frage kommen.
- **Rauchfreihaltung:** Baden-Württemberg, Bayern, das Saarland und Thüringen nennen neben dem Rauchabzug die maschinellen
  Anlagen, die Rettungswege rauchfrei halten. Eine Druckbelüftungsanlage ist so eine.
- **Ausnahmen:** Viele Verordnungen nehmen Lüftungsanlagen für einzelne Räume und trockene Steigleitungen
  aus. Die Anlagenart unterscheidet das nicht, der Text der Pflichtart sagt es.
- **Trockene Steigleitungen in Bayern** prüfen Sachkundige, ohne Frist in der Verordnung, soweit das
  Bauordnungsrecht sie verlangt (§ 2 Abs. 4 SPrüfV, Fragen und Antworten des Ministeriums, 3.5). Am
  Wandhydranten stehen deshalb zwei Vorschläge, und der Betreiber lehnt ab, was nicht zu seiner Leitung passt.
- **Elektrische Anlagen in Hamburg:** Dazu gehört die Sicherheitsbeleuchtung, so stehen sie in den Hamburger
  Grundsätzen für die Prüfung. In einer Schule gilt dort nur die
  Sicherheitsstromversorgung, zu der nach denselben Grundsätzen die Sicherheitsbeleuchtung gehört (Januar 2009,
  Teil G Nr. 1.3).
- **Prüfer in Niedersachsen:** Seit dem 01.10.2023 dürfen die wiederkehrende Prüfung einzelner Anlagen in Schulen,
  Garagen und kleineren Verkaufs-, Versammlungs- und Beherbergungsstätten auch öffentlich bestellte und vereidigte
  Sachverständige übernehmen (§ 30 Abs. 4 DVO-NBauO, eingefügt durch Nds. GVBl. 2023 S. 205). Die Pflicht verlangt
  weiter einen Prüfsachverständigen, weil das für jedes Gebäude stimmt; der Text nennt die Ausnahme.
- **Erstprüfung in Rheinland-Pfalz:** Die sechs Jahre gelten für die Berichte der wiederkehrenden Prüfungen. Der
  Bericht der Prüfung vor der ersten Nutzung gehört zu den Bauunterlagen und bleibt dort dauerhaft
  (§ 5 Abs. 2 und § 16 BauuntPrüfVO). Die Anwendung hält nicht fest, welcher Bericht welcher ist. Der Katalog bewahrt
  deshalb alle auf, solange das Gebäude steht, und schlägt keinen zum Löschen vor.
- **Aufbewahrung in Schleswig-Holstein:** Die Verordnung nennt die fünf Jahre dem Wortlaut nach nur für die
  Prüfung nach einer wesentlichen Änderung. Der Katalog hebt die wiederkehrenden Berichte genauso lange auf.
- **Brandmeldung und Alarmierung in Sachsen-Anhalt:** Hat die Anlage nur nichtautomatische Melder, genügt
  ein Sachkundiger. Die Anlagenart unterscheidet das nicht, der Text der Pflichtart sagt es.
- **Bayern** lässt die wiederkehrende Prüfung von Brandmeldung, Alarmierung, Wandhydranten und
  Sicherheitsstrom auch durch Sachkundige zu. Diese Pflichtart nennt deshalb Sachkundige und im Hinweis den
  Prüfsachverständigen, den es vor der ersten Nutzung und nach einer wesentlichen Änderung braucht.

## Rauchwarnmelder

Jedes Land verlangt Rauchwarnmelder in seiner Bauordnung, meist nur in Wohnungen. Die Anlagenart
`brandschutz.smoke_alarm` steht im Paket Brandschutz. Eine Frist für die Prüfung nennt kein Land; der
Betreiber trägt sie ein, nach den Angaben des Herstellers. In welchen Räumen die Melder hängen und wer sie
betriebsbereit hält, steht im Text der Pflichtart. In vielen Ländern sind das die Bewohner, solange der
Eigentümer es nicht übernimmt.

Wo ein Land sie nur in Wohnungen verlangt, schlägt der Katalog die Pflicht trotzdem in jedem Gebäude vor: Eine
Wohnung gibt es auch in einer Schule oder einem Geschäftshaus, und die Software kennt nur die Art des Gebäudes.
Hängt der Melder nicht in einer Wohnung, lehnt der Betreiber den Vorschlag ab.

<!-- Rauchwarnmelder -->

| Land | Pflichtart | Fundstelle | Wo | Gültig ab |
| --- | --- | --- | --- | --- |
| Baden-Württemberg | `bw_smoke_alarm_check` v1 | § 15 Abs. 9 LBO BW | jedes Gebäude, in dem Menschen schlafen | 28.02.2026 |
| Bayern | `by_smoke_alarm_check` v2 | Art. 45 Abs. 4 und Art. 46 Abs. 4 BayBO | Wohnungen, dazu neue Beherbergungsstätten, die keine Sonderbauten sind (höchstens 30 Betten) | 01.05.2026 |
| Berlin | `be_smoke_alarm_check` v1 | § 48 Abs. 4 BauO Bln | Wohnungen | 23.07.2026 |
| Brandenburg | `bb_smoke_alarm_check` v1 | § 48 Abs. 4 BbgBO | Wohnungen | 15.11.2018 |
| Bremen | `hb_smoke_alarm_check` v1 | § 48 Abs. 4 BremLBO | Wohnungen | 01.07.2024 |
| Hamburg | `hh_smoke_alarm_check` v1 | § 45 Abs. 6 HBauO | Wohnungen | 15.01.2025 |
| Hamburg | `hh_smoke_alarm_check` v2 | § 48 Abs. 5 HBauO | Wohnungen | 01.01.2026 |
| Hessen | `he_smoke_alarm_check` v1 | § 14 Abs. 2 HBO | jedes Gebäude, in dem Menschen schlafen | 07.07.2018 |
| Hessen | `he_smoke_alarm_check` v2 | § 14 Abs. 2 HBO | jedes Gebäude, in dem Menschen schlafen | 11.06.2020 |
| Mecklenburg-Vorpommern | `mv_smoke_alarm_check` v1 | § 48 Abs. 4 LBauO M-V | Wohnungen | 31.10.2015 |
| Niedersachsen | `ni_smoke_alarm_check` v1 | § 44 Abs. 5 NBauO | Wohnungen | 01.11.2012 |
| Nordrhein-Westfalen | `nw_smoke_alarm_check` v1 | § 47 Abs. 3 BauO NRW 2018 | Wohnungen | 01.01.2019 |
| Nordrhein-Westfalen | `nw_smoke_alarm_check` v2 | § 47 Abs. 2 BauO NRW 2018 | Wohnungen | 01.01.2024 |
| Rheinland-Pfalz | `rp_smoke_alarm_check` v1 | § 44 Abs. 7 LBauO RP | Wohnungen | 19.11.2025 |
| Saarland | `sl_smoke_alarm_check` v1 | § 46 Abs. 4 LBO SL | Wohnungen | 27.08.2025 |
| Sachsen | `sn_smoke_alarm_check` v1 | § 47 Abs. 4 SächsBO | jedes Gebäude, in dem Menschen schlafen | 08.06.2022 |
| Sachsen-Anhalt | `st_smoke_alarm_check` v1 | § 47 Abs. 4 BauO LSA | Wohnungen | 01.08.2026 |
| Schleswig-Holstein | `sh_smoke_alarm_check` v1 | § 48 Abs. 4 LBO SH | Wohnungen | 05.07.2024 |
| Thüringen | `th_smoke_alarm_check` v1 | § 51 Abs. 4 ThürBO | Wohnungen | 19.07.2024 |

<!-- /Rauchwarnmelder -->

Der Tag ist der Beginn der Fassung, die gelesen wurde. In Hamburg gilt die neue Bauordnung seit dem 1. Januar
2026; davor stand dasselbe in § 45 der alten. In Nordrhein-Westfalen wurde aus Absatz 3 am 1. Januar 2024
Absatz 2, mit demselben Wortlaut. Im Fundament beginnen Rheinland-Pfalz, das Saarland und Sachsen-Anhalt
inzwischen einige Monate früher, und Mecklenburg-Vorpommern hat dort zwei Fassungen. Hier bleibt es bei der einen,
denn keine Fassung beginnt vor der davor, und der Text für Mecklenburg-Vorpommern nennt beide Wortlaute. Die Pflicht selbst ist in den meisten Ländern älter.

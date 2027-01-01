# Paket Landesrecht

Je Land die Prüfung technischer Anlagen in Sonderbauten und die Rauchwarnmelder (Abschnitt 5 des
Planungskonzepts), für alle 16 Länder.
Bauordnungsrecht ist Landesrecht: eine Prüfung, die ein Land vorschreibt, gibt es im nächsten
nicht, und die Fristen weichen je Land und Anlagenart ab (Abschnitt 2.9). Jede Pflichtart nennt
deshalb ihr Land in `states`, und jede Regel nennt ihres in `scope`. Gilt eine Verordnung nur für bestimmte
Gebäude, stehen deren Arten in `buildingKinds`; ohne die Angabe gilt die Pflichtart für jedes Gebäude ihres
Landes, etwa in Berlin und Brandenburg. Für ein Gebäude in einem anderen Land oder einer Art, die nicht
genannt ist, schlägt eine Pflichtart nichts vor.

Baden-Württemberg, das Land des Pilotbetriebs, war das erste; seit der Fassung 1.2.0 (#724) sind die
übrigen 15 dabei. Das Paket nennt die Anlagenarten der Pakete [`brandschutz`](../brandschutz/README.md),
[`elektro`](../elektro/README.md), [`raumluft`](../raumluft/README.md) und, für automatische
Schiebetüren, [`arbeitsmittel`](../arbeitsmittel/README.md); eine eigene Anlagenart hat es nicht. Für die
Anlagenarten des Pakets [`heizung`](../heizung/README.md) verlangt keine der Verordnungen eine Prüfung.

Fachkundig abgenommen hat die Fassung 1.0.0 der Pilotbetrieb am 16.10.2026 (Abschnitt 15), jeder
Eintrag mit der Prüfsumme dessen, was abgenommen wurde. Die zweiten Fassungen der Prüfungen in
Versammlungsstätten und Garagen aus 1.1.0 und alles aus 1.2.0 und 1.3.0 sind noch nicht abgenommen. Wird ein Eintrag geändert, fällt seine Abnahme
weg, und die Oberfläche kennzeichnet ihn wieder, bis er erneut abgenommen ist.

## Woher die Angaben kommen

Was das Recht der Länder sagt, liegt im Fundament (`@opengewerk/platform-domain/state-law`, ADR 0018 im
Repository `opengewerk`), damit jede Anwendung dasselbe liest: Anlagen, Gebäude, Fristen, Prüfer,
Aufbewahrung und Fundstelle, am 15.12.2026 an der amtlichen Quelle jedes Landes gelesen, Sachsen am
19.12.2026. Dieses Paket macht daraus Pflichtarten mit eigenen Worten. `foundation-law.test.ts` in
`packages/catalogue` hält beide gegeneinander, jedes Land, jede Fassung und jede Frist. Ändert sich ein Gesetz
und zieht das Fundament nach, wird der Test rot, bis das Paket folgt.

Im Fundament sind die Einträge aller Länder geprüft (opengewerk/opengewerk#1296). Dieses Paket kennt dafür die
Abnahme mit Name und Prüfsumme, und die gibt es bisher nur für Baden-Württemberg in der Fassung 1.0.0; alles andere
kennzeichnet die Oberfläche.

## Die Einzelheiten je Land

Welche Prüfung in welchem Land vorgeschlagen wird, mit Gebäuden, Frist, Prüfer und Fundstelle, steht in
[docs/landesrecht.md](../../docs/landesrecht.md): Baden-Württemberg, die übrigen Länder, wie aus dem Gesetz ein
Vorschlag wird, und die Rauchwarnmelder. Es gilt überall derselbe Grundsatz: lieber ein Vorschlag zu viel, den der
Betreiber ablehnt, als eine Pflicht, die niemand sieht.

## Arten der Qualifikation

| Schlüssel | Art | Stufe |
| --- | --- | --- |
| `lightning_protection_expert` | Sachkundiger für Blitzschutzanlagen | Fachkraft |

Er wird für die Prüfungen des Blitzschutzes in Baden-Württemberg, Bayern und Sachsen-Anhalt verlangt. Ohne Art
bleiben die Pflichtarten, bei denen die Verordnung Sachkundige nennt und mehrere Fachrichtungen meint:
`by_alarm_and_power_inspection`, `by_dry_riser_check`, `by_fire_safety_component_check`, `by_sliding_door_check`,
`be_safety_lighting_inspection`, `be_safety_curtain_inspection`, `st_natural_smoke_extraction_inspection`,
`st_door_inspection` und `st_sliding_door_inspection`. Wen die Verordnung damit meint, steht an der Pflichtart.
Für die Rauchwarnmelder nennt kein Gesetz eine Qualifikation: `bw_smoke_alarm_check`,
`by_smoke_alarm_check`, `be_smoke_alarm_check`, `bb_smoke_alarm_check`, `hb_smoke_alarm_check`,
`hh_smoke_alarm_check`, `he_smoke_alarm_check`, `mv_smoke_alarm_check`, `ni_smoke_alarm_check`,
`nw_smoke_alarm_check`, `rp_smoke_alarm_check`, `sl_smoke_alarm_check`, `sn_smoke_alarm_check`,
`st_smoke_alarm_check`, `sh_smoke_alarm_check` und `th_smoke_alarm_check`.

## Was das Paket nicht abdeckt

- Prüfungen, die eine Baugenehmigung oder ein Brandschutzkonzept im Einzelfall auferlegt. In
  Baden-Württemberg trifft das jedes Hochhaus, jedes Krankenhaus und jede Schule, denn für sie gibt es dort
  keine Verordnung (§ 38 Abs. 3 LBO). Das Paket kennt die Genehmigung nicht; der Betreiber legt solche
  Prüfungen als eigene Pflichten an.
- Die Prüfung, die die Baurechtsbehörde selbst in Versammlungsstätten vornimmt, und die
  Mitteilungen des Sachverständigen an sie: sie sind keine Pflicht des Betreibers.
- Ältere Fassungen der Verordnungen. Für einen Tag vor dem Beginn eines Eintrags nennt das Paket nichts, auch
  wenn die Pflicht damals schon galt.

Der Katalog erhebt keinen Anspruch auf Vollständigkeit. Die Verantwortung des Betreibers bleibt beim
Betreiber.

# Paket Gesetzliche Feiertage

Die gesetzlichen Feiertage je Land (Abschnitt 2.9 des Planungskonzepts): "Gesetzliche Feiertage je
Land sind Regeln wie alle anderen, mit Fundstelle und Gültigkeit, damit der Plan eines Rundgangs sie
auslassen kann." Ein Feiertag ist eine Regel unter `regeln/`, mit dem Land als `scope`. Ein Tag, der
jedes Jahr wiederkommt, steht in der Einheit `month_day`, als Monat mal hundert plus Tag (1003 ist
der 3. Oktober); einer, der mit Ostern wandert, in `days_from_easter`, gezählt ab Ostersonntag (-2
ist Karfreitag, 60 Fronleichnam); der Buß- und Bettag in `wednesday_before`, als letzter Mittwoch vor dem
genannten Tag (1123 ist der 23. November). Die Notiz einer Regel ist der Name des Feiertags, so steht er am
Plan.

Seit der Fassung 1.1.0 (#724) stehen alle 16 Länder im Paket, und der Plan jeder Liegenschaft bietet die
Wahl "Gesetzliche Feiertage auslassen" an. Jeder Feiertag
steht beim Land, auch der Tag der Deutschen Einheit, der bundesweit gilt: An einem Tag gilt ein
Schlüssel bundesweit oder je Land, nicht beides, und so bleibt jedes Land für sich vollständig.

Die Feiertage liegen auch im Fundament (`@opengewerk/platform-domain/state-law`, ADR 0018 im Repository
`opengewerk`), nach denen dort Urlaub und Fristen zählen. `foundation-law.test.ts` in `packages/catalogue`
hält jeden Tag dieses Pakets gegen das Fundament. Fachlich abgenommen ist Baden-Württemberg; die Abnahme der
übrigen Länder läuft an opengewerk/opengewerk#1296.

## Baden-Württemberg

`regeln/baden-wuerttemberg.json`, nach § 1 des Feiertagsgesetzes (FTG) in der Fassung vom 8. Mai
1995 (GBl. S. 450), zuletzt geändert am 1. Dezember 2015 (GBl. S. 1034), dazu Art. 2 Abs. 2 des
Einigungsvertrags für den 3. Oktober. Gültig ab dem Tag der Fassung, der 3. Oktober ab 1990.

| Schlüssel | Feiertag | Tag |
| --- | --- | --- |
| `new_year` | Neujahr | 1. Januar |
| `epiphany` | Erscheinungsfest | 6. Januar |
| `good_friday` | Karfreitag | 2 Tage vor Ostersonntag |
| `easter_monday` | Ostermontag | 1 Tag nach Ostersonntag |
| `labour_day` | 1. Mai | 1. Mai |
| `ascension_day` | Christi Himmelfahrt | 39 Tage nach Ostersonntag |
| `whit_monday` | Pfingstmontag | 50 Tage nach Ostersonntag |
| `corpus_christi` | Fronleichnam | 60 Tage nach Ostersonntag |
| `unity_day` | Tag der Deutschen Einheit | 3. Oktober |
| `all_saints_day` | Allerheiligen | 1. November |
| `christmas_day` | Erster Weihnachtstag | 25. Dezember |
| `second_christmas_day` | Zweiter Weihnachtstag | 26. Dezember |

Gründonnerstag, Reformationstag und Buß- und Bettag sind in Baden-Württemberg kirchliche Feiertage
nach § 2 FTG und keine gesetzlichen; sie stehen nicht im Paket. Ein einmaliger Feiertag, wie der
Reformationstag 2017, käme als eigene Regel mit `validFrom` und `validUntil` am selben Tag.

## Die übrigen Länder

Neun Feiertage hat jedes Land: Neujahr, Karfreitag, Ostermontag, 1. Mai, Christi Himmelfahrt, Pfingstmontag, den
Tag der Deutschen Einheit und die beiden Weihnachtstage. Die Tabelle nennt, was dazukommt, und die
Fundstelle. Geprüft sind die Texte am 01.11.2026. Einmalige Feiertage vor 2026 stehen nicht im Paket: der
Reformationstag 2017, in Berlin auch der 8. Mai 2020 und 2025.

<!-- Länder -->

| Land | Datei | Dazu | Fundstelle |
| --- | --- | --- | --- |
| Bayern | `regeln/bayern.json` | Heilige Drei Könige, Fronleichnam, Allerheiligen | Art. 1 Abs. 1 Satz 1 FTG (Feiertagsgesetz Bayern vom 21. Mai 1980, BayRS 1131-3-I) |
| Berlin | `regeln/berlin.json` | Internationaler Frauentag (seit 2019), 75. Jahrestag des Aufstands vom 17. Juni 1953 (einmalig 2028) | § 1 Abs. 1 Gesetz über die Sonn- und Feiertage (Berlin) vom 28. Oktober 1954, GVBl. S. 615 |
| Brandenburg | `regeln/brandenburg.json` | Ostersonntag, Pfingstsonntag, Reformationstag | § 2 Abs. 1 FTG (Feiertagsgesetz Brandenburg vom 21. März 1991, GVBl. I S. 44) |
| Bremen | `regeln/bremen.json` | Reformationstag (seit 2018) | § 2 Abs. 1 Gesetz über die Sonn- und Feiertage (Bremen) vom 12. November 1954 |
| Hamburg | `regeln/hamburg.json` | Reformationstag (seit 2018) | § 1 Feiertagsgesetz (Hamburg) vom 16. Oktober 1953 |
| Hessen | `regeln/hessen.json` | Fronleichnam | § 1 Abs. 1 HFeiertagsG (Hessisches Feiertagsgesetz vom 29. Dezember 1971) |
| Mecklenburg-Vorpommern | `regeln/mecklenburg-vorpommern.json` | Internationaler Frauentag (seit 2023), Reformationstag | § 2 Abs. 1 FTG M-V (Feiertagsgesetz Mecklenburg-Vorpommern vom 8. März 2002) |
| Niedersachsen | `regeln/niedersachsen.json` | Reformationstag (seit 2018) | § 2 Abs. 1 NFeiertagsG (Niedersächsisches Gesetz über die Feiertage vom 7. März 1995, Nds. GVBl. S. 50) |
| Nordrhein-Westfalen | `regeln/nordrhein-westfalen.json` | Fronleichnam, Allerheiligen | § 2 Abs. 1 Feiertagsgesetz NW (Gesetz über die Sonn- und Feiertage vom 23. April 1989, GV. NW. S. 222) |
| Rheinland-Pfalz | `regeln/rheinland-pfalz.json` | Fronleichnam, Allerheiligen | § 2 Abs. 1 LFtG (Feiertagsgesetz Rheinland-Pfalz vom 15. Juli 1970) |
| Saarland | `regeln/saarland.json` | Fronleichnam, Mariä Himmelfahrt, Allerheiligen | § 2 Abs. 1 SFG (Feiertagsgesetz Saarland, Gesetz Nr. 1040 vom 18. Februar 1976, Amtsbl. S. 213) |
| Sachsen | `regeln/sachsen.json` | Reformationstag, Buß- und Bettag | § 1 Abs. 1 SächsSFG (Gesetz über Sonn- und Feiertage im Freistaat Sachsen vom 10. November 1992, SächsGVBl. S. 536) |
| Sachsen-Anhalt | `regeln/sachsen-anhalt.json` | Heilige Drei Könige, Reformationstag | § 2 FeiertG LSA (Gesetz über die Sonn- und Feiertage Sachsen-Anhalt vom 25. August 2004, GVBl. S. 538) |
| Schleswig-Holstein | `regeln/schleswig-holstein.json` | Reformationstag (seit 2018) | § 2 Abs. 1 SFTG (Gesetz über Sonn- und Feiertage Schleswig-Holstein vom 28. Juni 2004, GVOBl. S. 213) |
| Thüringen | `regeln/thueringen.json` | Weltkindertag (seit 2019), Reformationstag | § 2 Abs. 1 ThürFGtG (Thüringer Feier- und Gedenktagsgesetz vom 21. Dezember 1994) |

<!-- /Länder -->

Nicht im Paket stehen:

- Feiertage, die nur in einzelnen Gemeinden gelten: Mariä Himmelfahrt und das Augsburger Friedensfest in
  Bayern, Fronleichnam in Sachsen und Thüringen. Der Katalog kennt das Land einer Liegenschaft, nicht ihre
  Gemeinde. Wer dort an einem solchen Tag geschlossen hat, trägt ihn als Schließzeit ein.
- Die Sonntage in Hessen, die dort alle gesetzliche Feiertage sind (§ 1 Abs. 1 HFeiertagsG). Ein Plan nennt
  seine Wochentage selbst.

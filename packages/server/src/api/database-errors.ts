import { databaseErrors } from '@opengewerk/platform-server'

/**
 * The translation of a refusal of the database into an answer is the
 * foundation's (ADR 0010 in the repository opengewerk): a policy that refuses
 * becomes a 403 that says nothing about whether the row exists elsewhere, a
 * value that does not fit the data model a 400, and what the foundation's own
 * functions raise a 409 with their sentence.
 *
 * The error classes of this application go the same way, each with the
 * sentence that stands in when the database gave none. The class is `HT`
 * followed by three digits, beside the foundation's `OG`.
 */
export const applicationConflicts: Readonly<Record<string, string>> = {
  // A component under itself, however long the chain (#20).
  HT001: 'Eine Komponente hängt nicht unter sich selbst.',
  // An asset moved to another property (#20).
  HT002:
    'Eine Anlage bleibt auf ihrer Liegenschaft; an einem anderen Ort ist sie eine neue Anlage.',
  // An evidence changed or removed, by whatever way (#26, ADR 0004).
  HT003:
    'Ein Nachweis wird nicht geändert und nicht gelöscht. Berichtigt wird er durch einen neuen Nachweis, der ihn nennt.',
  // An asset with an evidence marked deleted, also by marking its place (#26).
  HT004:
    'Eine Anlage mit Nachweis wird zurückgebaut und nicht gelöscht; ihre Nachweise bleiben bei ihr.',
  // A signature or the decision on a work order changed or removed (#26).
  HT005:
    'Eine Unterschrift oder eine Entscheidung über einen Auftrag wird nicht geändert und nicht gelöscht.',
  // A declaration that an evidence is invalid changed or removed (#26).
  HT006:
    'Eine Ungültigerklärung wird nicht geändert und nicht gelöscht. Der Nachweis bleibt mit ihr lesbar.',
  // A deletion after the end of the retention confirmed by somebody who does
  // not lead the operator, or before the end (#340, ADR 0004), of an evidence,
  // an activity without evidence or a defect (#412).
  HT008: 'Die Aufbewahrung ist nicht abgelaufen.',
  // The confirmation of a deletion changed or removed (#340), and a task
  // removed on another way than a year after it was done (#412).
  HT009:
    'Die Bestätigung, dass nach Ablauf der Aufbewahrung gelöscht wird, wird nicht geändert und nicht gelöscht.',
  // An activity emptied with its last evidence changed or added to, or
  // emptied on another way (#409), and the same of a defect (#412).
  HT010:
    'Was nach Ablauf der Aufbewahrung gelöscht ist, wird nicht geändert und nimmt nichts mehr auf.',
  // A part of something that is no collective activity (#342).
  HT011: 'Ein Vorgang ist nur Teil eines Sammelvorgangs.',
  // An answer about an asset its point does not ask about in this round, or
  // without the asset its point asks about (#343).
  HT012: 'Nach dieser Anlage fragt der Punkt in diesem Rundgang nicht.',
  // A further photo of a point that is no document of its activity, or one
  // named twice (#451).
  HT013: 'Jedes Foto eines Punkts ist ein Dokument seines Vorgangs und steht nur einmal an ihm.',
  // A board on an asset that is no low-voltage installation, or such an
  // installation with boards given another kind (#349).
  HT014: 'Ein Verteiler hängt nur unter einer Niederspannungsanlage.',
  // An inverter on an asset that is no PV installation, or such an
  // installation with inverters given another kind (#461).
  HT015: 'Ein Wechselrichter hängt nur unter einer PV-Anlage.',
  // A board in a building its installation neither stands in nor supplies (#495).
  HT016:
    'Ein Verteiler steht im Gebäude seiner Niederspannungsanlage oder in einem, das sie versorgt.',
  // A round opened again that is not handed in, is countersigned, or has a
  // defect with a work order or an evidence that still counts (#510).
  HT017:
    'Ein abgegebener Rundgang wird bis zur Gegenzeichnung wieder geöffnet, solange kein Mangel daraus einen Auftrag hat.',
  // A briefing the application writes without the page the person saw (#545).
  HT018: 'Eine Einweisung nennt die Seite, die die Person gesehen und unterschrieben hat.',
  // A role of the operator's own that would lead it or hold a right that
  // stays with the Leitung (#534).
  HT019: 'Eine eigene Rolle führt den Betreiber nicht und hält kein Recht, das der Leitung bleibt.',
  // A duty of a collective activity itself, which has none of its own (#551).
  HT020: 'Ein Sammelvorgang trägt keine eigene Pflicht; jede Anlage darin trägt ihre.',
  // A showing or a delivery of a code changed or removed before its year (#654).
  HT021:
    'Wer einen Code gesehen hat und welches Gerät einen bekam, bleibt, wie es geschrieben wurde. Nach einem Jahr löscht es der Fristenlauf.',
  // A way in deleted rather than marked (#654).
  HT022: 'Ein Zugang wird als entfernt markiert und nicht gelöscht.',
  // A copy handed out that is gone, lost or out already (#656).
  HT023:
    'Dieses Exemplar lässt sich nicht ausgeben: es ist verloren, entfernt oder schon ausgegeben.',
  // A handing out or its end changed or removed before its time (#656).
  HT024:
    'Eine Ausgabe und ihre Rückgabe bleiben, wie sie geschrieben wurden. Drei Jahre nach dem Ende des Jahres der Rückgabe schlägt die Anwendung vor, sie zu löschen.',
  // A copy that is out marked removed, by itself or with what it hangs on (#656).
  HT025:
    'Hier hängt ein ausgegebenes Exemplar eines Schlüssels. Erst zurücknehmen oder als verloren eintragen, dann entfernen.',
  // The end of a handing out that is not there (#656).
  HT026: 'Diese Ausgabe gibt es nicht oder nicht mehr.',
  // A copy signed for ahead of the server, long ago or before it was made (#656).
  HT027:
    'Der Zeitpunkt der Unterschrift liegt in der Zukunft, über dreißig Tage zurück oder vor dem Anlegen des Exemplars.',
}

export const { answerFor, DatabaseExceptionFilter } = databaseErrors(applicationConflicts)

import {
  type Id,
  longestSignaturePath,
  longestSignerName,
  signaturePathIsValid,
  type Synced,
} from '@opengewerk/platform-domain'

import type { AreaId } from './area.js'
import type { ContractorId } from './contractor.js'
import { calendarDay, type Problems } from './fields.js'
import type { KeyCopyId, KeyId } from './key.js'
import type { PropertyId } from './location.js'
import { signatureLimits } from './signature.js'

/**
 * Handing out a copy of a key and taking it back (#656, section 4.13 of the
 * concept): "Ausgabe an Mitarbeiter und Fremdfirmen mit Unterschrift,
 * Rückgabe, Verlust; Quittung als eingefrorenes PDF".
 *
 * A copy goes to a person of the operator or to a contractor, there with the
 * name of the person who takes it, on a day to bring it back if wanted.
 * Whoever takes it signs, in the office or on the device, also without a
 * network; the account that holds the device or the browser stands on it.
 * Once written the server freezes the receipt, and the PDF is made from that
 * frozen state with the signature of the instance. A return or a loss is an
 * entry of its own beside the handing out, which is never changed.
 *
 * Handing out and taking back is for the Objektleitung and above
 * (`key.issue`, decided on 11.12.2026). A receipt stays three years from the
 * end of the year of its return or loss; one that is open stays.
 */

export type KeyIssueId = Id<'key-issue'>
export type KeyReturnId = Id<'key-return'>

/** To whom a copy goes: a person of the operator, or a contractor with the name of who takes it there. */
export const keyRecipientKinds = ['staff', 'contractor'] as const
export type KeyRecipientKind = (typeof keyRecipientKinds)[number]

/** How a handing out ends: brought back with a signature, or lost with a reason. */
export const keyReturnKinds = ['returned', 'lost'] as const
export type KeyReturnKind = (typeof keyReturnKinds)[number]

export const keyRecipientKindLabel: Readonly<Record<KeyRecipientKind, string>> = {
  staff: 'Person des Betreibers',
  contractor: 'Fremdfirma',
}

export const keyReturnKindLabel: Readonly<Record<KeyReturnKind, string>> = {
  returned: 'Zurückgegeben',
  lost: 'Verloren',
}

export const keyIssueLimits = {
  /** The name in block letters is a name like the typed name under a signature. */
  personName: longestSignerName,
  deviceInfo: signatureLimits.deviceInfo,
  lostReason: 500,
  /** A receipt stays this many years from the end of the year it ended. */
  receiptYears: 3,
} as const

/**
 * What a receipt says, frozen the moment the handing out is written, so that
 * the PDF tells what was handed out even after the key, its rooms or the
 * firm changed: the system, the key and the copy, what it locks, to whom, by
 * when, and who handed it out.
 */
export interface KeyIssueState {
  readonly version: 1
  readonly property: string
  readonly system: string
  readonly key: { readonly number: string; readonly name: string }
  /** "T-03/5". */
  readonly copy: string
  /** "U.01 Hausanschluss, U.03 Elektroraum", as the person who handed out saw it. */
  readonly locks: string
  /** "Marco Petri, Elektro Beispiel GmbH", or the name of the person of the operator. */
  readonly recipient: string
  readonly dueOn: string | null
  /** Who handed it out, by the name of the account. */
  readonly issuedBy: string
  readonly signedAt: string
}

/**
 * A copy handed out, as the office or the device writes it and the sync
 * carries it. Written once and never changed; the server adds who handed it
 * out and freezes the receipt.
 */
export interface KeyIssue extends Synced {
  readonly id: KeyIssueId
  readonly copyId: KeyCopyId
  readonly keyId: KeyId
  readonly propertyId: PropertyId
  readonly areaId: AreaId
  readonly recipientKind: KeyRecipientKind
  /** The person of the operator, for a copy that goes to one. */
  readonly recipientUserId: string | null
  /** The firm, for a copy that goes to a contractor. */
  readonly contractorId: ContractorId | null
  /** Who takes it, in block letters: the person of the firm, or the one of the operator. */
  readonly personName: string
  readonly dueOn: string | null
  /** The drawing, as a path in the units of `signatureBox` of the foundation. */
  readonly path: string
  /** The clock of the device or the browser at the moment it was signed. */
  readonly signedAt: Date
  readonly deviceInfo: string | null
  /** The account that handed it out, which the server writes. */
  readonly issuedBy: string
  /** The receipt, frozen by the server once the row is written. */
  readonly state: KeyIssueState | null
}

/**
 * The end of a handing out: brought back, with the signature of whoever takes
 * it back, or lost, with the reason. One per handing out, never changed; a
 * loss marks the copy lost and blocks its label.
 */
export interface KeyReturn extends Synced {
  readonly id: KeyReturnId
  readonly issueId: KeyIssueId
  readonly copyId: KeyCopyId
  readonly propertyId: PropertyId
  readonly areaId: AreaId
  readonly kind: KeyReturnKind
  /** The day it came back or was found lost. */
  readonly endedOn: string
  readonly path: string | null
  readonly lostReason: string | null
  /** The account that took it back or recorded the loss, which the server writes. */
  readonly recordedBy: string
}

/**
 * What is wrong with a handing out as it arrives, one sentence per field: to
 * whom, the name in block letters, the day to bring it back, which is not
 * before today, and the drawing, which is required.
 */
export function keyIssueProblems(
  issue: Readonly<Record<string, unknown>>,
  today: string,
): Readonly<Problems> {
  const problems: Problems = {}
  const kind = issue['recipientKind']

  if (!keyRecipientKinds.includes(kind as KeyRecipientKind)) {
    problems['recipientKind'] =
      'An wen geht das Exemplar: eine Person des Betreibers oder eine Fremdfirma?'
  } else if (kind === 'staff' && typeof issue['recipientUserId'] !== 'string') {
    problems['recipientUserId'] = 'Welche Person bekommt das Exemplar?'
  } else if (kind === 'contractor' && typeof issue['contractorId'] !== 'string') {
    problems['contractorId'] = 'Welche Fremdfirma bekommt das Exemplar?'
  }

  const name = issue['personName']
  const trimmed = typeof name === 'string' ? name.trim() : ''

  if (trimmed === '') {
    problems['personName'] = 'Der Name der Person, die das Exemplar entgegennimmt, fehlt.'
  } else if (trimmed.length > keyIssueLimits.personName) {
    problems['personName'] = `Der Name hat höchstens ${String(keyIssueLimits.personName)} Zeichen.`
  }

  const due = issue['dueOn']

  if (due !== undefined && due !== null && due !== '') {
    // A day of the calendar, not only its shape: 2027-02-30 is none.
    if (!calendarDay(due)) {
      problems['dueOn'] = 'Der Tag der Rückgabe ist ein Datum.'
    } else if (due < today) {
      problems['dueOn'] = 'Der Tag der Rückgabe liegt nicht vor heute.'
    }
  }

  const path = issue['path']

  if (path === null || path === undefined || path === '') {
    problems['path'] = 'Es fehlt die Unterschrift der Person, die das Exemplar entgegennimmt.'
  } else if (typeof path !== 'string' || !signaturePathIsValid(path)) {
    problems['path'] =
      `Die Unterschrift ist ein Linienzug im Feld, höchstens ${String(longestSignaturePath)} Zeichen.`
  }

  const device = issue['deviceInfo']

  if (
    device !== undefined &&
    device !== null &&
    (typeof device !== 'string' || device.length > keyIssueLimits.deviceInfo)
  ) {
    problems['deviceInfo'] =
      `Die Angabe zum Gerät hat höchstens ${String(keyIssueLimits.deviceInfo)} Zeichen.`
  }

  return problems
}

/**
 * What is wrong with a return or a loss, one sentence per field: the day,
 * which is not in the future, and a signature for a return or a reason for
 * a loss.
 */
export function keyReturnProblems(
  ending: Readonly<Record<string, unknown>>,
  today: string,
): Readonly<Problems> {
  const problems: Problems = {}
  const kind = ending['kind']
  const day = ending['endedOn']

  if (!keyReturnKinds.includes(kind as KeyReturnKind)) {
    problems['kind'] = 'Zurückgegeben oder verloren?'
  }

  if (!calendarDay(day)) {
    problems['endedOn'] = 'An welchem Tag?'
  } else if (day > today) {
    problems['endedOn'] = 'Der Tag liegt nicht in der Zukunft.'
  }

  if (kind === 'returned') {
    const path = ending['path']

    if (typeof path !== 'string' || path === '' || !signaturePathIsValid(path)) {
      problems['path'] = 'Es fehlt die Unterschrift dessen, der das Exemplar zurücknimmt.'
    }
  }

  if (kind === 'lost') {
    const reason = ending['lostReason']
    const trimmed = typeof reason === 'string' ? reason.trim() : ''

    if (trimmed === '') {
      problems['lostReason'] = 'Wie ging das Exemplar verloren?'
    } else if (trimmed.length > keyIssueLimits.lostReason) {
      problems['lostReason'] =
        `Der Grund hat höchstens ${String(keyIssueLimits.lostReason)} Zeichen.`
    }
  }

  return problems
}

/**
 * The day until which a receipt stays: three years from the end of the year
 * its handing out ended, by return or loss (decided on 11.12.2026). An open
 * one has none and stays.
 */
export function keyReceiptKeptUntil(endedOn: string | null): string | null {
  if (endedOn === null) {
    return null
  }

  const year = Number(endedOn.slice(0, 4))

  return `${String(year + keyIssueLimits.receiptYears)}-12-31`
}

/** Whether a copy handed out on `issue` is overdue on `today`. */
export function keyIssueOverdue(
  issue: { readonly dueOn: string | null },
  ended: boolean,
  today: string,
): boolean {
  return !ended && issue.dueOn !== null && issue.dueOn < today
}

/** How a copy stands in the overview of the keys (#657). */
export type KeyOverviewState = 'out' | 'overdue' | 'lost'

/**
 * A copy in the overview of the keys (#657): handed out and not back, or
 * lost, with who has it or had it as the receipt says, since when and until
 * when, and where it belongs. Read with the right to the overview.
 */
export interface KeyOverviewEntry {
  readonly issueId: string
  readonly copyId: string
  readonly copy: string
  readonly key: { readonly id: string; readonly number: string; readonly name: string }
  readonly system: { readonly id: string; readonly name: string }
  readonly property: { readonly id: string; readonly name: string }
  readonly recipient: string
  /** The person who took it, as the receipt names them. */
  readonly person: string
  /** Under the person: the firm, or the roles of a person of the operator. */
  readonly detail: string | null
  readonly since: string
  readonly dueOn: string | null
  readonly state: KeyOverviewState
}

/** A copy of the person themselves (#657), as "Konto" lists it. */
export interface OwnKeyEntry {
  readonly issueId: string
  readonly copy: string
  readonly keyName: string
  readonly property: string
  readonly since: string
  readonly dueOn: string | null
  readonly overdue: boolean
}

/** The words of the overview of the keys (#657). */
export const keyOverviewLabels: Readonly<Record<KeyOverviewState, string>> = {
  out: 'Ausgegeben',
  overdue: 'Überfällig',
  lost: 'Verloren',
}

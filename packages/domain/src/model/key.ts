import type { Id, Synced, TenantOwned } from '@opengewerk/platform-domain'

import { labelBatchMost } from './label.js'

/**
 * A row kept in the office and with a connection only, marked when removed
 * (decided for #655: on a device with #656).
 */
interface KeptInTheOffice extends TenantOwned {
  readonly deletedAt: Date | null
}

/**
 * A locking system of a property (#655, section 4.13 of the concept): its keys
 * with a number, what each locks and its copies. A locking system belongs to
 * exactly one property and stands in its area; a master key is a key that
 * locks many rooms (decided on 11.12.2026). Made and kept from the
 * Objektleitung on (`key.write`), read by whoever may read the keys
 * (`key.read`), within the own areas.
 */
export type LockingSystemId = Id<'locking-system'>

export interface LockingSystem extends KeptInTheOffice {
  readonly id: LockingSystemId
  readonly propertyId: Id<'property'>
  readonly areaId: Id<'area'>
  /** "Schließanlage Schulzentrum". */
  readonly name: string
  /** Maker, line and security card, in words: "BKS Janus, Sicherungskarte 41-8820". */
  readonly description: string | null
}

export type KeyId = Id<'key'>

/**
 * A key of a locking system: its number on the plan of the system, what it is
 * called and what it locks, as a list of the rooms of the property or every
 * room of it. A plan of the system as a matrix is the table to hand out, not
 * a record of its own.
 */
export interface Key extends Synced {
  readonly id: KeyId
  readonly lockingSystemId: LockingSystemId
  readonly propertyId: Id<'property'>
  readonly areaId: Id<'area'>
  /** "T-03", "GHS": once in its locking system. */
  readonly number: string
  /** "Technikräume", "Generalhauptschlüssel". */
  readonly name: string
  /** Locks every room of the property, as a master key does. */
  readonly locksEveryRoom: boolean
}

/** A room a key locks, one row each; deleted when it no longer does. */
export interface KeyRoom extends TenantOwned {
  readonly id: Id<'key-room'>
  readonly keyId: KeyId
  readonly roomId: Id<'room'>
  readonly propertyId: Id<'property'>
  readonly areaId: Id<'area'>
}

export type KeyCopyId = Id<'key-copy'>

/**
 * A copy of a key, with its own number, so that handing out and taking back
 * mean one particular piece: "T-03/2" is the second copy of the key T-03. A
 * copy that is lost stays with that state and is never deleted; it can no
 * longer be handed out (#656).
 */
export interface KeyCopy extends Synced {
  readonly id: KeyCopyId
  readonly keyId: KeyId
  readonly propertyId: Id<'property'>
  readonly areaId: Id<'area'>
  /** 1, 2, 3: once in its key. */
  readonly number: number
  /** When it was recorded as lost, or null for one that is not. */
  readonly lostAt: Date | null
  readonly lostReason: string | null
}

/**
 * The label on a copy (#655): what a scan on site finds the copy by (#656).
 * A blocked one opens nothing.
 */
export interface KeyCopyLabel extends Synced {
  readonly id: Id<'key-copy-label'>
  readonly copyId: KeyCopyId
  readonly propertyId: Id<'property'>
  readonly areaId: Id<'area'>
  readonly code: string
  readonly blockedAt: Date | null
}

export const keyLimits = {
  lockingSystemName: 120,
  lockingSystemDescription: 200,
  keyNumber: 20,
  keyName: 120,
  /**
   * Copies made at once, and copies a key holds at most: as many as one print
   * of labels takes, so that every copy gets its label in one go.
   */
  copiesAtOnce: 50,
  copies: labelBatchMost,
  /** The highest number of a copy; numbers are not taken again. */
  copyNumber: 999,
  lostReason: 500,
} as const

/** How a copy is called: the number of its key and its own, "T-03/2". */
export function keyCopyName(keyNumber: string, copyNumber: number): string {
  return `${keyNumber}/${String(copyNumber)}`
}

/**
 * The rooms of a key as a person tells them apart: a name two rooms share
 * says its building, and where that is not enough its floor as well. A name
 * only one room has stays as it is.
 */
export function distinctRoomTitles(
  rooms: readonly {
    readonly id: string
    readonly title: string
    readonly building: string | null
    readonly floor: string | null
  }[],
): ReadonlyMap<string, string> {
  const shared = (titles: readonly string[]) =>
    new Set(titles.filter((title, index) => titles.indexOf(title) !== index))
  const twice = shared(rooms.map((room) => room.title))
  const withBuilding = rooms.map((room) =>
    twice.has(room.title) && room.building !== null
      ? `${room.title} (${room.building})`
      : room.title,
  )
  const stillTwice = shared(withBuilding)

  const withFloor = rooms.map((room, index) => {
    const title = withBuilding[index] ?? room.title

    if (!stillTwice.has(title) || room.floor === null) {
      return title
    }

    const where = [room.building, room.floor].filter((part) => part !== null).join(', ')

    return `${room.title} (${where})`
  })
  // What is still shared, say a room named as another one is told apart, is
  // counted in the order the rooms came.
  const left = shared(withFloor)
  const taken = new Set(withFloor)
  const counted = new Map<string, number>()

  return new Map(
    rooms.map((room, index) => {
      const title = withFloor[index] ?? room.title

      if (!left.has(title)) {
        return [room.id, title]
      }

      const seen = counted.get(title) ?? 0

      counted.set(title, seen + 1)

      if (seen === 0) {
        return [room.id, title]
      }

      // The count skips what another room is called already.
      let nth = seen + 1

      while (taken.has(`${title} (${String(nth)})`)) {
        nth += 1
      }

      const numbered = `${title} (${String(nth)})`

      taken.add(numbered)

      return [room.id, numbered]
    }),
  )
}

const said = (value: string) => value.trim().length > 0

/** What is wrong with a locking system as entered, in a sentence, or null. */
export function lockingSystemProblem(system: {
  readonly name: string
  readonly description: string | null
}): string | null {
  if (!said(system.name)) {
    return 'Wie heißt die Schließanlage?'
  }

  if (system.name.trim().length > keyLimits.lockingSystemName) {
    return `Der Name einer Schließanlage hat höchstens ${String(keyLimits.lockingSystemName)} Zeichen.`
  }

  if (
    system.description !== null &&
    system.description.trim().length > keyLimits.lockingSystemDescription
  ) {
    return `Die Beschreibung hat höchstens ${String(keyLimits.lockingSystemDescription)} Zeichen.`
  }

  return null
}

/** What is wrong with a key as entered, in a sentence, or null. */
export function keyProblem(key: {
  readonly number: string
  readonly name: string
  readonly locksEveryRoom: boolean
  readonly roomIds: readonly string[]
}): string | null {
  if (!said(key.number)) {
    return 'Welche Nummer trägt der Schlüssel?'
  }

  if (key.number.trim().length > keyLimits.keyNumber) {
    return `Die Nummer eines Schlüssels hat höchstens ${String(keyLimits.keyNumber)} Zeichen.`
  }

  if (key.number.includes('/')) {
    return 'Die Nummer eines Schlüssels enthält keinen Schrägstrich: er trennt die Nummer des Exemplars.'
  }

  if (!said(key.name)) {
    return 'Wie heißt der Schlüssel?'
  }

  if (key.name.trim().length > keyLimits.keyName) {
    return `Die Bezeichnung eines Schlüssels hat höchstens ${String(keyLimits.keyName)} Zeichen.`
  }

  if (key.locksEveryRoom && key.roomIds.length > 0) {
    return 'Ein Schlüssel für alle Räume nennt keine einzelnen Räume.'
  }

  return null
}

/** What is wrong with a number of copies to make, in a sentence, or null. */
export function keyCopiesProblem(wanted: number, held: number): string | null {
  if (!Number.isInteger(wanted) || wanted < 1 || wanted > keyLimits.copiesAtOnce) {
    return `Auf einmal entstehen 1 bis ${String(keyLimits.copiesAtOnce)} Exemplare.`
  }

  if (held + wanted > keyLimits.copies) {
    return `Ein Schlüssel hat höchstens ${String(keyLimits.copies)} Exemplare.`
  }

  return null
}

/** A room as a key names it, by its number and name. */
export interface KeyRoomName {
  readonly id: Id<'room'>
  readonly name: string
}

/** A locking system as the list of the office shows it, with what it holds. */
export interface LockingSystemEntry {
  readonly id: LockingSystemId
  readonly propertyId: Id<'property'>
  readonly property: string
  readonly name: string
  readonly description: string | null
  readonly keys: number
  readonly copies: number
}

/** A key as the page of its locking system lists it. */
export interface KeyEntry {
  readonly id: KeyId
  readonly number: string
  readonly name: string
  readonly locksEveryRoom: boolean
  /** The rooms it locks that the person asking sees, by name. */
  readonly rooms: readonly KeyRoomName[]
  /** The rooms it locks in an area the person asking does not hold. */
  readonly hiddenRooms: number
  readonly copies: number
}

/**
 * A row as a route hands it out: when it last changed stays on the server
 * (#157), as for every record.
 */
export type HandedOut<Row> = Omit<Row, 'updatedAt'>

/** The page of a locking system: the system, its property and its keys by number. */
export interface LockingSystemPage {
  readonly system: HandedOut<LockingSystem>
  readonly property: string
  readonly keys: readonly KeyEntry[]
  /** Whether the person sees every room of the property, which a new key for every room needs (#707). */
  readonly everyRoomOpen: boolean
}

/** A copy as the page of its key lists it. */
export interface KeyCopyEntry {
  readonly id: KeyCopyId
  readonly number: number
  /** "T-03/2". */
  readonly name: string
  readonly lostAt: string | null
  readonly lostReason: string | null
  /** Its valid label, or null for a copy without one. */
  readonly labelId: string | null
  /** Who has it now (#656), or null for a copy in the cabinet. */
  readonly issue: {
    readonly id: string
    /** "Marco Petri, Elektro Beispiel GmbH". */
    readonly recipient: string
    readonly since: string
    readonly dueOn: string | null
    readonly overdue: boolean
  } | null
  /** The handing out its receipt is of: the open one, else the last that ended. */
  readonly receiptId: string | null
}

/** The page of a key: the key, its system, the rooms it locks and its copies by number. */
export interface KeyPage {
  readonly key: HandedOut<Key>
  readonly system: { readonly id: LockingSystemId; readonly name: string }
  readonly property: string
  readonly rooms: readonly KeyRoomName[]
  readonly hiddenRooms: number
  /**
   * Whether the person sees every room of the property (#705): only then may
   * they change whether the key locks every room, which would otherwise say
   * something new about rooms in an area they do not hold.
   */
  readonly everyRoomOpen: boolean
  readonly copies: readonly KeyCopyEntry[]
}

/** Why "every room" stays as it is for a person who does not see all rooms of the property (#705). */
export const everyRoomHeld =
  'Ob der Schlüssel alle Räume schließt, ändert nur, wer alle Räume der Liegenschaft sieht. Ein Teil davon liegt in einem Bereich, den Sie nicht sehen.'

/** "alle Räume", "U.03 Elektroraum, E.14 Heizraum", with the rooms not shown counted. */
export function keyLocksWords(key: {
  readonly locksEveryRoom: boolean
  readonly rooms: readonly KeyRoomName[]
  readonly hiddenRooms: number
}): string {
  const hidden =
    key.hiddenRooms === 0
      ? []
      : [
          key.hiddenRooms === 1
            ? '1 Raum in einem anderen Bereich'
            : `${String(key.hiddenRooms)} Räume in anderen Bereichen`,
        ]

  // A key for every room counts the rooms the person does not see as well (#705).
  if (key.locksEveryRoom) {
    return ['alle Räume der Liegenschaft', ...hidden.map((each) => `davon ${each}`)].join(', ')
  }

  const parts = [...key.rooms.map((room) => room.name), ...hidden]

  return parts.length === 0 ? 'keinen Raum' : parts.join(', ')
}

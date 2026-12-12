import type { Id, Synced } from '@opengewerk/platform-domain'

// The rules of a way in and the answer to a showing are the foundation's,
// shared with the application for trades (ADR 0010 in the repository
// opengewerk): the length of what it opens, of its hint and of its value.
export {
  accessDesignationMaxLength,
  accessHintMaxLength,
  accessProblem,
  accessValueMaxLength,
  type AccessValueState,
  type RevealedAccess,
} from '@opengewerk/platform-domain'

/**
 * A way into a property or a room of it (#654, sections 4.1 and 4.13 of the
 * concept): the key safe in the yard, the code of the alarm, the lock of the
 * server room. What it opens and a hint travel like any record of the place
 * and stand in the change log; the value does not. It is sealed in the store
 * of the secrets under the purpose `place_access` and the id of the access,
 * with the building block of the foundation, and a change of it shows here
 * only as `valueSetAt`.
 *
 * Who sees the accesses of a place sees what they open and their hints,
 * within the own areas (`code.reveal`); a value shows only on request, and
 * every showing is a `PlaceAccessReveal`. A device holds the value only while
 * its person has an open round, work order or activity at the property, and
 * then also without a network (decided on 11.12.2026).
 */
export type PlaceAccessId = Id<'place-access'>

export interface PlaceAccess extends Synced {
  readonly id: PlaceAccessId
  readonly propertyId: Id<'property'>
  readonly areaId: Id<'area'>
  /** The room it opens; none for one of the property itself. */
  readonly roomId: Id<'room'> | null
  /** What it opens: "Schlüsseltresor Hof", "Serverraum E.07". */
  readonly designation: string
  /** Where and how, in words: "Tresor links neben dem Hoftor." */
  readonly hint: string | null
  /** When the value was last set, or null for an access that is only a hint. */
  readonly valueSetAt: Date | null
}

/**
 * That somebody saw the value of an access, and when: written by the device
 * that showed it, through the outbox and so also without a network, or by
 * the route that hands the value to the office. Who it was the server writes
 * from the request, and the row is never changed. It stays a year and then
 * goes (decided on 11.12.2026).
 */
export interface PlaceAccessReveal extends Synced {
  readonly id: Id<'place-access-reveal'>
  readonly accessId: PlaceAccessId
  readonly propertyId: Id<'property'>
  readonly areaId: Id<'area'>
  readonly userId: string
  /** When the value was shown, on the clock of the device that showed it. */
  readonly revealedAt: Date
  /** Which value was shown, by when it was set. */
  readonly valueSetAt: Date | null
}

/** How long a showing stays in the log: a year, then the pass of the deadlines takes it away. */
export const accessRevealMonths = 12

/** How long a value stays on a screen after it was shown, in seconds. */
export const accessShownSeconds = 60

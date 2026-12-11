import type { Store } from '@opengewerk/platform-domain'

import type { Problems } from './fields.js'

/**
 * A vehicle as a store (#653, section 4.12 of the concept: "Lager und
 * Fahrzeuge mit Bestand"): a store of the foundation that this application
 * marks as a vehicle with its number plate, and that may be given to a
 * person (decided on 11.12.2026: possible, and none as shipped). Stock,
 * minimum, receipts, counts, write-offs, bins and the withdrawal at a work
 * order are those of every store. Like the stores, a vehicle belongs to the
 * operator and lies in no area (2.8).
 *
 * With a person, its stock shows what that person uses: the description of
 * the processing says so.
 */
export const vehicleLimits = {
  /** A German number plate with its separators, "HD-HT 214", and room to spare. */
  plate: 12,
} as const

/** A store of this application: one of the foundation, a vehicle or not. */
export interface OperatorStore extends Store {
  readonly vehicle: boolean
  /** The number plate of a vehicle; none for a store in a room. */
  readonly plate: string | null
  /** The person a vehicle is given to, where it is given to one. */
  readonly userId: string | null
}

/**
 * A store as the office reads it (#653): with the name of the person a
 * vehicle is given to. A device holds the store without the person.
 */
export interface StoreEntry extends OperatorStore {
  readonly person: string | null
}

/** What a store says of itself in a line: its name, and for a vehicle its plate. */
export function storeLine(store: Pick<OperatorStore, 'name' | 'vehicle' | 'plate'>): string {
  return store.vehicle && store.plate !== null ? `${store.name} (${store.plate})` : store.name
}

/**
 * What is wrong with what this application adds to a store, as it would
 * stand afterwards: a vehicle carries a plate and may be given to a person,
 * a store in a room has neither. The foundation checks the name and where it is.
 */
export function vehicleProblems(store: Readonly<Record<string, unknown>>): Readonly<Problems> {
  const problems: Problems = {}
  const vehicle = store['vehicle']
  const plate = store['plate']
  const userId = store['userId']

  if (vehicle !== undefined && typeof vehicle !== 'boolean') {
    problems['vehicle'] = 'Ein Lager ist ein Fahrzeug oder nicht.'
  }

  if (vehicle === true) {
    if (typeof plate !== 'string' || plate.trim() === '') {
      problems['plate'] = 'Ein Fahrzeug braucht sein Kennzeichen.'
    } else if (plate.trim() !== plate || plate.length > vehicleLimits.plate) {
      problems['plate'] =
        `Das Kennzeichen hat höchstens ${String(vehicleLimits.plate)} Zeichen, ohne Leerzeichen am Rand.`
    }

    if (userId !== undefined && userId !== null && typeof userId !== 'string') {
      problems['userId'] = 'Diese Person arbeitet nicht für den Betreiber.'
    }
  } else if (vehicle === false) {
    if (plate !== undefined && plate !== null) {
      problems['plate'] = 'Nur ein Fahrzeug hat ein Kennzeichen.'
    }

    if (userId !== undefined && userId !== null) {
      problems['userId'] = 'Nur ein Fahrzeug wird einer Person gegeben.'
    }
  }

  return problems
}

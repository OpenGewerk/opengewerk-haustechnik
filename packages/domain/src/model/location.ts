import { type FederalState, federalStates, type Id, type Synced } from '@opengewerk/platform-domain'

import type { AreaId } from './area.js'
import { optional, type Problems, required, wholeFromTo } from './fields.js'
import { costCenterProblem } from './costs.js'

/**
 * The place, the one half of the data model (section 2.2 of the concept,
 * ADR 0002): a property, the buildings on it, their floors and the rooms on a
 * floor. The levels are those of the concept and no setting. Every level
 * carries the ids of the levels above it, and the area of its property
 * (ADR 0003).
 */
export type PropertyId = Id<'property'>
export type BuildingId = Id<'building'>
export type FloorId = Id<'floor'>
export type RoomId = Id<'room'>

/**
 * A property: a site or a campus with an address and a federal state, in one
 * area of its tenant. The state decides with the kinds of its buildings which
 * duties are proposed.
 */
export interface Property extends Synced {
  readonly id: PropertyId
  readonly areaId: AreaId
  readonly name: string
  readonly street: string
  readonly postalCode: string
  readonly city: string
  readonly federalState: FederalState
  /** What somebody has to know before going there: the way in, where the key is. */
  readonly note: string | null
}

/** A building on a property, with the kinds it is used as. */
export interface Building extends Synced {
  readonly id: BuildingId
  readonly propertyId: PropertyId
  /** Its area: its own where it has one, else the one of its property (section 2.8 of the concept). */
  readonly areaId: AreaId
  /** The area given to the building itself, or nothing where it has the one of its property. */
  readonly ownAreaId: AreaId | null
  readonly name: string
  readonly shortCode: string | null
  readonly kinds: readonly BuildingKind[]
  readonly yearBuilt: number | null
  /** The gross floor area after DIN 277, in hundredths of a square metre (#649). */
  readonly grossAreaCenti: number | null
  /**
   * The net room area after DIN 277, in hundredths of a square metre (#649):
   * what the consumption per square metre is reckoned on, as in the energy
   * certificate of a building that is no dwelling.
   */
  readonly netAreaCenti: number | null
  /** The cost centre of the building for the view of costs (#660), as the operator names it. */
  readonly costCenter: string | null
}

/** A floor of a building, ordered by its level: nought is the ground floor. */
export interface Floor extends Synced {
  readonly id: FloorId
  readonly buildingId: BuildingId
  readonly propertyId: PropertyId
  readonly areaId: AreaId
  readonly name: string
  readonly level: number
}

/** A room on a floor, with a number or a name or both. */
export interface Room extends Synced {
  readonly id: RoomId
  readonly floorId: FloorId
  readonly buildingId: BuildingId
  readonly propertyId: PropertyId
  readonly areaId: AreaId
  readonly number: string | null
  readonly name: string | null
  readonly use: string | null
  /** Its area in hundredths of a square metre (#649). */
  readonly areaCenti: number | null
}

/**
 * What a building is used for, which decides with the federal state which
 * duties are proposed (section 2.2 of the concept, ADR 0005, point 14).
 *
 * Not a list of our own (Leitentscheidung 11): the special buildings of § 38
 * Abs. 2 LBO Baden-Württemberg, in the state of the pilot operation and the
 * first state the packages cover, without their sizes, which are conditions of
 * a duty and not a kind of building. Beside them the residential building,
 * the garage, which has an ordinance of its own, the outdoor facility, which
 * ADR 0002 makes a building, and a building of no listed kind.
 *
 * A building has one kind or several: a school with an assembly hall is a
 * meeting place as well, and the duties of both are proposed for it.
 */
export const buildingKinds = [
  'residential',
  'high_rise',
  'retail',
  'commercial',
  'office',
  'school',
  'care',
  'assembly',
  'hospital',
  'accommodation',
  'restaurant',
  'detention',
  'garage',
  'outdoor',
  'other',
] as const

export type BuildingKind = (typeof buildingKinds)[number]

/** The kinds of buildings in the words of the people who work with them. */
export const buildingKindLabel: Readonly<Record<BuildingKind, string>> = {
  residential: 'Wohngebäude',
  high_rise: 'Hochhaus',
  retail: 'Verkaufsstätte',
  commercial: 'Gewerbebau',
  office: 'Büro- und Verwaltungsgebäude',
  school: 'Schule oder Hochschule',
  care: 'Einrichtung zur Betreuung, Unterbringung oder Pflege',
  assembly: 'Versammlungs- oder Sportstätte',
  hospital: 'Krankenhaus',
  accommodation: 'Gemeinschaftsunterkunft oder Beherbergungsstätte',
  restaurant: 'Gaststätte',
  detention: 'Justizvollzug oder Maßregelvollzug',
  garage: 'Garage',
  outdoor: 'Außenanlage',
  other: 'Sonstiges Gebäude',
}

/** The bounds of the fields of a place, the same in the form, the sync and the database. */
export const locationLimits = {
  name: 120,
  street: 120,
  city: 80,
  propertyNote: 2000,
  shortCode: 20,
  floorName: 60,
  roomNumber: 30,
  roomUse: 120,
  earliestYearBuilt: 1000,
  latestYearBuilt: 2100,
  lowestLevel: -20,
  highestLevel: 200,
  /** The largest area of a building or a room, in hundredths of a square metre: ten million square metres. */
  largestAreaCenti: 1_000_000_000,
} as const

/** The fields that hold an area, each in hundredths of a square metre (#649). */
export const areaFields = ['grossAreaCenti', 'netAreaCenti', 'areaCenti'] as const

const areaSentence =
  'Eine Fläche ist eine Zahl in Quadratmetern von 0 bis 10.000.000, mit höchstens zwei Stellen nach dem Komma.'

/** What a number that is no area hears: it is stored in hundredths, which a form converts and a route does not. */
const areaCentiSentence =
  'Eine Fläche ist eine ganze Zahl in Hundertsteln eines Quadratmeters von 0 bis 1.000.000.000.'

/** Whether a value is an area as stored: a whole number of hundredths, from nought up to the largest. */
function isArea(value: unknown): boolean {
  return wholeFromTo(value, 0, locationLimits.largestAreaCenti)
}

/** The problem of an area field where it has one; nothing, nothing given and null are fine. */
function areaProblem(problems: Problems, record: Readonly<Record<string, unknown>>, field: string) {
  const value = record[field]

  if (value !== undefined && value !== null && !isArea(value)) {
    // Text is what a form could not read; a number came as hundredths.
    problems[field] = typeof value === 'number' ? areaCentiSentence : areaSentence
  }
}

/** The units an area may be written with, after its number. */
const areaUnits = ['m²', 'm2', 'qm'] as const

/**
 * An area as somebody types it, in square metres, into hundredths: "1.480",
 * "38,2", "1480.25" or "1.480,25 m²". Empty is no area. What cannot be read
 * comes back as it was typed, so that the check names it (#649).
 */
export function areaCentiFrom(typed: string | undefined | null): number | string | null {
  const given = (typed ?? '').trim()

  if (given === '') {
    return null
  }

  // The unit only after the number, never within it or alone; read without
  // a pattern, so that a long run of spaces costs nothing.
  const unit = areaUnits.find((each) => given.toLowerCase().endsWith(each))
  const trimmed = unit === undefined ? given : given.slice(0, -unit.length).trim()

  if (trimmed === '') {
    return given
  }

  // A comma is the decimal separator; with one, every point groups thousands.
  // Without one, a point followed by exactly three digits groups thousands
  // ("1.480"), any other point is the decimal separator ("1480.25").
  let normalised: string

  if (trimmed.includes(',')) {
    // The points stand between groups of three, or there are none.
    const [whole = ''] = trimmed.split(',')

    if (!/^\d+$|^\d{1,3}(\.\d{3})+$/.test(whole)) {
      return trimmed
    }

    normalised = trimmed.replace(/\./g, '').replace(',', '.')
  } else if (/^\d{1,3}(\.\d{3})+$/.test(trimmed)) {
    normalised = trimmed.replace(/\./g, '')
  } else {
    normalised = trimmed
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalised)) {
    return trimmed
  }

  const [whole = '0', fraction = ''] = normalised.split('.')
  const centi = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))

  return centi > locationLimits.largestAreaCenti ? trimmed : centi
}

const areaFormats = new Map<boolean, Intl.NumberFormat>()

/** An area in hundredths as the office shows it: "1.480 m²", "38,20 m²". */
export function areaText(centi: number): string {
  const whole = centi % 100 === 0
  const format =
    areaFormats.get(whole) ??
    new Intl.NumberFormat('de-DE', {
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    })

  areaFormats.set(whole, format)

  return `${format.format(centi / 100)} m²`
}

/** An area in hundredths as a field of a form holds it: "1480", "38,2". */
export function areaInput(centi: number | null): string {
  if (centi === null) {
    return ''
  }

  // With the points of the thousands, as the boards write it, which `areaCentiFrom` reads back.
  return (centi / 100).toLocaleString('de-DE', { maximumFractionDigits: 2 })
}

/**
 * What is wrong with a property, one sentence per field, empty when nothing
 * is. The area is not asked here: whether it is one of the tenant's and one
 * the person sees is a question for the database.
 */
export function propertyProblems(property: Readonly<Record<string, unknown>>): Readonly<Problems> {
  const problems: Problems = {}

  required(problems, property, 'name', locationLimits.name, 'Der Name')
  required(problems, property, 'street', locationLimits.street, 'Die Straße')
  required(problems, property, 'city', locationLimits.city, 'Der Ort')
  optional(
    problems,
    property,
    'note',
    locationLimits.propertyNote,
    `Die Notiz hat höchstens ${String(locationLimits.propertyNote)} Zeichen.`,
  )

  const postalCode = property['postalCode']

  if (
    postalCode !== undefined &&
    (typeof postalCode !== 'string' || !/^[0-9]{5}$/.test(postalCode))
  ) {
    problems['postalCode'] = 'Die Postleitzahl hat fünf Ziffern.'
  }

  const state = property['federalState']

  if (state !== undefined && !(federalStates as readonly unknown[]).includes(state)) {
    problems['federalState'] =
      state === null || state === ''
        ? 'Das Bundesland fehlt.'
        : 'Das Bundesland ist keines der sechzehn Länder.'
  }

  return problems
}

/** What is wrong with a building, one sentence per field. */
export function buildingProblems(building: Readonly<Record<string, unknown>>): Readonly<Problems> {
  const problems: Problems = {}

  required(problems, building, 'name', locationLimits.name, 'Die Bezeichnung')
  optional(
    problems,
    building,
    'shortCode',
    locationLimits.shortCode,
    `Das Kürzel hat höchstens ${String(locationLimits.shortCode)} Zeichen.`,
  )

  const kinds = building['kinds']

  if (kinds !== undefined) {
    if (!Array.isArray(kinds) || kinds.length === 0) {
      problems['kinds'] = 'Ein Gebäude hat mindestens eine Gebäudeart.'
    } else if (!kinds.every((kind) => (buildingKinds as readonly unknown[]).includes(kind))) {
      problems['kinds'] = 'Eine der Gebäudearten gibt es nicht.'
    } else if (new Set(kinds).size !== kinds.length) {
      problems['kinds'] = 'Eine Gebäudeart steht doppelt.'
    }
  }

  const year = building['yearBuilt']

  if (
    year !== undefined &&
    year !== null &&
    !wholeFromTo(year, locationLimits.earliestYearBuilt, locationLimits.latestYearBuilt)
  ) {
    problems['yearBuilt'] =
      `Das Baujahr ist eine ganze Zahl von ${String(locationLimits.earliestYearBuilt)} bis ${String(locationLimits.latestYearBuilt)}.`
  }

  areaProblem(problems, building, 'grossAreaCenti')
  areaProblem(problems, building, 'netAreaCenti')

  const center = costCenterProblem(building['costCenter'])

  if (center !== null) {
    problems['costCenter'] = center
  }

  return problems
}

/** What is wrong with a floor, one sentence per field. */
export function floorProblems(floor: Readonly<Record<string, unknown>>): Readonly<Problems> {
  const problems: Problems = {}

  required(problems, floor, 'name', locationLimits.floorName, 'Die Bezeichnung')

  const level = floor['level']

  if (
    level !== undefined &&
    !wholeFromTo(level, locationLimits.lowestLevel, locationLimits.highestLevel)
  ) {
    problems['level'] =
      `Die Ebene ist eine ganze Zahl von ${String(locationLimits.lowestLevel)} bis ${String(locationLimits.highestLevel)}: ` +
      '0 ist das Erdgeschoss, darunter liegen die Untergeschosse.'
  }

  return problems
}

/**
 * What is wrong with a room, one sentence per field. A room has a number or a
 * name, or both: a stairwell often has no number, and a numbered room no name.
 */
export function roomProblems(room: Readonly<Record<string, unknown>>): Readonly<Problems> {
  const problems: Problems = {}

  optional(
    problems,
    room,
    'number',
    locationLimits.roomNumber,
    `Die Raumnummer hat höchstens ${String(locationLimits.roomNumber)} Zeichen.`,
  )
  optional(
    problems,
    room,
    'name',
    locationLimits.name,
    `Die Bezeichnung hat höchstens ${String(locationLimits.name)} Zeichen.`,
  )
  optional(
    problems,
    room,
    'use',
    locationLimits.roomUse,
    `Die Nutzung hat höchstens ${String(locationLimits.roomUse)} Zeichen.`,
  )

  const blank = (value: unknown) => typeof value !== 'string' || value.trim() === ''

  if (
    room['number'] !== undefined &&
    room['name'] !== undefined &&
    blank(room['number']) &&
    blank(room['name'])
  ) {
    problems['number'] = 'Ein Raum hat eine Nummer oder eine Bezeichnung.'
  }

  areaProblem(problems, room, 'areaCenti')

  return problems
}

/**
 * What a room is called where one line has to say it, in a path or in the
 * name of a deadline: its number and its name, whichever it has, the number
 * first as it stands on the door. A room has one of the two (`roomProblems`),
 * so this is empty only for a room nobody could have entered.
 */
export function roomTitle(room: {
  readonly number: string | null
  readonly name: string | null
}): string {
  return [room.number, room.name]
    .filter((part): part is string => part !== null && part.trim() !== '')
    .join(' ')
}

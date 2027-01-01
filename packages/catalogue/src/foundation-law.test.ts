import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import {
  type BuildingKind,
  buildingKinds,
  type Catalogue,
  catalogueOf,
  type IsoDate,
  proposedKinds,
} from '@opengewerk/haustechnik-domain'
import {
  shippedStateLaw,
  type StateLawBuildingKind,
  type StateLawInspectedSystem,
  type StateLawInspection,
  type StateLawInstallationKind,
} from '@opengewerk/platform-domain/state-law'
import { describe, expect, it } from 'vitest'

import { readPackageFiles } from './files.js'
import { loadCatalogue } from './load.js'

// The packages Landesrecht and Gesetzliche Feiertage against the state law of
// the foundation (opengewerk-haustechnik#724, ADR 0018 in the repository
// opengewerk): the foundation holds what the law of the sixteen states says,
// for every application, and the catalogue what an operator does about it.
// Every state, every version and every interval is asked for in both. A law
// that changes in the foundation turns this red until the catalogue has it.
const shipped = readPackageFiles(fileURLToPath(new URL('../../../pakete/', import.meta.url)))
const application = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
) as { readonly version: string }
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(
  new Date(),
) as IsoDate
const { bundle, problems } = loadCatalogue(shipped, {
  applicationVersion: application.version,
  today,
})

if (!bundle) {
  throw new Error(`Die Pakete laden nicht: ${problems.join(' ')}`)
}

const catalogue: Catalogue = catalogueOf(bundle)
const states = [...new Set(shippedStateLaw.inspections.map((entry) => entry.state))].sort()

/**
 * The kinds of building of this application for each kind the foundation
 * names. A proposal too many is dismissed and one too few noticed by nobody
 * (ADR 0002): what may be any building is every building. `special` has none
 * where the authority orders the inspection in a single case, for the order
 * reaches the operator by itself (README of the package).
 */
const buildings: Readonly<Record<StateLawBuildingKind, readonly BuildingKind[]>> = {
  high_rise: ['high_rise'],
  retail: ['retail'],
  assembly: ['assembly'],
  hospital: ['hospital'],
  care: ['care'],
  accommodation: ['accommodation'],
  school: ['school'],
  garage: ['garage'],
  industrial_hall: ['commercial'],
  exhibition: ['other'],
  escape_stairway: buildingKinds,
  special: [],
  any: buildingKinds,
}

/** Bavaria means every special building, not only those the authority names one by one. */
const specialInBavaria: readonly BuildingKind[] = [
  'office',
  'commercial',
  'restaurant',
  'detention',
  'other',
]

/** An asset that is an installation the foundation names: its kind, and its characteristics where they tell it apart. */
interface Installation {
  readonly kind: string
  readonly values?: Readonly<Record<string, string | boolean>>
}

const installations: Readonly<Record<StateLawInstallationKind, readonly Installation[]>> = {
  ventilation: [
    { kind: 'raumluft.ventilation_system' },
    { kind: 'raumluft.air_conditioning_system' },
  ],
  garage_ventilation: [{ kind: 'raumluft.ventilation_system' }],
  co_warning: [{ kind: 'raumluft.co_warning_system' }],
  smoke_extraction: [{ kind: 'brandschutz.smoke_extraction', values: { kind: 'mechanical' } }],
  natural_smoke_extraction: [
    { kind: 'brandschutz.smoke_extraction', values: { kind: 'natural', release: 'manual' } },
  ],
  pressurisation: [{ kind: 'brandschutz.pressurisation_system' }],
  automatic_extinguishing: [{ kind: 'brandschutz.extinguishing_system' }],
  manual_extinguishing: [{ kind: 'brandschutz.wall_hydrant' }],
  fire_alarm: [{ kind: 'brandschutz.fire_alarm_system' }],
  manual_fire_alarm: [{ kind: 'brandschutz.fire_alarm_system' }],
  alarm: [{ kind: 'brandschutz.alarm_system' }],
  manual_alarm: [{ kind: 'brandschutz.alarm_system' }],
  safety_power_supply: [{ kind: 'elektro.safety_power_supply' }],
  safety_lighting: [{ kind: 'elektro.safety_lighting' }],
  electrical_installation: [{ kind: 'elektro.low_voltage_installation' }],
  lightning_protection: [{ kind: 'elektro.lightning_protection' }],
  hold_open_device: [{ kind: 'brandschutz.hold_open_device' }],
  door_locking: [{ kind: 'brandschutz.door_locking' }],
  sliding_door: [
    { kind: 'arbeitsmittel.powered_door', values: { design: 'sliding_door', escape_route: true } },
  ],
  smoke_curtain: [{ kind: 'brandschutz.safety_curtain' }],
  fire_door: [{ kind: 'brandschutz.fire_door' }],
  fire_damper: [{ kind: 'brandschutz.fire_damper' }],
  portable_extinguisher: [{ kind: 'brandschutz.fire_extinguisher' }],
}

/**
 * What an asset kind here does not tell apart and the qualification of the
 * duty kind says in words: a fire alarm system with manual call points alone,
 * and an alarm set off by hand, which a skilled person may inspect.
 */
const saidInWords: Partial<Record<StateLawInstallationKind, RegExp>> = {
  manual_fire_alarm: /nichtautomatischen Meldern.*Sachkundiger/,
  manual_alarm: /nichtautomatische Alarmierung.*Sachkundiger/,
}

/**
 * The dry risers of Bavaria have a duty kind of their own beside the one of
 * the wet ones, as the foundation has an entry for each: the asset kind does
 * not tell them apart, so both are proposed and the operator dismisses one.
 */
const dryRisers = 'landesrecht.by_dry_riser_check'

/** The duty kinds of the package proposed for an asset in a building of one kind, without the smoke alarms. */
function proposed(
  { kind, values = {} }: Installation,
  building: BuildingKind,
  state: StateLawInspection['state'],
  on: IsoDate,
) {
  return proposedKinds(
    catalogue,
    { assetKind: kind, values, buildingKinds: [building], federalState: state },
    on,
    new Set(),
  ).filter((entry) => entry.key.startsWith('landesrecht.'))
}

function buildingsOf(entry: StateLawInspection): readonly BuildingKind[] {
  return [
    ...new Set([
      ...entry.buildingKinds.flatMap((kind) => buildings[kind]),
      ...(entry.state === 'DE-BY' && entry.buildingKinds.includes('special')
        ? specialInBavaria
        : []),
    ]),
  ]
}

/**
 * What the foundation names in a state today, and what it named last where an
 * ordinance ran out and no other took its place, as the one of Hesse does at
 * the end of 2027: the catalogue goes on proposing that, only without an
 * interval, until the next version is in the package (README there).
 */
function namedLast(state: StateLawInspection['state']): readonly StateLawInspection[] {
  const begun = shippedStateLaw.inspections.filter(
    (entry) => entry.state === state && entry.validFrom <= today,
  )

  return begun.filter(
    (entry) => !begun.some((other) => other.key === entry.key && other.validFrom > entry.validFrom),
  )
}

/** The days an entry is asked for on: its first, and its last where it has one, otherwise today. */
function daysOf(entry: { readonly validFrom: IsoDate; readonly validUntil: IsoDate | null }) {
  return [entry.validFrom, entry.validUntil ?? today]
}

function levelOf(system: StateLawInspectedSystem): string {
  return system.inspector === 'skilled_person' || system.recurringBySkilledPerson
    ? 'skilled_person'
    : 'certified_expert'
}

/** Where the report of the first inspection stays with the papers of the building (§ 16 BauuntPrüfVO). */
const keepsFirstReports: ReadonlySet<string> = new Set(['DE-RP'])

describe('the inspections of the state law in the catalogue', () => {
  it('covers all sixteen states', () => {
    expect(states).toHaveLength(16)
  })

  it.each(
    shippedStateLaw.inspections.map(
      (entry) => [`${entry.state} ${entry.key} from ${entry.validFrom}`, entry] as const,
    ),
  )(
    'has every installation of %s inspected in its interval, by whom the law names, with the reports kept as long',
    (_, entry) => {
      for (const on of daysOf(entry)) {
        for (const system of entry.systems) {
          for (const installation of installations[system.kind]) {
            for (const building of buildingsOf(entry)) {
              const where = `${system.kind} as ${installation.kind} in ${building} on ${on}`
              const found = proposed(installation, building, entry.state, on).filter(
                // Only Bavaria has the dry risers as a duty of their own.
                ({ key }) =>
                  entry.state !== 'DE-BY' || (key === dryRisers) === (entry.key === 'dry_risers'),
              )

              expect(
                found.map(({ key }) => key),
                where,
              ).toHaveLength(1)

              const definition = found[0]?.definition

              if (!definition) {
                continue
              }

              const interval = catalogue.interval(definition, on, entry.state)
              const retention = catalogue.retention(definition, on, entry.state)

              expect(definition.interval.kind, where).toBe(
                system.intervalMonths === null ? 'none' : 'maximum',
              )
              expect(
                interval === null ? null : [interval.record.value, interval.record.unit],
                where,
              ).toEqual(
                system.intervalMonths === null ? null : [system.intervalMonths / 12, 'years'],
              )

              // Where the ordinance names no years, or the first report stays
              // for good and nothing tells it from the later ones, all are kept
              // until the building is gone, whatever becomes of the asset.
              if (entry.retentionYears === null || keepsFirstReports.has(entry.state)) {
                expect(retention?.kind, where).toBe('while_building_stands')
              } else {
                expect(
                  retention?.kind === 'years' ? retention.rule.record.value : null,
                  where,
                ).toBe(entry.retentionYears)
              }

              const inWords = saidInWords[system.kind]

              if (inWords) {
                expect(definition.qualification.note, where).toMatch(inWords)
              } else {
                expect(definition.qualification.level, where).toBe(levelOf(system))
              }
            }
          }
        }
      }
    },
  )

  it.each(states)('proposes nothing in %s the foundation does not name there', (state) => {
    const entries = namedLast(state)
    const kinds = Object.keys(installations) as StateLawInstallationKind[]

    for (const building of buildingKinds) {
      const named = new Set(
        entries
          .filter((entry) => buildingsOf(entry).includes(building))
          .flatMap((entry) => entry.systems)
          .flatMap((system) => installations[system.kind].map((each) => JSON.stringify(each))),
      )

      for (const installation of kinds.flatMap((kind) => installations[kind])) {
        // Where a state names the mechanical smoke extraction alone, a natural
        // one has the proposal as well, and the text leaves it to the ordinance.
        const asMechanical =
          installation.values?.['kind'] === 'natural'
            ? JSON.stringify(installations.smoke_extraction[0])
            : null

        if (
          named.has(JSON.stringify(installation)) ||
          (asMechanical !== null && named.has(asMechanical))
        ) {
          continue
        }

        expect(
          proposed(installation, building, state, today).map(({ key }) => key),
          `${installation.kind} in ${building}`,
        ).toEqual([])
      }
    }
  })

  it('gives a natural smoke extraction in Saxony-Anhalt to an expert once a detector sets it off, and to a skilled person otherwise', () => {
    const by = (release?: string) =>
      proposed(
        {
          kind: 'brandschutz.smoke_extraction',
          values: { kind: 'natural', ...(release === undefined ? {} : { release }) },
        },
        'office',
        'DE-ST',
        today,
      ).map(({ definition }) => definition.qualification.level)

    expect(by('automatic')).toEqual(['certified_expert'])
    expect(by('manual')).toEqual(['skilled_person'])
    expect(by('fusible_link')).toEqual(['skilled_person'])
    // Not known what sets it off: both are proposed, and whoever knows chooses.
    expect(by().sort()).toEqual(['certified_expert', 'skilled_person'])
  })

  // The foundation begins with the version of the text that was read, the
  // package with the ordinance itself.
  const ordinanceBegins: Partial<Record<StateLawInspection['state'], IsoDate>> = {
    'DE-NW': '2009-12-28' as IsoDate,
    'DE-RP': '2022-07-30' as IsoDate,
  }

  it('has no interval in a state before its ordinance or after its last day', () => {
    for (const state of states) {
      const entries = shippedStateLaw.inspections.filter(
        (entry) => entry.state === state && state !== 'DE-BW',
      )
      const [read] = entries.map((entry) => entry.validFrom).sort()
      const first = ordinanceBegins[state] ?? read

      if (first !== undefined) {
        const before = new Date(`${first}T00:00:00Z`)
        before.setUTCDate(before.getUTCDate() - 1)

        expect(
          catalogue.rule('landesrecht.installation_inspection_interval', first, state)?.record
            .value,
          state,
        ).toBe(3)
        expect(
          catalogue.rule(
            'landesrecht.installation_inspection_interval',
            before.toISOString().slice(0, 10) as IsoDate,
            state,
          ),
          state,
        ).toBeNull()
      }

      const last = entries
        .map((entry) => entry.validUntil ?? '9999-12-31')
        .sort()
        .at(-1)

      if (last === undefined || last === '9999-12-31') {
        continue
      }

      const after = `${String(Number(last.slice(0, 4)) + 1)}-01-01` as IsoDate

      expect(
        catalogue.rule('landesrecht.installation_inspection_interval', last as IsoDate, state)
          ?.record.value,
        state,
      ).toBe(3)
      expect(
        catalogue.rule('landesrecht.installation_inspection_interval', after, state),
        state,
      ).toBeNull()
    }
  })
})

/**
 * Where the package begins on another day than the foundation. A merged version
 * is not changed and none begins before the one before it, so the three states
 * whose text turned out to be some months older keep their day. In
 * Mecklenburg-Western Pomerania one version says both wordings.
 */
const smokeAlarmsBegin: Readonly<Record<string, IsoDate>> = {
  'DE-MV from 2026-06-12': '2015-10-31' as IsoDate,
  'DE-RP from 2025-11-01': '2025-11-19' as IsoDate,
  'DE-SL from 2025-04-26': '2025-08-27' as IsoDate,
  'DE-ST from 2026-01-24': '2026-08-01' as IsoDate,
}

describe('the smoke alarms of the state law in the catalogue', () => {
  const alarm: Installation = { kind: 'brandschutz.smoke_alarm' }

  /** Who sees to it that they work, as the text of the duty kind has to say it. */
  const readiness = {
    occupant: /der Eigentümer kann das nicht übernehmen/,
    occupant_unless_owner: /es sei denn, der Eigentümer übernimmt/,
    operator_unless_owner: /wer die Nutzungseinheit betreibt/,
    unregulated: /regelt das Gesetz nicht/,
  } as const

  const rooms = {
    dwelling_sleeping: /Wohnung die Schlafräume, die Kinderzimmer und die Flure/,
    dwelling_all_but_kitchen: /Wohnung alle Aufenthaltsräume außer der Küche und die Flure/,
    sleeping_anywhere: /in jedem Gebäude die Räume, in denen Menschen bestimmungsgemäß schlafen/,
  } as const

  it('covers all sixteen states', () => {
    expect(new Set(shippedStateLaw.smokeAlarms.map((entry) => entry.state)).size).toBe(16)
  })

  it.each(
    shippedStateLaw.smokeAlarms.map(
      (entry) => [`${entry.state} from ${entry.validFrom}`, entry] as const,
    ),
  )(
    'has the alarms kept working in %s, in the rooms and by whom the building code names',
    (name, entry) => {
      const begins = smokeAlarmsBegin[name] ?? entry.validFrom

      for (const day of daysOf(entry)) {
        const on = day < begins ? begins : day

        for (const building of buildingKinds) {
          const found = proposed(alarm, building, entry.state, on)

          // A flat can be in any building, a caretaker's in a school: where the
          // law asks for the alarms in a flat alone, its text says so.
          expect(
            found.map(({ key }) => key),
            building,
          ).toEqual([`landesrecht.${entry.state.slice(3).toLowerCase()}_smoke_alarm_check`])

          const definition = found[0]?.definition

          expect(found[0]?.validFrom).toBe(begins)
          expect(definition?.source.startsWith(entry.source)).toBe(true)
          // No building code names a time between two checks.
          expect(definition?.interval.kind).toBe('none')
          expect(definition?.description).toMatch(rooms[entry.rooms])
          expect(definition?.description).toMatch(readiness[entry.readiness])

          if (entry.readinessBeyondDwellings !== null) {
            expect(definition?.description).toMatch(readiness[entry.readinessBeyondDwellings])
          }

          if (entry.retrofitUntil !== null) {
            expect(definition?.description).toContain(
              new Intl.DateTimeFormat('de-DE', { dateStyle: 'long', timeZone: 'UTC' }).format(
                new Date(`${entry.retrofitUntil}T00:00:00Z`),
              ),
            )
          }
        }
      }
    },
  )
})

describe('the holidays of the foundation in the catalogue', () => {
  // A day kept in single municipalities alone, and that every Sunday is one
  // in Hesse, are left out: a plan has no municipality, and names its own days
  // of the week (README of the package).
  const statewide = shippedStateLaw.holidays.filter(
    (rule) => rule.key.startsWith('holiday.') && rule.unit !== 'flag',
  )

  it.each(states)('holds those of %s, each on its day and in its time', (state) => {
    const facts = (rule: {
      readonly key: string
      readonly validFrom: IsoDate
      readonly validUntil: IsoDate | null
      readonly unit: string
      readonly value: number
    }) =>
      [
        rule.key.slice(rule.key.indexOf('.') + 1),
        rule.validFrom,
        rule.validUntil,
        rule.unit,
        rule.value,
      ].join(' ')
    const held = catalogue.ruleSet
      .all()
      .filter((rule) => rule.key.startsWith('feiertage.') && rule.scope === state)

    expect(held.map(facts).sort()).toEqual(
      statewide
        .filter((rule) => rule.scope === state)
        .map(facts)
        .sort(),
    )
    // Its note is the name a plan shows, without what the foundation adds to it.
    expect(held.filter((rule) => !rule.note || /[:]|\.$/.test(rule.note))).toEqual([])
  })
})

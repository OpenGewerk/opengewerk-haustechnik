import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  addDays,
  catalogueOf,
  type IsoDate,
  missingRight,
  rightsOfRoles,
  type RoleKey,
  type TenantId,
  type Timeline,
  timelineEventWords,
  timelinePage,
} from '@opengewerk/haustechnik-domain'
import { Database, newId } from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'
import type { Pool } from 'pg'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  applicationDatabaseUrl,
  connect,
  resetToMigrated,
  testIdentityHeader,
} from '../database/test-database.js'
import {
  writtenColumnNames,
  writtenPlaceholders,
  writtenValues,
} from '../database/test-evidence.js'
import { dayInGermany } from '../today.js'
import { ApiModule } from './api.module.js'
import type { Asking } from './places.js'
import { as, testIdentities } from './test-identity.js'
import { timelineOf } from './timeline.js'

/**
 * The timeline of a place (#123, section 4.1 of the concept): what happened
 * at a property, a building, a room or an asset and below it, the newest
 * first, a page at a time, narrowed to a category; an evidence declared
 * invalid stands with that remark; nothing of an area the person does not
 * see; and no person is named.
 *
 * What happened is put in past the application with the days and moments a
 * test chooses: signatures, decisions, activities, defects and evidence.
 */

const tenant = newId<'tenant'>() as TenantId
let north = ''
let south = ''

const people: Readonly<Record<string, { readonly role: RoleKey; readonly name: string }>> = {
  'u-lead': { role: 'management', name: 'Sabine Krämer' },
  'u-tech': { role: 'technician', name: 'Tobias Wendt' },
}

let admin: Pool
let database: Database
let app: INestApplication

const catalogue = catalogueOf(probeCatalogueBundle)
const today = dayInGermany()
const daysAgo = (days: number): IsoDate => addDays(today, -days)
/** A moment on a day, at an hour in UTC. */
const at = (day: IsoDate, hour: number) => `${day}T${String(hour).padStart(2, '0')}:00:00Z`

const places = {
  property: '',
  house: '',
  annex: '',
  room: '',
  lift: '',
  boiler: '',
  southProperty: '',
}

function http() {
  return request(app.getHttpServer())
}

function by(userId: keyof typeof people & string): string {
  return as(tenant, userId, people[userId]?.role as RoleKey)
}

function holding(...rights: string[]): string {
  return JSON.stringify({ userId: 'u-tech', tenantId: tenant, roles: ['technician'], rights })
}

async function added(sql: string, values: readonly unknown[]): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(`${sql} returning id`, [...values])

  return rows[0]?.id ?? ''
}

/** The tenant, property and area columns of a record, for an insert past the application. */
async function keysOf(table: string, id: string): Promise<[string, string, string]> {
  const { rows } = await admin.query<{ tenant_id: string; property_id: string; area_id: string }>(
    `select tenant_id, ${table === 'properties' ? 'id as property_id' : 'property_id'}, area_id
       from ${table} where id = $1`,
    [id],
  )
  const row = rows[0]

  return [row?.tenant_id ?? '', row?.property_id ?? '', row?.area_id ?? '']
}

/** An activity at a place, in a state, made at a moment. */
async function activityAt(
  place: {
    readonly column: 'building_id' | 'room_id' | 'asset_id'
    readonly table: string
    readonly id: string
  },
  kind: string,
  title: string,
  status: string,
  made: string,
): Promise<string> {
  const keys = await keysOf(place.table, place.id)

  return added(
    `insert into activities (tenant_id, property_id, area_id, ${place.column}, kind, title, status,
                             due_on, performed_on, closing_reason, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, $11)`,
    [
      ...keys,
      place.id,
      kind,
      title,
      status,
      made.slice(0, 10),
      status === 'done' || status === 'signed' ? made.slice(0, 10) : null,
      status === 'not_performed' ? 'Kein Zugang.' : null,
      made,
    ],
  )
}

async function signatureOf(activity: string, role: string, moment: string): Promise<void> {
  await added(
    `insert into activity_signatures (tenant_id, property_id, area_id, activity_id, signed_by, role,
                                      signed_at, path, page_fingerprint)
     select tenant_id, property_id, area_id, id, 'u-tech', $2::signature_role, $3, 'M1,1L2,2', $4
       from activities where id = $1`,
    [activity, role, moment, 'a'.repeat(64)],
  )
}

/** A duty of a year at an asset or a building, of the operator's own. */
async function dutyAt(
  column: 'asset_id' | 'building_id',
  table: string,
  id: string,
  label: string,
) {
  return added(
    `insert into duties (tenant_id, property_id, area_id, ${column}, label, basis, source_note,
                         counting, interval_months, confirmed_by)
     select tenant_id, property_id, area_id, id, $2, 'manufacturer', 'Betriebsanleitung',
            'from_performance', 12, 'u-lead'
       from ${table} where id = $1`,
    [id, label],
  )
}

async function evidenceOf(
  duty: string,
  performedOn: IsoDate,
  origin: string,
  activity: string | null = null,
): Promise<string> {
  const written = [...writtenValues('u-lead', performedOn, 'without_defects')]

  // The third of the written columns is the origin.
  written[2] = origin

  return added(
    `insert into evidence (tenant_id, property_id, area_id, duty_id, performed_on, result,
                           activity_id, ${writtenColumnNames})
     select tenant_id, property_id, area_id, id, $2::date, 'without_defects', $3,
            ${writtenPlaceholders(4)}
       from duties where id = $1`,
    [duty, performedOn, activity, ...written],
  )
}

async function defectAt(
  column: 'asset_id' | 'room_id' | 'property_id',
  table: string,
  id: string,
  description: string,
  foundOn: IsoDate,
  checkedOn: IsoDate | null = null,
): Promise<void> {
  const keys = await keysOf(table, id)
  const at = column === 'property_id' ? [] : [id]
  const placed = column === 'property_id' ? '' : `, ${column}`
  const values = [
    ...keys,
    ...at,
    description,
    foundOn,
    checkedOn === null ? 'found' : 'verified',
    checkedOn,
  ]
  const marks = values.map((_, index) => `$${String(index + 1)}`)

  await added(
    `insert into defects (tenant_id, property_id, area_id${placed}, description, found_on, status,
                          checked_on)
     values (${marks.join(', ')})`,
    values,
  )
}

async function timeline(
  header: string,
  query: Readonly<Record<string, string>>,
): Promise<Timeline> {
  return (
    await http().get('/overview/timeline').query(query).set(testIdentityHeader, header).expect(200)
  ).body
}

/** The entries in words, each with its day and how what it is about stands. */
function said(read: Timeline): string[] {
  return read.events.map((event) => {
    const activity = event.subject.type === 'activity' ? event.subject.activityKind : null
    const mark =
      event.mark.kind === 'activity'
        ? event.mark.outcome
        : event.mark.kind === 'defect'
          ? event.mark.status
          : `${event.mark.result}${event.mark.voided ? ', voided' : ''}`

    return `${event.day} ${timelineEventWords(event.kind, activity)}: ${event.title} (${mark})`
  })
}

beforeAll(async () => {
  admin = await connect()
  await resetToMigrated()

  await admin.query('insert into tenants (id, name) values ($1, $2)', [tenant, 'Stadt Probe'])

  const { rows } = await admin.query<{ id: string; name: string }>(
    `insert into areas (tenant_id, name) values ($1, 'Nord'), ($1, 'Süd') returning id, name`,
    [tenant],
  )

  north = rows.find((row) => row.name === 'Nord')?.id ?? ''
  south = rows.find((row) => row.name === 'Süd')?.id ?? ''

  for (const [userId, person] of Object.entries(people)) {
    await admin.query('insert into auth_users (id, name, email) values ($1, $2, $3)', [
      userId,
      person.name,
      `${userId}@beispiel.example`,
    ])
    await admin.query('insert into memberships (tenant_id, user_id, roles) values ($1, $2, $3)', [
      tenant,
      userId,
      [person.role],
    ])
  }

  await admin.query('insert into member_areas (tenant_id, user_id, area_id) values ($1, $2, $3)', [
    tenant,
    'u-tech',
    north,
  ])

  database = Database.connect(applicationDatabaseUrl())

  const built = await Test.createTestingModule({
    imports: [ApiModule.create(database, testIdentities, { catalogue })],
  }).compile()

  app = built.createNestApplication()
  await app.init()

  const header = by('u-lead')
  const made = async (path: string, body: object): Promise<string> =>
    (await http().post(path).set(testIdentityHeader, header).send(body).expect(201)).body.id
  const property = (name: string, areaId: string) =>
    made('/properties', {
      name,
      street: 'Neckarstraße 4',
      postalCode: '68535',
      city: 'Edingen-Neckarhausen',
      federalState: 'DE-BW',
      areaId,
    })

  places.property = await property('Schulzentrum Nord', north)
  places.southProperty = await property('Werkhof Süd', south)
  places.house = await made(`/properties/${places.property}/buildings`, {
    name: 'Schulhaus',
    kinds: ['school'],
  })
  places.annex = await made(`/properties/${places.property}/buildings`, {
    name: 'Mensa',
    kinds: ['school'],
  })

  const floor = await made(`/buildings/${places.house}/floors`, { name: 'Erdgeschoss', level: 0 })

  places.room = await made(`/floors/${floor}/rooms`, { number: 'E.14', name: 'Heizraum' })
  places.lift = await made(`/buildings/${places.house}/assets`, {
    kind: 'probe.elevator',
    name: 'Aufzug',
  })
  places.boiler = await made(`/buildings/${places.house}/assets`, {
    kind: 'probe.elevator',
    name: 'Heizkessel',
    roomId: places.room,
  })

  const house = { column: 'building_id', table: 'buildings', id: places.house } as const
  const annex = { column: 'building_id', table: 'buildings', id: places.annex } as const
  const room = { column: 'room_id', table: 'rooms', id: places.room } as const
  const lift = { column: 'asset_id', table: 'assets', id: places.lift } as const

  // A round of the school house, handed in and countersigned.
  const round = await activityAt(
    house,
    'round',
    'Wöchentlicher Rundgang',
    'done',
    at(daysAgo(3), 7),
  )

  await signatureOf(round, 'signer', at(daysAgo(3), 9))
  await signatureOf(round, 'countersigner', at(daysAgo(2), 10))

  // An inspection of the elevator, signed with defects; its protocol is an
  // evidence of the application, which stands no second time.
  const liftDuty = await dutyAt('asset_id', 'assets', places.lift, 'Hauptprüfung Aufzug')
  const inspection = await activityAt(
    lift,
    'inspection',
    'Hauptprüfung Aufzug',
    'done',
    at(daysAgo(5), 6),
  )

  await signatureOf(inspection, 'signer', at(daysAgo(5), 8))
  await admin.query(
    `insert into activity_duties (tenant_id, property_id, area_id, activity_id, duty_id, result)
     select tenant_id, property_id, area_id, $1, id, 'with_defects' from duties where id = $2`,
    [inspection, liftDuty],
  )
  await evidenceOf(liftDuty, daysAgo(5), 'protocol', inspection)
  // A report of a contractor ten days ago.
  await evidenceOf(liftDuty, daysAgo(10), 'report')

  // An inspection in the boiler room, begun; one at the canteen not performed.
  await activityAt(room, 'inspection', 'Sichtprüfung Heizraum', 'started', at(daysAgo(20), 6))
  await activityAt(annex, 'maintenance', 'Wartung Lüftung', 'not_performed', at(daysAgo(20), 6))

  // One the Leitung performs itself: the Haustechnik is not shown it.
  const ofTheLead = await activityAt(
    annex,
    'inspection',
    'Prüfung der Leitung',
    'started',
    at(daysAgo(20), 6),
  )

  await admin.query(
    `update activities set responsible_user_id = 'u-lead', performer = 'own_staff',
                           performer_user_id = 'u-lead' where id = $1`,
    [ofTheLead],
  )

  // A work order at the elevator, made yesterday morning and accepted at noon.
  const order = await activityAt(lift, 'work_order', 'Notruf tauschen', 'done', at(daysAgo(1), 8))
  const [tenantId, propertyId, areaId] = await keysOf('activities', order)
  const workOrder = await added(
    `insert into work_orders (tenant_id, property_id, area_id, activity_id, number, kind)
     values ($1, $2, $3, $4, 'AU-2026-0001', 'defect_remedy')`,
    [tenantId, propertyId, areaId, order],
  )

  await added(
    `insert into work_order_decisions (tenant_id, property_id, area_id, work_order_id, decision,
                                       decided_by, decided_at)
     values ($1, $2, $3, $4, 'accepted', 'u-lead', $5)`,
    [tenantId, propertyId, areaId, workOrder, at(daysAgo(1), 12)],
  )

  // Defects: one at the elevator, one in the boiler room checked again.
  await defectAt('asset_id', 'assets', places.lift, 'Notruf ohne Verbindung', daysAgo(4))
  await defectAt('room_id', 'rooms', places.room, 'Brandlast im Heizraum', daysAgo(6), daysAgo(2))
  // And one at the boiler, which stands in the boiler room.
  await defectAt('asset_id', 'assets', places.boiler, 'Kessel tropft', daysAgo(7))

  // An evidence taken over at the canteen, declared invalid.
  const canteenDuty = await dutyAt('building_id', 'buildings', places.annex, 'Prüfung Küchenabluft')
  const taken = await evidenceOf(canteenDuty, daysAgo(30), 'legacy')

  await admin.query(
    `insert into evidence_voidings (tenant_id, property_id, area_id, evidence_id, reason, voided_by)
     select tenant_id, property_id, area_id, id, 'Falsche Anlage.', 'u-lead' from evidence where id = $1`,
    [taken],
  )

  // In the south, a defect at the property itself.
  await defectAt('property_id', 'properties', places.southProperty, 'Tor klemmt', daysAgo(1))
}, 120_000)

afterAll(async () => {
  await app.close()
  await database.close()
  await admin.end()
})

describe('the timeline of a place', () => {
  it('lists what happened at a building and below it, the newest first, with how it stands now', async () => {
    expect(said(await timeline(by('u-lead'), { building: places.house }))).toEqual([
      `${today} Prüfung begonnen: Sichtprüfung Heizraum (started)`,
      `${daysAgo(1)} Auftrag abgenommen: Notruf tauschen (done)`,
      `${daysAgo(1)} Auftrag angelegt: Notruf tauschen (done)`,
      `${daysAgo(2)} Mangel nachgeprüft: Brandlast im Heizraum (verified)`,
      `${daysAgo(2)} Rundgang gegengezeichnet: Wöchentlicher Rundgang (without_defects)`,
      `${daysAgo(3)} Rundgang abgegeben: Wöchentlicher Rundgang (without_defects)`,
      `${daysAgo(4)} Mangel festgestellt: Notruf ohne Verbindung (found)`,
      `${daysAgo(5)} Prüfung unterschrieben: Hauptprüfung Aufzug (with_defects)`,
      `${daysAgo(6)} Mangel festgestellt: Brandlast im Heizraum (verified)`,
      `${daysAgo(7)} Mangel festgestellt: Kessel tropft (found)`,
      `${daysAgo(10)} Nachweis eingetragen: Hauptprüfung der Aufzugsanlage (without_defects)`,
    ])
  })

  it('holds what happened at a room and to the assets in it, and at an asset only what happened to it', async () => {
    expect(said(await timeline(by('u-lead'), { room: places.room }))).toEqual([
      `${today} Prüfung begonnen: Sichtprüfung Heizraum (started)`,
      `${daysAgo(2)} Mangel nachgeprüft: Brandlast im Heizraum (verified)`,
      `${daysAgo(6)} Mangel festgestellt: Brandlast im Heizraum (verified)`,
      `${daysAgo(7)} Mangel festgestellt: Kessel tropft (found)`,
    ])
    expect(said(await timeline(by('u-lead'), { asset: places.lift }))).toEqual([
      `${daysAgo(1)} Auftrag abgenommen: Notruf tauschen (done)`,
      `${daysAgo(1)} Auftrag angelegt: Notruf tauschen (done)`,
      `${daysAgo(4)} Mangel festgestellt: Notruf ohne Verbindung (found)`,
      `${daysAgo(5)} Prüfung unterschrieben: Hauptprüfung Aufzug (with_defects)`,
      `${daysAgo(10)} Nachweis eingetragen: Hauptprüfung der Aufzugsanlage (without_defects)`,
    ])
  })

  it('holds an evidence declared invalid with that remark', async () => {
    // All today: declared invalid after the inspection of the Leitung was begun,
    // and that after the maintenance was closed.
    expect(said(await timeline(by('u-lead'), { building: places.annex }))).toEqual([
      `${today} Nachweis für ungültig erklärt: Hauptprüfung der Aufzugsanlage (without_defects, voided)`,
      `${today} Prüfung begonnen: Prüfung der Leitung (started)`,
      `${today} Wartung nicht durchgeführt: Wartung Lüftung (not_performed)`,
      `${daysAgo(30)} Nachweis eingetragen: Hauptprüfung der Aufzugsanlage (without_defects, voided)`,
    ])
  })

  it('holds everything of a property, and is narrowed to a category', async () => {
    const all = await timeline(by('u-lead'), { property: places.property })

    expect(all.events).toHaveLength(15)

    const of = async (category: string) =>
      (await timeline(by('u-lead'), { property: places.property, category })).events.map(
        (event) => event.kind,
      )

    expect(await of('rounds')).toEqual(['countersigned', 'signed'])
    expect(await of('work_orders')).toEqual(['order_accepted', 'order_made'])
    // All today: the inspection of the Leitung was begun after the maintenance at the
    // canteen was closed, and that after the inspection in the boiler room was begun.
    expect(await of('inspections')).toEqual(['started', 'not_performed', 'started', 'signed'])
    expect(await of('defects')).toEqual([
      'defect_checked',
      'defect_found',
      'defect_found',
      'defect_found',
    ])
    expect(await of('evidence')).toEqual([
      'evidence_voided',
      'evidence_entered',
      'evidence_entered',
    ])
  })

  it('hands out a page at a time and says whether older entries follow', async () => {
    const whole = (await timeline(by('u-lead'), { building: places.house })).events.map(
      (event) => event.id,
    )
    const first = await timeline(by('u-lead'), { building: places.house, limit: '4' })
    const last = await timeline(by('u-lead'), {
      building: places.house,
      offset: '8',
      limit: '4',
    })

    expect(first.events.map((event) => event.id)).toEqual(whole.slice(0, 4))
    expect(first.more).toBe(true)
    expect(last.events.map((event) => event.id)).toEqual(whole.slice(8, 12))
    expect(last.more).toBe(false)
  })

  it('holds nothing of an area the person does not see', async () => {
    expect(said(await timeline(by('u-lead'), { property: places.southProperty }))).toEqual([
      `${daysAgo(1)} Mangel festgestellt: Tor klemmt (found)`,
    ])
    expect((await timeline(by('u-tech'), { property: places.southProperty })).events).toEqual([])
  })

  it('holds of the activities what the person is shown: whoever only performs, nothing given to somebody else', async () => {
    const titles = async (userId: 'u-lead' | 'u-tech') =>
      (await timeline(by(userId), { building: places.annex })).events.map((event) => event.title)

    expect(await titles('u-lead')).toContain('Prüfung der Leitung')
    expect(await titles('u-tech')).not.toContain('Prüfung der Leitung')
    expect(await titles('u-tech')).toContain('Wartung Lüftung')
  })

  it('names nobody', async () => {
    const body = JSON.stringify(await timeline(by('u-lead'), { property: places.property }))

    for (const [userId, person] of Object.entries(people)) {
      expect(body).not.toContain(userId)
      expect(body).not.toContain(person.name)
    }
  })

  it('holds of each kind of entry only what the person may read, and is for whoever reads places', async () => {
    expect(
      (await timeline(holding('location.read'), { property: places.property })).events,
    ).toEqual([])
    expect(
      (
        await timeline(holding('location.read', 'defect.read'), { property: places.property })
      ).events.map((event) => event.kind),
    ).toEqual(['defect_checked', 'defect_found', 'defect_found', 'defect_found'])

    const refused = await http()
      .get('/overview/timeline')
      .query({ property: places.property })
      .set(testIdentityHeader, holding('defect.read'))
      .expect(403)

    expect(refused.body.message).toBe(missingRight('location.read'))
  })

  it('asks for exactly one place by its id, and a category there is', async () => {
    const refused = async (query: Readonly<Record<string, string>>) =>
      (
        await http()
          .get('/overview/timeline')
          .query(query)
          .set(testIdentityHeader, by('u-lead'))
          .expect(400)
      ).body.message as string

    expect(await refused({})).toMatch(/Eine Zeitachse ist die einer Liegenschaft/)
    expect(await refused({ property: places.property, building: places.house })).toMatch(
      /Eine Zeitachse ist die einer Liegenschaft/,
    )
    expect(await refused({ building: 'kein-gebaeude' })).toBe(
      'Ein Ort wird mit seiner Kennung genannt.',
    )
    expect(await refused({ building: places.house, category: 'tasks' })).toMatch(
      /Die Art ist eine von/,
    )
  })

  it('keeps the day an inspection was begun on when it is planned anew (#731)', async () => {
    const [tenantId, propertyId, areaId] = await keysOf('buildings', places.annex)
    const begun = async (title: string, performedOn: IsoDate) =>
      added(
        `insert into activities (tenant_id, property_id, area_id, kind, title, status, performer,
                                 due_on, performed_on)
         values ($1, $2, $3, 'inspection', $4, 'started', 'own_staff', $5::date, $6::date)`,
        [tenantId, propertyId, areaId, title, today, performedOn],
      )
    const planned = await begun('Prüfung Blitzschutz', daysAgo(8))

    await begun('Prüfung Rauchabzug', daysAgo(3))
    await http()
      .put(`/activities/${planned}/plan`)
      .set(testIdentityHeader, by('u-lead'))
      .send({ dueOn: daysAgo(-7) })
      .expect(200)

    const inspections = said(
      await timeline(by('u-lead'), { property: places.property, category: 'inspections' }),
    )

    // Each on its day and in the order of the days, not of the last change.
    expect(inspections.filter((line) => /Blitzschutz|Rauchabzug/.test(line))).toEqual([
      `${daysAgo(3)} Prüfung begonnen: Prüfung Rauchabzug (started)`,
      `${daysAgo(8)} Prüfung begonnen: Prüfung Blitzschutz (started)`,
    ])

    // A collective activity holds no day itself: begun with the first of its parts.
    const collective = await added(
      `insert into activities (tenant_id, property_id, area_id, building_id, kind, title, status,
                               performer, due_on, collective_kind)
       values ($1, $2, $3, $4, 'inspection', 'Prüfung der Feuerlöscher', 'started', 'own_staff',
               $5::date, 'inspection')`,
      [tenantId, propertyId, areaId, places.annex, today],
    )

    for (const [title, performedOn] of [
      ['Feuerlöscher 1', daysAgo(9)],
      ['Feuerlöscher 2', daysAgo(4)],
      ['Feuerlöscher 3', null],
    ] as const) {
      await added(
        `insert into activities (tenant_id, property_id, area_id, kind, title, status, performer,
                                 due_on, performed_on, collective_id)
         values ($1, $2, $3, 'inspection', $4, $5, 'own_staff', $6::date, $7::date, $8)`,
        [
          tenantId,
          propertyId,
          areaId,
          title,
          performedOn === null ? 'open' : 'started',
          today,
          performedOn,
          collective,
        ],
      )
    }

    await http()
      .put(`/activities/${collective}/plan`)
      .set(testIdentityHeader, by('u-lead'))
      .send({ dueOn: daysAgo(-7) })
      .expect(200)
    expect(
      said(
        await timeline(by('u-lead'), { property: places.property, category: 'inspections' }),
      ).filter((line) => line.includes('Prüfung der Feuerlöscher')),
    ).toEqual([`${daysAgo(9)} Prüfung begonnen: Prüfung der Feuerlöscher (started)`])

    // A page that ends before them holds what came later, though both were
    // changed after it.
    const later = inspections.findIndex((line) => line.includes('Rauchabzug'))
    const page = await timeline(by('u-lead'), {
      property: places.property,
      category: 'inspections',
      limit: String(later),
    })

    expect(later).toBe(3)
    expect(said(page)).toEqual(inspections.slice(0, later))
  })

  /** An activity begun on a day, changed only now, as one turned back or opened again. */
  async function begunOn(
    title: string,
    performedOn: IsoDate,
    of: { readonly kind?: string; readonly collective?: string; readonly building?: string } = {},
  ): Promise<string> {
    const [tenantId, propertyId, areaId] = await keysOf('buildings', places.annex)

    return added(
      `insert into activities (tenant_id, property_id, area_id, kind, title, status, performer,
                               due_on, performed_on, collective_id, building_id, created_at)
       values ($1, $2, $3, $4, $5, 'started', 'own_staff', $6::date, $6::date, $7, $8, $9)`,
      [
        tenantId,
        propertyId,
        areaId,
        of.kind ?? 'inspection',
        title,
        performedOn,
        of.collective ?? null,
        of.building ?? null,
        at(daysAgo(40), 6),
      ],
    )
  }

  /** A defect found in an activity on a day, entered at a moment. */
  async function defectIn(activity: string, description: string, moment: string): Promise<void> {
    await added(
      `insert into defects (tenant_id, property_id, area_id, description, found_on, status,
                            found_in_activity_id, created_at)
       select tenant_id, property_id, area_id, $2, $3::date, 'found', id, $4
         from activities where id = $1`,
      [activity, description, moment.slice(0, 10), moment],
    )
  }

  const linesWith = async (words: RegExp) =>
    said(await timeline(by('u-lead'), { property: places.property, limit: '100' })).filter((line) =>
      words.test(line),
    )

  it('has the beginning before what followed it on its day, whatever changed the activity since (#734)', async () => {
    const day = daysAgo(11)
    const turnedBack = await begunOn('Prüfung Abzugshaube', day)

    await signatureOf(turnedBack, 'signer', at(day, 12))

    const morning = await begunOn('Prüfung Wallbox', day)

    await signatureOf(morning, 'signer', at(day, 7))

    // Signed on another day as well, before and after: neither says when on
    // its day it was begun.
    await signatureOf(turnedBack, 'signer', at(daysAgo(14), 9))
    await signatureOf(turnedBack, 'signer', at(daysAgo(10), 9))

    expect(await linesWith(/Abzugshaube|Wallbox/)).toEqual([
      `${daysAgo(10)} Prüfung unterschrieben: Prüfung Abzugshaube (started)`,
      `${day} Prüfung unterschrieben: Prüfung Abzugshaube (started)`,
      // Shortly before its signature, not at the foot of the day.
      `${day} Prüfung begonnen: Prüfung Abzugshaube (started)`,
      `${day} Prüfung unterschrieben: Prüfung Wallbox (started)`,
      `${day} Prüfung begonnen: Prüfung Wallbox (started)`,
      `${daysAgo(14)} Prüfung unterschrieben: Prüfung Abzugshaube (started)`,
    ])
  })

  it('has the beginning before the service report and the defects of its day, also of the parts of a collective activity (#734)', async () => {
    const day = daysAgo(12)
    const order = await begunOn('Pumpe tauschen', day, { kind: 'work_order' })

    await added(
      `insert into service_reports (tenant_id, property_id, area_id, activity_id, client_name, path,
                                    signed_by, signed_at, page_fingerprint)
       select tenant_id, property_id, area_id, id, 'Petra Lang', 'M10,10L200,300', 'u-tech', $2, $3
         from activities where id = $1`,
      [order, at(day, 14), 'd'.repeat(64)],
    )

    const [tenantId, propertyId, areaId] = await keysOf('buildings', places.annex)
    const collective = await added(
      `insert into activities (tenant_id, property_id, area_id, building_id, kind, title, status,
                               performer, due_on, collective_kind)
       values ($1, $2, $3, $4, 'inspection', 'Alle Pumpen', 'started', 'own_staff', $5::date,
               'inspection')`,
      [tenantId, propertyId, areaId, places.annex, day],
    )
    const part = await begunOn('Pumpe im Keller', day, { collective })

    await defectIn(part, 'Pumpe leckt', at(day, 10))

    expect(await linesWith(/Pumpe tauschen/)).toEqual([
      `${day} Leistungsnachweis unterschrieben: Pumpe tauschen (started)`,
      `${day} Auftrag begonnen: Pumpe tauschen (started)`,
      `${daysAgo(40)} Auftrag angelegt: Pumpe tauschen (started)`,
    ])
    expect(await linesWith(/leckt|Keller/)).toEqual([
      `${day} Mangel festgestellt: Pumpe leckt (found)`,
      `${day} Prüfung begonnen: Pumpe im Keller (started)`,
    ])
    expect(await linesWith(/leckt|Alle Pumpen/)).toEqual([
      `${day} Mangel festgestellt: Pumpe leckt (found)`,
      `${day} Prüfung begonnen: Alle Pumpen (started)`,
    ])
  })

  it('says nothing of a defect to who may read none, not even by the moment it was begun (#734)', async () => {
    const [tenantId, propertyId, areaId] = await keysOf('buildings', places.annex)
    const building = await added(
      `insert into buildings (tenant_id, property_id, area_id, name, kinds)
       values ($1, $2, $3, 'Haus Leserecht', '{school}')`,
      [tenantId, propertyId, areaId],
    )
    const activity = await begunOn('Prüfung Leserecht', daysAgo(12), { building })

    await defectIn(activity, 'Mangel Leserecht', at(daysAgo(12), 8))

    const { rows } = await admin.query<{ updated_at: Date }>(
      'select updated_at from activities where id = $1',
      [activity],
    )
    const momentFor = async (header: string) =>
      (await timeline(header, { building })).events.find((event) => event.kind === 'started')?.at

    expect(await momentFor(holding('location.read', 'activity.read', 'defect.read'))).toBe(
      new Date(Date.parse(at(daysAgo(12), 8)) - 1).toISOString(),
    )
    expect(await momentFor(holding('location.read', 'activity.read'))).toBe(
      rows[0]?.updated_at.toISOString(),
    )
  })

  it('has a signature and its countersignature of one moment in one order, page by page (#734)', async () => {
    const [tenantId, propertyId, areaId] = await keysOf('buildings', places.annex)
    const building = await added(
      `insert into buildings (tenant_id, property_id, area_id, name, kinds)
       values ($1, $2, $3, 'Haus Gegenzeichnung', '{school}')`,
      [tenantId, propertyId, areaId],
    )
    const moment = at(daysAgo(12), 9)
    const ids = Array.from({ length: 6 }, () => String(newId())).sort()
    // Neither the ids alone nor the microseconds, which no entry names, are
    // the order of the page. Three of each, since a page of one reads two.
    const order = [
      ...ids.slice(3).map((id) => ({ id, role: 'countersigner', kind: 'countersigned' })),
      ...ids.slice(0, 3).map((id) => ({ id, role: 'signer', kind: 'signed' })),
    ]

    // Written from the last to the first, so that what the database comes to
    // first is what stands last.
    for (const [index, { id, role }] of [...order.entries()].reverse()) {
      const activity = await begunOn('Prüfung', daysAgo(12), { building })

      await admin.query(
        `insert into activity_signatures (id, tenant_id, property_id, area_id, activity_id,
                                          signed_by, role, signed_at, path, page_fingerprint)
         select $2, tenant_id, property_id, area_id, id, 'u-tech', $3::signature_role,
                $4::timestamptz + $5 * interval '1 microsecond', 'M1,1L2,2', $6
           from activities where id = $1`,
        [activity, id, role, moment, (index + 1) * 100, 'a'.repeat(64)],
      )
    }

    const pages: string[] = []

    for (const offset of order.keys()) {
      const { events } = await timeline(by('u-lead'), {
        building,
        category: 'inspections',
        limit: '1',
        offset: String(offset),
      })

      pages.push(...events.map((event) => event.id))
    }

    expect(pages).toEqual(order.map(({ id, kind }) => `${kind}:${id}`))
  })

  it('reads what was begun on a day in the order it stands in, page by page (#734)', async () => {
    const [tenantId, propertyId, areaId] = await keysOf('buildings', places.annex)
    const building = await added(
      `insert into buildings (tenant_id, property_id, area_id, name, kinds)
       values ($1, $2, $3, 'Haus Seiten', '{school}')`,
      [tenantId, propertyId, areaId],
    )

    // The one signed first is the one changed last.
    for (const hour of [13, 11, 9, 7]) {
      const activity = await begunOn(`Prüfung um ${String(hour)}`, daysAgo(13), { building })

      await signatureOf(activity, 'signer', at(daysAgo(13), hour))
    }

    expect(said(await timeline(by('u-lead'), { building, limit: '1', offset: '1' }))).toEqual([
      `${daysAgo(13)} Prüfung begonnen: Prüfung um 13 (started)`,
    ])
  })

  it.each(['inspections', 'defects'] as const)(
    'shows %s of one moment once each, page by page (#734)',
    async (category) => {
      const [tenantId, propertyId, areaId] = await keysOf('buildings', places.annex)
      const building = await added(
        `insert into buildings (tenant_id, property_id, area_id, name, kinds)
         values ($1, $2, $3, 'Haus Gleichzeitig', '{school}')`,
        [tenantId, propertyId, areaId],
      )
      const ids = Array.from({ length: 6 }, () => newId()).sort()

      // Written from the last to the first, and read below without an index:
      // what the database comes to first is what stands last.
      for (const id of [...ids].reverse()) {
        await admin.query(
          `insert into activities (id, tenant_id, property_id, area_id, building_id, kind, title,
                                   status, performer, due_on, performed_on)
           values ($1, $2, $3, $4, $5, 'inspection', 'Prüfung', 'started', 'own_staff', $6::date,
                   $6::date)`,
          [id, tenantId, propertyId, areaId, building, daysAgo(12)],
        )
        await admin.query(
          `insert into defects (id, tenant_id, property_id, area_id, building_id, description,
                                found_on, found_in_activity_id, created_at)
           values ($1, $2, $3, $4, $5, 'Mangel', $6::date, $1, $7)`,
          [id, tenantId, propertyId, areaId, building, daysAgo(12), at(daysAgo(12), 8)],
        )
      }

      const identity: Asking = {
        tenantId: tenant,
        userId: 'u-lead',
        roles: ['management'],
        rights: [...rightsOfRoles(['management'])],
        reason: 'activity.read',
      }
      const pages = await database.forTenant(identity, async (tx) => {
        await tx.execute(sql`select set_config('enable_indexscan', 'off', true),
                                    set_config('enable_indexonlyscan', 'off', true),
                                    set_config('enable_bitmapscan', 'off', true)`)

        const read: string[] = []

        for (const offset of ids.keys()) {
          const { events } = await timelineOf(tx, identity, {
            place: { buildingId: building },
            category,
            offset,
            limit: 1,
          })

          read.push(...events.map((event) => event.subject.id))
        }

        return read
      })

      expect(pages).toEqual(ids)
    },
  )

  it('holds one begun no later than its last change, whatever day a device names (#734)', async () => {
    await begunOn('Prüfung Notlicht', daysAgo(-2))

    expect(await linesWith(/Notlicht/)).toEqual([
      `${today} Prüfung begonnen: Prüfung Notlicht (started)`,
    ])
  })

  // Every source is read up to the end of the page asked for, so a page far
  // back would have the server read and sort a place's entire history (CWE-400,
  // Strix on #223).
  it('reaches back no further than its pages go', async () => {
    const page = (offset: number) =>
      http()
        .get('/overview/timeline')
        .query({ building: places.house, offset: String(offset) })
        .set(testIdentityHeader, by('u-lead'))

    await page(timelinePage.furthest).expect(200)

    const refused = await page(timelinePage.furthest + 1).expect(400)

    expect(refused.body.message).toBe(
      `Eine Seite beginnt bei einer ganzen Zahl von 0 bis ${String(timelinePage.furthest)}; ältere Einträge stehen in den Listen der Vorgänge, Mängel und Nachweise.`,
    )
  })
})

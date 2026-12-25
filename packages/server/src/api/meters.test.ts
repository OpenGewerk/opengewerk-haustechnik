import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  addDays,
  addMonths,
  catalogueOf,
  type IsoDate,
  keyDateFor,
  type MeterDetails,
  type BuildingSituation,
  type MeterList,
  missingRight,
  outlierTimes,
  type RoleKey,
  shippedRoles,
  type SyncValue,
  type TenantId,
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
import { inEveryArea } from '../database/every-area.js'
import { recordMeterOutliers } from '../database/meter-outliers.js'
import { dayInGermany } from '../today.js'
import { ApiModule } from './api.module.js'
import { as, testIdentities } from './test-identity.js'

/**
 * The meters in the office (#119, section 4.9 of the concept): the list for
 * a key date, the page of a measuring point with its readings and its
 * consumption, a reading by hand and its correction, the replacement of a
 * meter, the periods it rests, its lock, its note and its main meter.
 *
 * Every role reads meters; the replacement, the pauses, the lock, the note
 * and the rest are for whoever takes care of assets. A reading is never
 * changed, and consumption is worked out from the readings that count.
 */

const small = newId<'tenant'>() as TenantId
const large = newId<'tenant'>() as TenantId
let north = ''
let south = ''

const people: Readonly<Record<string, { readonly role: RoleKey; readonly name: string }>> = {
  'u-lead': { role: 'management', name: 'Sabine Krämer' },
  'u-duties': { role: 'technical_management', name: 'Jörg Albrecht' },
  'u-site': { role: 'site_management', name: 'Petra Lindner' },
  'u-tech': { role: 'technician', name: 'Tobias Wendt' },
}

let admin: Pool
let database: Database
let app: INestApplication

const catalogue = catalogueOf(probeCatalogueBundle)
const today = dayInGermany()
/** The key date of this month, and the ones before it. */
const current = `${today.slice(0, 7)}-01` as IsoDate
const monthsBack = (months: number): IsoDate => addMonths(current, -months)

function http() {
  return request(app.getHttpServer())
}

function by(userId: keyof typeof people & string, tenantId: TenantId = small): string {
  return as(tenantId, userId, people[userId]?.role as RoleKey)
}

/** A property with a building, made by the Technische Leitung; the ids. */
async function buildingIn(
  tenantId: TenantId = small,
  area: string | null = null,
): Promise<{ readonly property: string; readonly building: string }> {
  const header = by('u-duties', tenantId)
  const made = async (path: string, body: object): Promise<string> =>
    (await http().post(path).set(testIdentityHeader, header).send(body).expect(201)).body.id
  const property = await made('/properties', {
    name: 'Schulzentrum Am Lindenhain',
    street: 'Lindenstraße 4',
    postalCode: '68535',
    city: 'Edingen-Neckarhausen',
    federalState: 'DE-BW',
    ...(area === null ? {} : { areaId: area }),
  })
  const building = await made(`/properties/${property}/buildings`, {
    name: 'Schulhaus',
    kinds: ['school'],
  })

  return { property, building }
}

/** A water meter in a building, taken in by the Technische Leitung; its id. */
async function meterIn(
  building: string,
  mark: string,
  tenantId: TenantId = small,
  meterNumber = `13-${mark}`,
): Promise<string> {
  return (
    await http()
      .post(`/buildings/${building}/assets`)
      .set(testIdentityHeader, by('u-duties', tenantId))
      .send({
        kind: 'probe.water_meter',
        name: `Wasserzähler ${mark}`,
        mark,
        meterNumber,
        meterUnit: 'cubic_metres',
      })
      .expect(201)
  ).body.id
}

/** A reading by hand, as somebody sends it. */
function readingOf(meter: string, body: object, header: string = by('u-tech')) {
  return http().post(`/meters/${meter}/readings`).set(testIdentityHeader, header).send(body)
}

/** A reading that is taken, read on a day. */
async function read(meter: string, readOn: IsoDate, valueMilli: number): Promise<MeterDetails> {
  return (await readingOf(meter, { readOn, valueMilli }).expect(201)).body as MeterDetails
}

async function pageOf(meter: string, header: string = by('u-lead')): Promise<MeterDetails> {
  return (await http().get(`/meters/${meter}`).set(testIdentityHeader, header).expect(200))
    .body as MeterDetails
}

async function listed(address = '', header: string = by('u-lead')): Promise<MeterList> {
  return (await http().get(`/meters${address}`).set(testIdentityHeader, header).expect(200))
    .body as MeterList
}

function send(
  method: 'post' | 'put' | 'delete',
  path: string,
  body: object = {},
  header: string = by('u-site'),
) {
  return http()[method](path).set(testIdentityHeader, header).send(body)
}

beforeAll(async () => {
  admin = await connect()
  await resetToMigrated()

  await admin.query('insert into tenants (id, name) values ($1, $2), ($3, $4)', [
    small,
    'Wohnbau Nord eG',
    large,
    'Gebäudeverwaltung Süd',
  ])

  for (const tenantId of [small, large]) {
    for (const role of shippedRoles) {
      await admin.query(
        `insert into tenant_roles (tenant_id, key, label, rights, leads, second_factor)
         values ($1, $2, $3, $4, $5, $6)`,
        [tenantId, role.key, role.label, [...role.rights], role.leads, role.secondFactor],
      )
    }
  }

  const { rows } = await admin.query<{ id: string; name: string }>(
    `insert into areas (tenant_id, name) values ($1, 'Nord'), ($1, 'Süd') returning id, name`,
    [large],
  )

  north = rows.find((row) => row.name === 'Nord')?.id ?? ''
  south = rows.find((row) => row.name === 'Süd')?.id ?? ''

  for (const [userId, person] of Object.entries(people)) {
    await admin.query('insert into auth_users (id, name, email) values ($1, $2, $3)', [
      userId,
      person.name,
      `${userId}@beispiel.example`,
    ])

    for (const tenantId of [small, large]) {
      await admin.query('insert into memberships (tenant_id, user_id, roles) values ($1, $2, $3)', [
        tenantId,
        userId,
        [person.role],
      ])
    }
  }

  // In the large tenant the technician works in the north.
  await admin.query('insert into member_areas (tenant_id, user_id, area_id) values ($1, $2, $3)', [
    large,
    'u-tech',
    north,
  ])

  database = Database.connect(applicationDatabaseUrl())

  const built = await Test.createTestingModule({
    imports: [ApiModule.create(database, testIdentities, { catalogue })],
  }).compile()

  app = built.createNestApplication()
  await app.init()
})

afterAll(async () => {
  await app.close()
  await database.close()
  await admin.end()
})

describe('the list "Zähler"', () => {
  it('names every measuring point with its last reading and how it stands for a key date, and counts what is missing, resting and locked', async () => {
    const { building } = await buildingIn()
    const present = await meterIn(building, 'WZ-01')
    const lacking = await meterIn(building, 'WZ-02')
    const resting = await meterIn(building, 'WZ-03')
    const locked = await meterIn(building, 'WZ-04')

    // An elevator is no measuring point.
    await http()
      .post(`/buildings/${building}/assets`)
      .set(testIdentityHeader, by('u-duties'))
      .send({ kind: 'probe.elevator', name: 'Aufzug' })
      .expect(201)
    await read(present, current, 1_000_000)
    await read(lacking, monthsBack(1), 2_000_000)
    await send('post', `/meters/${resting}/pauses`, {
      startsOn: monthsBack(1),
      reason: 'Hauptleitung abgesperrt',
    }).expect(201)
    await send('put', `/meters/${locked}/lock`, { lockReason: 'Schacht überflutet' }).expect(200)

    const mine = new Set([present, lacking, resting, locked])
    const list = await listed()
    const shown = list.meters.filter((meter) => mine.has(meter.assetId))

    expect(list.keyDate).toBe(current)
    expect(shown.map((meter) => [meter.mark, meter.state])).toEqual([
      ['WZ-01', 'present'],
      ['WZ-02', 'missing'],
      ['WZ-03', 'paused'],
      ['WZ-04', 'locked'],
    ])
    expect(shown[1]).toMatchObject({
      medium: 'water',
      unit: 'cubic_metres',
      meterNumber: '13-WZ-02',
      lastReading: { keyDate: monthsBack(1), valueMilli: 2_000_000 },
    })
    expect(list.counts).toEqual({ missing: 1, paused: 1, locked: 1 })

    const missingOnly = await listed('?state=missing')

    expect(missingOnly.meters.map((meter) => meter.mark)).toEqual(['WZ-02'])
    expect(missingOnly.counts).toEqual(list.counts)
    // A month before, the second has its reading and the first lacks one.
    expect(
      (await listed(`?keyDate=${monthsBack(1)}`)).meters
        .filter((meter) => mine.has(meter.assetId))
        .map((meter) => meter.state),
    ).toEqual(['missing', 'present', 'paused', 'locked'])
    expect((await listed('?medium=electricity')).meters).toEqual([])
    await http()
      .get(`/meters?keyDate=${current.slice(0, 7)}-29`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(400, /Der Stichtag ist ein Tag eines Monats vom 1. bis zum 28./)
  })

  it('shows whoever works in the north the meters of the north and none of the south', async () => {
    const { building: inNorth } = await buildingIn(large, north)
    const { building: inSouth } = await buildingIn(large, south)
    const northern = await meterIn(inNorth, 'N-01', large)
    const southern = await meterIn(inSouth, 'S-01', large)
    const shown = (await listed('', by('u-tech', large))).meters.map((meter) => meter.assetId)

    expect(shown).toContain(northern)
    expect(shown).not.toContain(southern)
    await http().get(`/meters/${southern}`).set(testIdentityHeader, by('u-tech', large)).expect(404)
  })
})

describe('a reading by hand', () => {
  it('is entered by every role, for the key date of its day, in the name of whoever enters it, once a key date', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-10')
    const page = await read(meter, addDays(monthsBack(1), -1), 1_204_600)

    // Read the day before a key date, it is the reading for that key date.
    expect(page.rows.find((row) => row.keyDate === monthsBack(1))?.reading).toMatchObject({
      readOn: addDays(monthsBack(1), -1),
      valueMilli: 1_204_600,
      source: 'by_hand',
      name: 'Tobias Wendt',
      valid: true,
    })
    await readingOf(meter, { readOn: monthsBack(1), valueMilli: 1_300_000 }).expect(
      409,
      /Für den Stichtag .* gibt es einen Stand. Ein falscher wird berichtigt./,
    )
    await readingOf(meter, { readOn: addDays(today, 1), valueMilli: 1_300_000 }).expect(
      400,
      /nicht in der Zukunft/,
    )
  })

  it('is refused below the reading before it and above the one after it, with the reason', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-11')

    await read(meter, monthsBack(3), 4_773_600)
    await read(meter, monthsBack(1), 4_812_000)

    const below = await readingOf(meter, { readOn: current, valueMilli: 4_801_200 }).expect(409)

    expect(below.body.message).toMatch(
      /^Kleiner als der letzte Stand vom .*, 4\.812,0 m³\. Wurde der Zähler getauscht, dann über „Zählertausch“\.$/,
    )
    await readingOf(meter, { readOn: monthsBack(2), valueMilli: 4_900_000 }).expect(
      409,
      /Größer als der Stand danach/,
    )
    await read(meter, monthsBack(2), 4_790_000)
  })

  it('is taken by no measuring point that is locked, and says why, while one read before is still corrected', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-12')

    await read(meter, monthsBack(1), 50)

    const [before] = (
      await admin.query<{ id: string }>('select id from meter_readings where asset_id = $1', [
        meter,
      ])
    ).rows

    await send('put', `/meters/${meter}/lock`, { lockReason: 'Schacht überflutet' }).expect(200)
    await readingOf(meter, { readOn: current, valueMilli: 1 }).expect(
      409,
      /Die Messstelle ist gesperrt: Schacht überflutet/,
    )
    await readingOf(meter, {
      readOn: monthsBack(1),
      valueMilli: 0,
      correctsId: before?.id,
      correctionReason: 'Zahlendreher',
    }).expect(201)
    await send('delete', `/meters/${meter}/lock`).expect(200)
    await read(meter, current, 1)
  })

  it('is corrected by a new one with the reason, which counts in its place, while the one corrected stays', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-13')
    const wrong = (await read(meter, monthsBack(1), 4_812_000)).rows.find(
      (row) => row.keyDate === monthsBack(1),
    )?.reading?.id

    await readingOf(meter, {
      readOn: monthsBack(1),
      valueMilli: 4_811_000,
      correctsId: wrong,
    }).expect(400, /Eine Berichtigung nennt ihren Grund/)

    const corrected = (
      await readingOf(
        meter,
        {
          readOn: monthsBack(1),
          valueMilli: 4_811_000,
          correctsId: wrong,
          correctionReason: 'Zahlendreher',
        },
        by('u-lead'),
      ).expect(201)
    ).body as MeterDetails
    const row = corrected.rows.find((each) => each.keyDate === monthsBack(1))

    expect(row?.reading).toMatchObject({
      valueMilli: 4_811_000,
      correctsId: wrong,
      correctionReason: 'Zahlendreher',
      name: 'Sabine Krämer',
      valid: true,
    })
    expect(row?.corrected).toEqual([expect.objectContaining({ id: wrong, valid: false })])
    expect(corrected.lastReading?.valueMilli).toBe(4_811_000)
    await readingOf(meter, {
      readOn: monthsBack(1),
      valueMilli: 4_810_000,
      correctsId: wrong,
      correctionReason: 'Noch einmal',
    }).expect(409, /schon berichtigt/)
  })

  it('is changed and removed by nobody, also not in the database', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-14')

    await read(meter, current, 100)

    const [reading] = (
      await admin.query<{ id: string }>('select id from meter_readings where asset_id = $1', [
        meter,
      ])
    ).rows

    await expect(
      database.forTenant({ tenantId: small, userId: 'u-lead' }, (tx) =>
        tx.execute(sql`update meter_readings set value_milli = 5 where id = ${reading?.id}`),
      ),
    ).rejects.toThrow()
    await expect(
      admin.query('update meter_readings set value_milli = 5 where id = $1', [reading?.id]),
    ).rejects.toThrow(/Ein Zählerstand wird nicht geändert und nicht gelöscht/)
    await expect(
      admin.query('delete from meter_readings where id = $1', [reading?.id]),
    ).rejects.toThrow(/Ein Zählerstand wird nicht geändert und nicht gelöscht/)
  })
})

describe('the consumption of a measuring point', () => {
  it('is worked out from the readings that count, across a replacement, times the factor, and not over a time that rests', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-20')

    await read(meter, monthsBack(4), 1_000_000)
    await read(meter, monthsBack(3), 1_050_000)
    await send('post', `/meters/${meter}/exchanges`, {
      exchangedOn: addDays(monthsBack(3), 10),
      oldEndMilli: 1_060_000,
      newNumber: 'NEU-1',
      newStartMilli: 0,
    }).expect(201)
    await read(meter, monthsBack(2), 20_000)
    await send('post', `/meters/${meter}/pauses`, {
      startsOn: monthsBack(2),
      endsOn: monthsBack(1),
      reason: 'Sommerferien',
    }).expect(201)
    await read(meter, monthsBack(1), 20_000)

    const page = await pageOf(meter)
    const at = (keyDate: IsoDate) => page.rows.find((row) => row.keyDate === keyDate)

    expect(page.meterNumber).toBe('NEU-1')
    expect(at(monthsBack(4))?.consumption).toEqual({ kind: 'first' })
    expect(at(monthsBack(3))?.consumption).toEqual({ kind: 'consumed', milli: 50_000, months: 1 })
    expect(at(monthsBack(2))?.consumption).toEqual({ kind: 'consumed', milli: 30_000, months: 1 })
    expect(at(monthsBack(1))?.consumption).toEqual({ kind: 'paused' })
    expect(at(current)?.state).toBe('missing')
    expect(page.rows[0]?.keyDate).toBe(current)
    expect(page.history).toHaveLength(24)
    expect(page.history[2]).toMatchObject({
      keyDate: monthsBack(2),
      consumption: { kind: 'consumed', milli: 30_000 },
      previousYear: null,
    })

    // A factor of ten counts every figure ten times.
    const counted = (await send('put', `/meters/${meter}`, { conversionFactor: 10 }).expect(200))
      .body as MeterDetails

    expect(counted.rows.find((row) => row.keyDate === monthsBack(3))?.consumption).toEqual({
      kind: 'consumed',
      milli: 500_000,
      months: 1,
    })
  })
})

describe('the replacement of a meter', () => {
  it('is for whoever takes care of assets, takes the new number, and refuses an end below the last reading and the old number', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-30')

    await read(meter, monthsBack(1), 4_812_000)

    const exchange = {
      exchangedOn: addDays(monthsBack(1), 13),
      oldEndMilli: 4_839_700,
      newNumber: '13-920455',
      newStartMilli: 0,
    }
    const refused = await send('post', `/meters/${meter}/exchanges`, exchange, by('u-tech')).expect(
      403,
    )

    expect(refused.body.message).toBe(missingRight('asset.write'))
    await send('post', `/meters/${meter}/exchanges`, {
      ...exchange,
      oldEndMilli: 4_800_000,
    }).expect(409, /Der Endstand ist kleiner als der letzte Stand/)
    await send('post', `/meters/${meter}/exchanges`, { ...exchange, newNumber: '13-WZ-30' }).expect(
      400,
      /andere Nummer/,
    )

    const page = (await send('post', `/meters/${meter}/exchanges`, exchange).expect(201))
      .body as MeterDetails

    expect(page.meterNumber).toBe('13-920455')
    expect(page.exchanges).toEqual([
      expect.objectContaining({
        oldNumber: '13-WZ-30',
        oldEndMilli: 4_839_700,
        newNumber: '13-920455',
      }),
    ])
  })
})

describe('a pause, a lock and a note', () => {
  it('a pause names its reason, does not overlap another, and an open one is ended once', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-40')

    await send('post', `/meters/${meter}/pauses`, { startsOn: monthsBack(2) }).expect(
      400,
      /Der Grund fehlt/,
    )

    const open = (
      await send('post', `/meters/${meter}/pauses`, {
        startsOn: monthsBack(2),
        reason: 'Hauptleitung abgesperrt',
      }).expect(201)
    ).body as MeterDetails
    const pause = open.pauses[0]

    await send('post', `/meters/${meter}/pauses`, {
      startsOn: monthsBack(1),
      endsOn: current,
      reason: 'Noch einmal',
    }).expect(409, /ruht die Messstelle schon/)
    expect(
      (
        (
          await send('put', `/meters/${meter}/pauses/${pause?.id}`, {
            endsOn: monthsBack(1),
          }).expect(200)
        ).body as MeterDetails
      ).pauses[0],
    ).toMatchObject({ endsOn: monthsBack(1) })
    await send('put', `/meters/${meter}/pauses/${pause?.id}`, { endsOn: current }).expect(
      409,
      /schon ein Ende/,
    )
    await send(
      'post',
      `/meters/${meter}/pauses`,
      { startsOn: current, reason: 'x' },
      by('u-tech'),
    ).expect(403)
  })

  it('a pause kept with a year half typed can still be ended (#748)', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-42')
    const { rows } = await admin.query<{ id: string }>(
      `insert into meter_pauses (tenant_id, property_id, area_id, asset_id, starts_on, reason)
       select tenant_id, property_id, area_id, id, '0026-09-01', 'Umbau' from assets where id = $1
       returning id`,
      [meter],
    )
    const pause = `/meters/${meter}/pauses/${rows[0]?.id ?? ''}`

    await send('put', pause, { endsOn: '0026-09-30' }).expect(400, /Der letzte Tag ist ein Tag/)
    expect(
      ((await send('put', pause, { endsOn: current }).expect(200)).body as MeterDetails).pauses[0],
    ).toMatchObject({ endsOn: current })
  })

  it('a lock is set and lifted by whoever takes care of assets, with its reason and since when', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-41')

    await send('put', `/meters/${meter}/lock`, { lockReason: 'Schacht' }, by('u-tech')).expect(403)
    await send('put', `/meters/${meter}/lock`, { lockReason: ' ' }).expect(
      400,
      /Eine Sperre nennt ihren Grund/,
    )
    expect(
      (
        (await send('put', `/meters/${meter}/lock`, { lockReason: 'Schacht' }).expect(200))
          .body as MeterDetails
      ).lock,
    ).toEqual({ reason: 'Schacht', on: today })
    expect(
      ((await send('delete', `/meters/${meter}/lock`).expect(200)).body as MeterDetails).lock,
    ).toBeNull()
    await send('delete', `/meters/${meter}/lock`).expect(409, /nicht gesperrt/)
  })

  it('a note names who wrote it and since when, and none removes it', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-42')
    const noted = (
      await send('put', `/meters/${meter}/note`, {
        note: 'Schacht im Hof, Deckel schwer.',
      }).expect(200)
    ).body as MeterDetails

    expect(noted.note).toEqual({
      text: 'Schacht im Hof, Deckel schwer.',
      name: 'Petra Lindner',
      on: today,
    })
    expect(
      ((await send('put', `/meters/${meter}/note`, { note: '' }).expect(200)).body as MeterDetails)
        .note,
    ).toBeNull()
    await send('put', `/meters/${meter}/note`, { note: 'x' }, by('u-tech')).expect(403)
  })
})

describe('what only a measuring point carries', () => {
  it('counts under a main meter of its property and never under itself or one that counts under it', async () => {
    const { building } = await buildingIn()
    const main = await meterIn(building, 'WZ-50')
    const sub = await meterIn(building, 'WZ-51')
    const { building: elsewhere } = await buildingIn()
    const foreign = await meterIn(elsewhere, 'WZ-52')
    const sentence = /Hauptzähler ist eine andere Messstelle derselben Liegenschaft/

    const under = (
      await send('put', `/meters/${sub}`, { mainMeterId: main, controlId: 'GLT-4711' }).expect(200)
    ).body as MeterDetails

    expect(under).toMatchObject({
      mainMeterId: main,
      mainMeter: { assetId: main, mark: 'WZ-50' },
      controlId: 'GLT-4711',
    })
    expect((await pageOf(main)).subMeters).toEqual([
      { assetId: sub, mark: 'WZ-51', name: 'Wasserzähler WZ-51' },
    ])
    await send('put', `/meters/${main}`, { mainMeterId: sub }).expect(400, sentence)
    await send('put', `/meters/${main}`, { mainMeterId: main }).expect(400, sentence)
    await send('put', `/meters/${sub}`, { mainMeterId: foreign }).expect(400, sentence)
    await send('put', `/meters/${sub}`, { conversionFactor: 0 }).expect(
      400,
      /Der Wandlerfaktor ist eine ganze Zahl/,
    )
  })
})

describe('the key date of the meters (#120)', () => {
  it('is the day the operator sets, which the settings take, and a measuring point may set its own', async () => {
    const { building } = await buildingIn(large, north)
    const meter = await meterIn(building, 'WZ-31', large)
    const other = await meterIn(building, 'WZ-32', large)
    const month = monthsBack(1).slice(0, 7)
    const keyDateOf = (page: MeterDetails) => page.rows.find((row) => row.reading !== null)?.keyDate

    await send('put', '/settings/meters', { keyDay: 15 }, by('u-tech', large)).expect(403)
    await send('put', '/settings/meters', { keyDay: 29 }, by('u-lead', large)).expect(
      400,
      /Der Stichtag ist ein Tag im Monat von 1 bis 28/,
    )
    await send('put', '/settings/meters', { keyDay: 15 }, by('u-lead', large)).expect(200)
    expect(
      (await http().get('/settings/meters').set(testIdentityHeader, by('u-lead', large))).body,
    ).toEqual({ keyDay: 15 })
    await send('put', `/meters/${other}`, { keyDay: 10 }, by('u-duties', large)).expect(200)

    // Read on the 20th: five days after the 15th, ten after the 10th.
    const readOn = `${month}-20`
    const first = (
      await readingOf(meter, { readOn, valueMilli: 1 }, by('u-tech', large)).expect(201)
    ).body as MeterDetails
    const second = (
      await readingOf(other, { readOn, valueMilli: 1 }, by('u-tech', large)).expect(201)
    ).body as MeterDetails

    expect(keyDateOf(first)).toBe(`${month}-15`)
    expect(keyDateOf(second)).toBe(`${month}-10`)
    expect([second.keyDay, second.operatorKeyDay]).toEqual([10, 15])

    await send('put', '/settings/meters', { keyDay: 1 }, by('u-lead', large)).expect(200)
  })
})

describe('a figure that jumps (#120)', () => {
  it('is taken only once whoever reads it confirms it, and keeps that it was', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-33')

    await read(meter, monthsBack(2), 1_258_000)
    await read(meter, monthsBack(1), 1_271_020)
    await readingOf(meter, { readOn: current, valueMilli: 12_843_600 }).expect(
      409,
      /Etwa zehnmal so viel wie im Vormonat. Stimmt das Komma\?/,
    )
    await readingOf(meter, { readOn: current, valueMilli: 12_843_600, confirmed: true }).expect(201)

    const { rows } = await admin.query<{ jump_confirmed: boolean }>(
      'select jump_confirmed from meter_readings where asset_id = $1 order by key_date',
      [meter],
    )

    expect(rows.map((row) => row.jump_confirmed)).toEqual([false, false, true])
  })
})

describe('a reading made on site (#120)', () => {
  let recorded = Date.parse('2026-10-05T06:00:00Z')

  /** A reading as a device queues it. */
  function made(values: Readonly<Record<string, SyncValue>>) {
    recorded += 1000

    return {
      id: newId<'operation'>(),
      entity: 'meter_readings',
      recordId: newId<'meter-reading'>(),
      kind: 'create' as const,
      baseVersion: null,
      patches: Object.entries(values).map(([field, to]) => ({ field, from: null, to })),
      recordedAt: new Date(recorded).toISOString(),
    }
  }

  /** What became of each reading a device of somebody sends. */
  async function outcomes(header: string, operations: readonly ReturnType<typeof made>[]) {
    const answer = await http()
      .post('/sync')
      .set(testIdentityHeader, header)
      .send({ deviceId: 'phone', operations })
      .expect(201)

    return (
      answer.body.receipts as { outcome: string; reason: string | null; fields: string[] }[]
    ).map(({ outcome, reason, fields }) => ({ outcome, reason, fields }))
  }

  const applied = { outcome: 'applied', reason: null, fields: [] }

  it('is taken without a network for the key date of its day, in the name of whoever read it', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-34')

    await read(meter, monthsBack(1), 50_000)
    expect(
      await outcomes(by('u-tech'), [made({ assetId: meter, readOn: today, valueMilli: 51_000 })]),
    ).toEqual([applied])

    const { rows } = await admin.query<{ key_date: string; source: string; recorded_by: string }>(
      `select to_char(key_date, 'YYYY-MM-DD') as key_date, source, recorded_by
         from meter_readings where asset_id = $1 and value_milli = 51000`,
      [meter],
    )

    expect(rows).toEqual([
      { key_date: keyDateFor(today), source: 'reading_round', recorded_by: 'u-tech' },
    ])
  })

  it('is a conflict where the key date has a reading, the meter is locked, the figure is below the one before or jumps unconfirmed', async () => {
    const { building } = await buildingIn()
    const taken = await meterIn(building, 'WZ-35')
    const locked = await meterIn(building, 'WZ-36')
    const below = await meterIn(building, 'WZ-37')

    await read(taken, today, 10_000)
    await read(below, monthsBack(2), 79_000)
    await read(below, monthsBack(1), 80_000)
    await send('put', `/meters/${locked}/lock`, { lockReason: 'Schacht überflutet' }).expect(200)

    expect(
      await outcomes(by('u-tech'), [
        made({ assetId: taken, readOn: today, valueMilli: 11_000 }),
        made({ assetId: locked, readOn: today, valueMilli: 1_000 }),
        made({ assetId: below, readOn: today, valueMilli: 70_000 }),
        made({ assetId: below, readOn: today, valueMilli: 900_000 }),
        made({ assetId: below, readOn: today, valueMilli: 900_000, jumpConfirmed: true }),
      ]),
    ).toEqual([
      { outcome: 'conflict', reason: 'changed_elsewhere', fields: ['valueMilli'] },
      { outcome: 'conflict', reason: 'record_is_fixed', fields: ['valueMilli'] },
      { outcome: 'conflict', reason: 'changed_elsewhere', fields: ['valueMilli'] },
      { outcome: 'conflict', reason: 'changed_elsewhere', fields: ['jumpConfirmed'] },
      applied,
    ])
  })

  it('takes no key date, way or person from the device', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-38')

    expect(
      await outcomes(by('u-tech'), [
        made({ assetId: meter, readOn: today, valueMilli: 1, keyDate: current }),
        made({ assetId: meter, readOn: today, valueMilli: 1, recordedBy: 'u-lead' }),
        made({ assetId: meter, readOn: today, valueMilli: 1, source: 'by_hand' }),
      ]),
    ).toEqual([
      { outcome: 'conflict', reason: 'set_by_server', fields: ['keyDate'] },
      { outcome: 'conflict', reason: 'set_by_server', fields: ['recordedBy'] },
      { outcome: 'conflict', reason: 'set_by_server', fields: ['source'] },
    ])
  })
})

describe('an outlier at a measuring point (#651)', () => {
  /** The pass of the deadlines, as far as the outliers go. */
  const pass = () =>
    inEveryArea(database, { tenantId: small, userId: 'u-lead' }, (tx) =>
      recordMeterOutliers(tx, new Date()),
    )
  /** Eight months of about 50 m³, then the jump of the last month: 130 m³. */
  async function jumped(building: string, mark: string): Promise<string> {
    const meter = await meterIn(building, mark)
    let value = 4_000_000

    for (let back = 8; back >= 1; back -= 1) {
      await read(meter, monthsBack(back), value)
      value += 50_000
    }

    await read(meter, current, value + 80_000)

    return meter
  }
  const hints = async (meter: string) =>
    (
      await admin.query<{ key_date: string; seen: boolean; withdrawn: boolean }>(
        `select to_char(key_date, 'YYYY-MM-DD') as key_date, seen_at is not null as seen,
                withdrawn_at is not null as withdrawn
           from meter_outliers where asset_id = $1`,
        [meter],
      )
    ).rows

  it('is found once by the pass, named in the list, on the page and in the Lagebild, and marked seen by whoever cares for the meters', async () => {
    const { building } = await buildingIn()
    const meter = await jumped(building, 'WZ-51')
    const usual = await meterIn(building, 'WZ-52')

    for (let back = 8; back >= 0; back -= 1) {
      await read(usual, monthsBack(back), 1_000_000 + (8 - back) * 50_000)
    }

    await pass()
    await pass()

    expect(await hints(meter)).toEqual([{ key_date: current, seen: false, withdrawn: false }])
    expect(await hints(usual)).toEqual([])

    const list = await listed('?state=outlier')

    expect(list.meters.map((entry) => entry.assetId)).toContain(meter)
    expect(list.meters.map((entry) => entry.assetId)).not.toContain(usual)
    expect(list.outliers).toBe(list.meters.length)

    const page = await pageOf(meter)

    expect(page.outlier).toMatchObject({ keyDate: current, milli: 130_000, factor: 2 })
    expect(page.outlierKeyDates).toEqual([current])

    const situation = (
      await http()
        .get(`/overview/buildings/${building}`)
        .set(testIdentityHeader, by('u-lead'))
        .expect(200)
    ).body as BuildingSituation

    expect(situation.outliers?.map((each) => each.assetId)).toEqual([meter])

    // Seen only by whoever cares for the meters, and once.
    const id = page.outlier?.id ?? ''

    await send('put', `/meters/${meter}/outliers/${id}/seen`, {}, by('u-tech')).expect(403)

    const seen = (await send('put', `/meters/${meter}/outliers/${id}/seen`).expect(200))
      .body as MeterDetails

    expect(seen.outlier).toBeNull()
    expect(seen.outlierKeyDates).toEqual([current])
    await send('put', `/meters/${meter}/outliers/${id}/seen`).expect(404)
    expect((await listed('?state=outlier')).meters.map((entry) => entry.assetId)).not.toContain(
      meter,
    )

    // Seen stays seen: the pass does not find it again.
    await pass()
    expect(await hints(meter)).toEqual([{ key_date: current, seen: true, withdrawn: false }])
  })

  it('is withdrawn by the pass after a correction or a larger multiple, and nobody changes its figures', async () => {
    const { building } = await buildingIn()
    const corrected = await jumped(building, 'WZ-53')
    const larger = await jumped(building, 'WZ-54')

    await pass()

    const wrong = (await pageOf(corrected)).rows.find((row) => row.keyDate === current)?.reading?.id

    await readingOf(
      corrected,
      {
        readOn: current,
        valueMilli: 4_400_000,
        correctsId: wrong,
        correctionReason: 'Zahlendreher',
      },
      by('u-lead'),
    ).expect(201)
    // Far above what any month makes of 130 m³ against 50 m³, a February included.
    await send('put', `/meters/${larger}`, { outlierFactor: 3.5 }).expect(200)
    await send('put', `/meters/${larger}`, { outlierFactor: 1 }).expect(400, /1,1 bis 100/)
    await pass()

    expect(await hints(corrected)).toEqual([{ key_date: current, seen: false, withdrawn: true }])
    expect(await hints(larger)).toEqual([{ key_date: current, seen: false, withdrawn: true }])
    expect((await pageOf(larger)).outlierFactor).toBe(3.5)
    expect((await pageOf(larger)).outlier).toBeNull()

    // Not even the application changes what the pass found.
    await expect(
      database.forTenant({ tenantId: small, userId: 'u-lead' }, (tx) =>
        tx.execute(sql`update meter_outliers set milli = 1 where asset_id = ${larger}`),
      ),
    ).rejects.toThrow()
  })

  it('keeps no hint it cannot hold, and the pass goes on (#651)', async () => {
    const { building } = await buildingIn()
    const huge = await meterIn(building, 'WZ-56')

    // A transformer of 100000: the jump of the last month is beyond any figure a hint keeps.
    await admin.query(
      `insert into meter_points (tenant_id, property_id, area_id, asset_id, conversion_factor)
       select tenant_id, property_id, area_id, id, 100000 from assets where id = $1`,
      [huge],
    )

    for (let back = 8; back >= 0; back -= 1) {
      await admin.query(
        `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on,
                                     value_milli, source)
         select tenant_id, property_id, area_id, id, $2, $2, $3, 'by_hand' from assets where id = $1`,
        [huge, monthsBack(back), (8 - back) * 2_000_000_000 + (back === 0 ? 200_000_000_000 : 0)],
      )
    }

    await expect(pass()).resolves.toBeUndefined()
    expect(await hints(huge)).toEqual([])
  })

  it('marks seen with the newest hint every open one before it, and keeps none with a figure below nought (#651)', async () => {
    const { building } = await buildingIn()
    const twice = await jumped(building, 'WZ-58')
    const { rows } = await admin.query<{ tenant_id: string; property_id: string; area_id: string }>(
      'select tenant_id, property_id, area_id from assets where id = $1',
      [twice],
    )
    const at = rows[0]

    await pass()
    // An open hint of the month before, as a pass wrote it then.
    await admin.query(
      `insert into meter_outliers (tenant_id, property_id, area_id, asset_id, key_date, since, days,
                                   milli, per_day_milli, mean_per_day_milli, factor_tenths)
       values ($1, $2, $3, $4, $5, $6, 30, 120000, 4000, 1600, 20)`,
      [at?.tenant_id, at?.property_id, at?.area_id, twice, monthsBack(1), monthsBack(2)],
    )

    const newest = (await pageOf(twice)).outlier?.id ?? ''

    await send('put', `/meters/${twice}/outliers/${newest}/seen`).expect(200)
    expect((await hints(twice)).map((each) => each.seen)).toEqual([true, true])

    // Falling readings, written behind every check: the pass keeps no hint and goes on.
    const falling = await meterIn(building, 'WZ-59')

    for (let back = 8; back >= 0; back -= 1) {
      await admin.query(
        `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on,
                                     value_milli, source)
         select tenant_id, property_id, area_id, id, $2, $2, $3, 'by_hand' from assets where id = $1`,
        [falling, monthsBack(back), back === 0 ? 900_000 : 800_000 - (8 - back) * 50_000],
      )
    }

    await expect(pass()).resolves.toBeUndefined()
    expect(await hints(falling)).toEqual([])
  })

  it('looks again at readings written long ago once the multiple gets smaller (#651)', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-60')

    // The readings were all written two months ago, the last one ahead of its key date.
    for (let back = 8; back >= 0; back -= 1) {
      await admin.query(
        `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on,
                                     value_milli, source, created_at)
         select tenant_id, property_id, area_id, id, $2, $2, $3, 'by_hand',
                now() - interval '60 days' from assets where id = $1`,
        [meter, monthsBack(back), 4_000_000 + (8 - back) * 50_000 + (back === 0 ? 80_000 : 0)],
      )
    }

    await send('put', `/meters/${meter}`, { outlierFactor: 4 }).expect(200)
    await pass()
    expect(await hints(meter)).toEqual([])

    // The multiple comes down today.
    await send('put', `/meters/${meter}`, { outlierFactor: 2 }).expect(200)
    await pass()
    expect(await hints(meter)).toEqual([{ key_date: current, seen: false, withdrawn: false }])
  })

  it.each([['replacement'], ['rest']])(
    'looks again at readings written long ago once a %s is entered later (#651)',
    async (entered) => {
      const { building } = await buildingIn()
      const meter = await meterIn(building, entered === 'rest' ? 'WZ-65' : 'WZ-64')
      const values: number[] = []
      let value = 4_000_000

      // About 50 a month, 200 in one month, 130 in the last one; all written two months ago.
      for (let back = 8; back >= 0; back -= 1) {
        value += back === 8 ? 0 : back === 4 ? 200_000 : back === 0 ? 130_000 : 50_000
        values.push(value)
        await admin.query(
          `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on,
                                     value_milli, source, created_at)
         select tenant_id, property_id, area_id, id, $2, $2, $3, 'by_hand',
                now() - interval '60 days' from assets where id = $1`,
          [meter, monthsBack(back), value],
        )
      }

      // With the 200 in the mean, 130 is no outlier.
      await pass()
      expect(await hints(meter)).toEqual([])

      // The 200 was a replacement of the meter, or fell in a rest, entered
      // today: that month leaves the mean.
      await (entered === 'rest'
        ? admin.query(
            `insert into meter_pauses (tenant_id, property_id, area_id, asset_id, starts_on, ends_on,
                                     reason)
           select tenant_id, property_id, area_id, id, $2, $3, 'Umbau' from assets where id = $1`,
            [meter, addDays(monthsBack(5), 10), addDays(monthsBack(5), 12)],
          )
        : admin.query(
            `insert into meter_exchanges (tenant_id, property_id, area_id, asset_id, exchanged_on,
                                        old_number, old_end_milli, new_number, new_start_milli,
                                        created_at, updated_at)
           select tenant_id, property_id, area_id, id, $2, '13-1', $3, '13-2', $4,
                  now() - interval '60 days', now() from assets where id = $1`,
            [
              meter,
              addDays(monthsBack(5), 10),
              (values[3] ?? 0) + 20_000,
              (values[4] ?? 0) - 30_000,
            ],
          ))
      await pass()
      expect(await hints(meter)).toEqual([{ key_date: current, seen: false, withdrawn: false }])
    },
  )

  it('takes back a hint seen already once its measuring point is removed, whatever its readings (#651)', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-66')

    // A hint seen long ago, of a measuring point nobody wrote to for weeks.
    await admin.query(
      `insert into meter_outliers (tenant_id, property_id, area_id, asset_id, key_date, since, days,
                                   milli, per_day_milli, mean_per_day_milli, factor_tenths, seen_at)
       select tenant_id, property_id, area_id, id, $2, $3, 30, 130000, 4333, 1600, 20,
              now() - interval '50 days' from assets where id = $1`,
      [meter, monthsBack(2), monthsBack(3)],
    )
    await admin.query('update assets set deleted_at = now() where id = $1', [meter])
    await pass()

    expect(await hints(meter)).toEqual([{ key_date: monthsBack(2), seen: true, withdrawn: true }])
  })

  it('takes back a hint of a measuring point removed also when nothing else is to be looked at (#651)', async () => {
    const { building } = await buildingIn(large, north)
    const meter = await meterIn(building, 'WZ-67', large)

    await admin.query(
      `insert into meter_outliers (tenant_id, property_id, area_id, asset_id, key_date, since, days,
                                   milli, per_day_milli, mean_per_day_milli, factor_tenths, seen_at)
       select tenant_id, property_id, area_id, id, $2, $3, 30, 130000, 4333, 1600, 20, now()
         from assets where id = $1`,
      [meter, monthsBack(2), monthsBack(3)],
    )
    await admin.query('update assets set deleted_at = now() where id = $1', [meter])

    // A year on, every reading and every change of this operator lies far back.
    const later = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)

    await inEveryArea(database, { tenantId: large, userId: 'u-lead' }, (tx) =>
      recordMeterOutliers(tx, later),
    )
    expect(await hints(meter)).toEqual([{ key_date: monthsBack(2), seen: true, withdrawn: true }])
  })

  it('finds an earlier key date of the last two months once the multiple gets smaller (#651)', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-68')
    let value = 4_000_000

    // 50 a month, 75 in the month before the last, 50 in the last.
    for (let back = 8; back >= 0; back -= 1) {
      value += back === 8 ? 0 : back === 1 ? 75_000 : 50_000
      await admin.query(
        `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on,
                                     value_milli, source)
         select tenant_id, property_id, area_id, id, $2, $2, $3, 'by_hand' from assets where id = $1`,
        [meter, monthsBack(back), value],
      )
    }

    await pass()
    expect(await hints(meter)).toEqual([])

    await send('put', `/meters/${meter}`, { outlierFactor: 1.1 }).expect(200)
    await pass()
    expect(await hints(meter)).toEqual([{ key_date: monthsBack(1), seen: false, withdrawn: false }])
  })

  it('takes back a hint seen already once its reading is taken away, as by a round opened again (#651)', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-69')

    for (let back = 8; back >= 0; back -= 1) {
      await admin.query(
        `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on,
                                     value_milli, source, created_at)
         select tenant_id, property_id, area_id, id, $2, $2, $3, 'by_hand',
                now() - interval '60 days' from assets where id = $1`,
        [meter, monthsBack(back), 4_000_000 + (8 - back) * 50_000 + (back === 0 ? 80_000 : 0)],
      )
    }

    await admin.query(
      `insert into meter_outliers (tenant_id, property_id, area_id, asset_id, key_date, since, days,
                                   milli, per_day_milli, mean_per_day_milli, factor_tenths, seen_at)
       select tenant_id, property_id, area_id, id, $2, $3, 30, 130000, 4333, 1600, 20,
              now() - interval '50 days' from assets where id = $1`,
      [meter, current, monthsBack(1)],
    )
    // The round of the last reading is opened again today, which takes the
    // reading away as the trigger of the round does it (0103).
    const client = await admin.connect()

    try {
      await client.query('begin')
      await client.query("set local session_replication_role = 'replica'")
      await client.query(
        'update meter_readings set deleted_at = now() where asset_id = $1 and key_date = $2',
        [meter, current],
      )
      await client.query('commit')
    } finally {
      client.release()
    }
    await pass()

    expect(await hints(meter)).toEqual([{ key_date: current, seen: true, withdrawn: true }])
  })

  it('takes back a hint seen already once a correction shows none, and it stays seen (#651)', async () => {
    const { building } = await buildingIn()
    const meter = await jumped(building, 'WZ-61')

    await pass()

    const id = (await pageOf(meter)).outlier?.id ?? ''

    await send('put', `/meters/${meter}/outliers/${id}/seen`).expect(200)

    const wrong = (await pageOf(meter)).rows.find((row) => row.keyDate === current)?.reading?.id

    await readingOf(
      meter,
      {
        readOn: current,
        valueMilli: 4_400_000,
        correctsId: wrong,
        correctionReason: 'Zahlendreher',
      },
      by('u-lead'),
    ).expect(201)
    await pass()

    expect(await hints(meter)).toEqual([{ key_date: current, seen: true, withdrawn: true }])
    expect((await pageOf(meter)).outlierKeyDates).toEqual([])
  })

  it('keeps a small mean as found, above nought and with the multiple it gives (#651)', async () => {
    const { building } = await buildingIn()
    const meter = await meterIn(building, 'WZ-62')

    for (let back = 8; back >= 0; back -= 1) {
      await admin.query(
        `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on,
                                     value_milli, source)
         select tenant_id, property_id, area_id, id, $2, $2, $3, 'by_hand' from assets where id = $1`,
        [meter, monthsBack(back), back === 0 ? 1_007 : 8 - back],
      )
    }

    await pass()

    const outlier = (await pageOf(meter)).outlier

    expect(outlier?.meanPerDayMilli).toBeGreaterThan(0)
    expect(outlierTimes(outlier ?? { perDayMilli: 0, meanPerDayMilli: 0 })).not.toBeNull()
    // About a thousand times the mean, as found, and not what rounding made of it.
    expect((outlier?.perDayMilli ?? 0) / (outlier?.meanPerDayMilli ?? 1)).toBeGreaterThan(500)
  })

  it('hands out the hints themselves as a table under the filter "Ausreißer" (#651)', async () => {
    const { building } = await buildingIn()
    const meter = await jumped(building, 'WZ-63')

    await pass()

    const answer = await http()
      .get('/meters/table?state=outlier&format=csv')
      .set(testIdentityHeader, by('u-lead'))
      .expect(200)
    const text = answer.text

    expect(text).toContain('Zeitraum ab')
    expect(text).toContain('Mittel 6 Monate je Tag')
    expect(text).not.toContain('Zählernummer')
    expect(text).toContain('WZ-63')
    expect((await pageOf(meter)).outlier).not.toBeNull()
  })

  it('says nothing of a period long past, as of a history taken over from a list (#651)', async () => {
    const { building } = await buildingIn()
    const old = await meterIn(building, 'WZ-57')

    // Readings of a year ago, written now: the jump lies twelve months back.
    for (let back = 20; back >= 12; back -= 1) {
      await admin.query(
        `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on,
                                     value_milli, source)
         select tenant_id, property_id, area_id, id, $2, $2, $3, 'by_hand' from assets where id = $1`,
        [old, monthsBack(back), (20 - back) * 50_000 + (back === 12 ? 400_000 : 0)],
      )
    }

    await pass()
    expect(await hints(old)).toEqual([])
  })

  it('says nothing for a measuring point with too few readings', async () => {
    const { building } = await buildingIn()
    const young = await meterIn(building, 'WZ-55')

    await read(young, monthsBack(3), 4_000_000)
    await read(young, monthsBack(2), 4_050_000)
    await read(young, monthsBack(1), 4_100_000)
    await read(young, current, 4_400_000)
    await pass()

    expect(await hints(young)).toEqual([])
  })
})

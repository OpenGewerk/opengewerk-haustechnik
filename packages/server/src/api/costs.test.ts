import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  addMonths,
  catalogueOf,
  type CostView,
  type RoleKey,
  shippedRoles,
  type TenantId,
} from '@opengewerk/haustechnik-domain'
import { Database, newId } from '@opengewerk/platform-server'
import type { Pool } from 'pg'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  applicationDatabaseUrl,
  connect,
  resetToMigrated,
  testIdentityHeader,
} from '../database/test-database.js'
import { dayInGermany } from '../today.js'
import { ApiModule } from './api.module.js'
import { as, testIdentities } from './test-identity.js'

/**
 * The view of costs (#660, section 4.16 of the concept): switched off as
 * shipped, then own work by the rate of the trade, material by the price,
 * the work of others from the amount at a work order and the flat rate of a
 * contract spread over what it covers, in the areas of whoever reads it,
 * and never a figure per person.
 */

const small = newId<'tenant'>() as TenantId
const today = dayInGermany()
// Six months: this one and the five before, as the view names months.
const from = addMonths(`${today.slice(0, 7)}-01`, -5).slice(0, 7)
const to = today.slice(0, 7)

const people: Readonly<Record<string, RoleKey>> = {
  'u-lead': 'management',
  // Reads the figures and, without the default of all areas, sees the north only.
  'u-north-lead': 'technical_management',
  'u-tech': 'technician',
}

let admin: Pool
let database: Database
let app: INestApplication
let area: { north: string; south: string }
let north = { property: '', building: '', elevator: '', meter: '' }
let south = { property: '', building: '' }

function http() {
  return request(app.getHttpServer())
}

function by(userId: keyof typeof people & string): string {
  return as(small, userId, people[userId] as RoleKey)
}

function view(userId: keyof typeof people & string) {
  return http().get(`/reports/costs?from=${from}&to=${to}`).set(testIdentityHeader, by(userId))
}

/** A work order at a place, ended as done today unless it stays open. */
async function order(fields: {
  readonly assetId?: string
  readonly buildingId?: string
  readonly minutes?: number
  readonly contractorAmount?: number
  readonly open?: boolean
}): Promise<string> {
  const contractor = fields.contractorAmount !== undefined
  const { rows } = await admin.query<{ id: string }>(
    `insert into activities (tenant_id, property_id, area_id, building_id, asset_id, kind, title, status, due_on,
                             performer, performer_user_id, contractor_id)
     values ($1, $2, $3, $4, $5, 'work_order', 'Auftrag', 'open', $6, $7::duty_performer, $8,
             case when $7::text = 'contractor' then (select id from contractors where tenant_id = $1 limit 1) end)
     returning id`,
    [
      small,
      north.property,
      area.north,
      fields.assetId === undefined ? (fields.buildingId ?? north.building) : null,
      fields.assetId ?? null,
      today,
      contractor ? 'contractor' : 'own_staff',
      contractor ? null : 'u-tech',
    ],
  )
  const id = rows[0]?.id ?? ''

  await admin.query(
    `insert into work_orders (tenant_id, property_id, area_id, activity_id, kind, duration_minutes,
                              contractor_amount_cents)
     values ($1, $2, $3, $4, 'fault', $5, $6)`,
    [
      small,
      north.property,
      area.north,
      id,
      fields.minutes ?? null,
      fields.contractorAmount ?? null,
    ],
  )

  if (fields.open !== true) {
    await admin.query(`update activities set status = 'done' where id = $1`, [id])
  }

  return id
}

beforeAll(async () => {
  admin = await connect()
  await resetToMigrated()
  await admin.query('insert into tenants (id, name) values ($1, $2)', [small, 'Wohnbau Nord eG'])

  for (const role of shippedRoles) {
    await admin.query(
      `insert into tenant_roles (tenant_id, key, label, rights, leads, second_factor)
       values ($1, $2, $3, $4, $5, $6)`,
      [small, role.key, role.label, [...role.rights], role.leads, role.secondFactor],
    )
  }

  const { rows: areas } = await admin.query<{ id: string; name: string }>(
    `insert into areas (tenant_id, name) values ($1, 'Nord'), ($1, 'Süd') returning id, name`,
    [small],
  )

  area = {
    north: areas.find((row) => row.name === 'Nord')?.id ?? '',
    south: areas.find((row) => row.name === 'Süd')?.id ?? '',
  }

  for (const [userId, role] of Object.entries(people)) {
    await admin.query('insert into auth_users (id, name, email) values ($1, $2, $3)', [
      userId,
      userId === 'u-tech' ? 'Tobias Wendt' : userId,
      `${userId}@beispiel.example`,
    ])
    await admin.query('insert into memberships (tenant_id, user_id, roles) values ($1, $2, $3)', [
      small,
      userId,
      [role],
    ])
  }

  await admin.query(
    `insert into member_all_areas (tenant_id, user_id) values ($1, 'u-lead') on conflict do nothing`,
    [small],
  )
  await admin.query(`delete from member_all_areas where user_id = 'u-north-lead'`)
  await admin.query(
    `insert into member_areas (tenant_id, user_id, area_id)
     values ($1, 'u-north-lead', $2), ($1, 'u-tech', $2)`,
    [small, area.north],
  )

  const placeIn = async (areaId: string, name: string, building: string, center: string | null) => {
    const { rows: properties } = await admin.query<{ id: string }>(
      `insert into properties (tenant_id, area_id, name, street, postal_code, city, federal_state)
       values ($1, $2, $3, 'Hauptstraße 1', '68535', 'Edingen-Neckarhausen', 'DE-BW') returning id`,
      [small, areaId, name],
    )
    const { rows: buildings } = await admin.query<{ id: string }>(
      `insert into buildings (tenant_id, property_id, area_id, name, kinds, cost_center)
       values ($1, $2, $3, $4, '{school}', $5) returning id`,
      [small, properties[0]?.id, areaId, building, center],
    )

    return { property: properties[0]?.id ?? '', building: buildings[0]?.id ?? '' }
  }

  const northPlace = await placeIn(area.north, 'Schulzentrum', 'Haus A', 'KST 4100')

  south = await placeIn(area.south, 'Bürgerhaus', 'Saal', null)

  const asset = async (kind: string, name: string) =>
    (
      await admin.query<{ id: string }>(
        `insert into assets (tenant_id, property_id, area_id, building_id, kind, name)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [small, northPlace.property, area.north, northPlace.building, kind, name],
      )
    ).rows[0]?.id ?? ''

  north = {
    ...northPlace,
    elevator: await asset('probe.elevator', 'Aufzug Haus A'),
    meter: await asset('probe.water_meter', 'Wasserzähler Haus A'),
  }

  await admin.query(`insert into contractors (tenant_id, name) values ($1, 'Aufzugsdienst Nord')`, [
    small,
  ])
  await admin.query(`insert into stores (tenant_id, name) values ($1, 'Lager Nord')`, [small])
  await admin.query(
    `insert into articles (tenant_id, number, designation, unit, price_cents)
     values ($1, 'ART-1', 'Tragseil', 'piece', 1999)`,
    [small],
  )

  database = Database.connect(applicationDatabaseUrl())

  const module = await Test.createTestingModule({
    imports: [
      ApiModule.create(database, testIdentities, {
        catalogue: catalogueOf(probeCatalogueBundle),
        trustedOrigins: ['https://haustechnik.example'],
      }),
    ],
  }).compile()

  app = module.createNestApplication()
  await app.init()
})

afterAll(async () => {
  await app.close()
  await database.close()
  await admin.end()
})

describe('the view of costs (#660)', () => {
  it('is switched off as shipped and shows no costs, and only the settings switch it on', async () => {
    expect(
      (await http().get('/costs').set(testIdentityHeader, by('u-tech')).expect(200)).body,
    ).toEqual({ enabled: false })
    await view('u-lead').expect(404)
    // Switched on, it needs a rate; and only whoever changes the settings switches it.
    await http()
      .put('/settings/costs')
      .set(testIdentityHeader, by('u-lead'))
      .send({ enabled: true })
      .expect(400)
    await http()
      .put('/settings/costs')
      .set(testIdentityHeader, by('u-north-lead'))
      .send({ enabled: true, standardRateCents: 6000 })
      .expect(403)
    await http()
      .put('/settings/costs')
      .set(testIdentityHeader, by('u-lead'))
      .send({ enabled: true, standardRateCents: 6000, tradeRatesCents: { '460': 7200 } })
      .expect(200)
    expect(
      (await http().get('/costs').set(testIdentityHeader, by('u-tech')).expect(200)).body,
    ).toEqual({ enabled: true })
  })

  it('sums own work by the rate of its trade, material by the price, and the work of others from orders and contracts', async () => {
    const elevatorOrder = await order({ assetId: north.elevator, minutes: 90 })

    await order({ buildingId: north.building, minutes: 60 })
    // Still open: nothing of it counts yet.
    await order({ assetId: north.elevator, minutes: 600, open: true })
    // Closed as not performed: its time is no work done.
    const closed = await order({ assetId: north.elevator, minutes: 300, open: true })

    await admin.query(
      `update activities set status = 'not_performed', closing_reason = 'Anlage stillgelegt' where id = $1`,
      [closed],
    )
    const meterOrder = await order({ assetId: north.meter, contractorAmount: 25_000 })
    const take = (activityId: string, milli: number) =>
      admin.query(
        `insert into work_order_materials (tenant_id, property_id, area_id, activity_id, activity_kind, store_id,
                                           article_id, quantity_milli, taken_at, taken_by)
         select $1, $2, $3, $4, 'work_order', s.id, r.id, $5, now(), 'u-tech'
           from stores s, articles r where s.tenant_id = $1 and r.tenant_id = $1`,
        [small, north.property, area.north, activityId, milli],
      )

    await take(elevatorOrder, 2000)
    // Material from a store counts also at the order of a contractor.
    await take(meterOrder, 1000)
    // The elevator counts under a cost centre of its own.
    await admin.query(`update assets set cost_center = 'KST 4210' where id = $1`, [north.elevator])

    const { rows: contracts } = await admin.query<{ id: string }>(
      `insert into contracts (tenant_id, contractor_id, title, starts_on, annual_flat_cents)
       select $1, id, 'Wartung Aufzug', '2020-01-01', 120000 from contractors where tenant_id = $1
       returning id`,
      [small],
    )

    await admin.query(
      `insert into contract_items (tenant_id, contract_id, property_id, area_id, building_id, asset_id)
       values ($1, $2, $3, $4, null, $5), ($1, $2, $3, $4, $6, null), ($1, $2, $7, $8, $9, null)`,
      [
        small,
        contracts[0]?.id,
        north.property,
        area.north,
        north.elevator,
        north.building,
        south.property,
        area.south,
        south.building,
      ],
    )

    const all = (await view('u-lead').expect(200)).body as CostView
    const house = all.buildings.find((row) => row.label === 'Haus A')

    // 90 minutes at 72 € for KG 460, 60 minutes at the standard of 60 €.
    expect(house?.sums).toEqual({
      own: 10_800 + 6000,
      material: 3998 + 1999,
      orders: 25_000,
      // 1.200 € a year for six months over three places, two of them in Haus A.
      contracts: 40_000,
      total: 16_800 + 5997 + 25_000 + 40_000,
    })
    // The elevator under its own cost centre, the rest of Haus A under the
    // building's, the hall in the south under none.
    expect(all.centers.map((row) => [row.id, row.sums.total])).toEqual([
      ['KST 4100', 6000 + 20_000 + 25_000 + 1999],
      ['KST 4210', 10_800 + 3998 + 20_000],
      [null, 20_000],
    ])
    expect(house?.costCenter).toBe('KST 4100')
    expect(all.buildings.find((row) => row.label === 'Saal')?.sums.contracts).toBe(20_000)
    expect(all.trades.map((row) => [row.id, row.sums.total])).toEqual(
      expect.arrayContaining([
        ['410', 25_000 + 1999],
        ['460', 10_800 + 3998 + 20_000],
        [null, 6000 + 20_000 + 20_000],
      ]),
    )
    expect(all.assets[0]).toMatchObject({ label: 'Aufzug Haus A', place: 'Haus A' })
    expect(all.total.total).toBe(16_800 + 5997 + 25_000 + 60_000)

    // In the areas of the reader: the share of the south is not theirs, the
    // others stay as large as they are.
    const mine = (await view('u-north-lead').expect(200)).body as CostView

    expect(mine.buildings.map((row) => row.label)).toEqual(['Haus A'])
    expect(mine.buildings[0]?.sums.contracts).toBe(40_000)
  })

  it('names nobody: no person in the view or its table', async () => {
    const answer = (await view('u-lead').expect(200)).text
    const table = await http()
      .get(`/reports/costs/table?from=${from}&to=${to}&format=csv`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(200)

    for (const text of [answer, table.text]) {
      expect(text).not.toContain('u-tech')
      expect(text).not.toContain('Tobias Wendt')
    }

    expect(table.text).toContain('Kostenstelle')
    expect(table.text).toContain('KST 4100')
  })

  it('takes an amount only at a work order a contractor performs, from whoever plans activities', async () => {
    const theirs = await order({ assetId: north.meter, contractorAmount: 0, open: true })
    const ours = await order({ assetId: north.meter, minutes: 30, open: true })
    const amount = (id: string, userId: keyof typeof people & string, cents: unknown) =>
      http()
        .put(`/work-orders/${id}/contractor-amount`)
        .set(testIdentityHeader, by(userId))
        .send({ contractorAmountCents: cents })

    await amount(theirs, 'u-lead', 12_345).expect(200)
    expect(
      (
        await admin.query(
          `select contractor_amount_cents from work_orders where activity_id = $1`,
          [theirs],
        )
      ).rows[0],
    ).toEqual({ contractor_amount_cents: 12_345 })
    await amount(ours, 'u-lead', 12_345).expect(409)
    await amount(theirs, 'u-lead', -1).expect(400)
    await amount(theirs, 'u-tech', 1).expect(403)
    await amount(theirs, 'u-lead', null).expect(200)

    // The bill of a firm often comes after the work order is closed.
    const closed = await order({ assetId: north.meter, contractorAmount: 0 })

    await amount(closed, 'u-lead', 98_000).expect(200)
  })

  it('keeps the cost centre of a building and an asset and the flat rate of a contract from the start (#660)', async () => {
    const lead = (method: 'post' | 'patch', path: string, body: object) =>
      http()[method](path).set(testIdentityHeader, by('u-lead')).send(body)
    const building = (
      await lead('post', `/properties/${north.property}/buildings`, {
        name: 'Haus B',
        kinds: ['school'],
        costCenter: 'KST 4200',
      }).expect(201)
    ).body as { id: string; costCenter: string | null }

    expect(building.costCenter).toBe('KST 4200')

    const asset = (
      await lead('post', `/buildings/${building.id}/assets`, {
        kind: 'probe.elevator',
        name: 'Aufzug Haus B',
        costCenter: 'KST 4210',
      }).expect(201)
    ).body as { id: string; costCenter: string | null }

    expect(asset.costCenter).toBe('KST 4210')

    const contract = (
      await http()
        .post('/contracts')
        .set(testIdentityHeader, by('u-lead'))
        .send({
          contractorId: (
            await admin.query<{ id: string }>(
              'select id from contractors where tenant_id = $1 limit 1',
              [small],
            )
          ).rows[0]?.id,
          title: 'Wartung Haus B',
          startsOn: '2026-01-01',
          annualFlatCents: 360_000,
        })
        .expect(201)
    ).body as { id: string; annualFlatCents: number | null }

    expect(contract.annualFlatCents).toBe(360_000)
    await lead('patch', `/buildings/${building.id}`, { costCenter: null }).expect(200)
    expect(
      (await admin.query('select cost_center from buildings where id = $1', [building.id])).rows[0],
    ).toEqual({ cost_center: null })
  })

  it('hands the cost centre of an asset on to the one that takes its place (#660)', async () => {
    const lead = by('u-lead')
    const { rows } = await admin.query<{ id: string }>(
      `insert into assets (tenant_id, property_id, area_id, building_id, kind, name, cost_center)
       values ($1, $2, $3, $4, 'probe.elevator', 'Aufzug alt', 'KST 4300') returning id`,
      [small, north.property, area.north, north.building],
    )
    const made = (
      await http()
        .post(`/assets/${rows[0]?.id ?? ''}/exchange`)
        .set(testIdentityHeader, lead)
        .send({ on: today, asset: { kind: 'probe.elevator', name: 'Aufzug neu' } })
        .expect(201)
    ).body as { costCenter: string | null }

    expect(made.costCenter).toBe('KST 4300')
  })

  it('names nothing for a place that is no id, as the other figures (#660)', async () => {
    const answer = (
      await http()
        .get(`/reports/costs?from=${from}&to=${to}&buildingId=nonsense`)
        .set(testIdentityHeader, by('u-lead'))
        .expect(200)
    ).body as CostView

    expect(answer.buildings).toEqual([])
    expect(answer.total.total).toBe(0)
  })

  it('keeps every rate when it is switched off with the switch alone (#660)', async () => {
    const put = (body: object) =>
      http().put('/settings/costs').set(testIdentityHeader, by('u-lead')).send(body).expect(200)

    await put({ enabled: true, standardRateCents: 6000, tradeRatesCents: { '460': 7200 } })
    await put({ enabled: false })
    expect(
      (await http().get('/settings/costs').set(testIdentityHeader, by('u-lead')).expect(200)).body,
    ).toEqual({ enabled: false, standardRateCents: 6000, tradeRatesCents: { '460': 7200 } })
    await put({ enabled: true })
  })

  it('gives an item of a contract the same cents whatever the filter, the rest of the rounding included (#660)', async () => {
    const { rows: firms } = await admin.query<{ id: string }>(
      'select id from contractors where tenant_id = $1 limit 1',
      [small],
    )
    const { rows: made } = await admin.query<{ id: string }>(
      `insert into contracts (tenant_id, contractor_id, title, starts_on, annual_flat_cents)
       values ($1, $2, 'Drei Orte', '2020-01-01', 1200) returning id`,
      [small, firms[0]?.id],
    )
    const { rows: houses } = await admin.query<{ id: string }>(
      `insert into buildings (tenant_id, property_id, area_id, name, kinds)
       values ($1, $2, $3, 'Rest 1', '{school}'), ($1, $2, $3, 'Rest 2', '{school}'),
              ($1, $2, $3, 'Rest 3', '{school}') returning id`,
      [small, north.property, area.north],
    )

    for (const house of houses) {
      await admin.query(
        `insert into contract_items (tenant_id, contract_id, property_id, area_id, building_id)
         values ($1, $2, $3, $4, $5)`,
        [small, made[0]?.id, north.property, area.north, house.id],
      )
    }

    // A month of 1.200 € a year over three places: 100 cents in thirds.
    const month = `${today.slice(0, 7)}`
    const ofBuilding = async (id?: string) =>
      (
        (
          await http()
            .get(
              `/reports/costs?from=${month}&to=${month}${id === undefined ? '' : `&buildingId=${id}`}`,
            )
            .set(testIdentityHeader, by('u-lead'))
            .expect(200)
        ).body as CostView
      ).buildings
        .filter((row) => row.label.startsWith('Rest '))
        .map((row) => [row.label, row.sums.contracts])
    const whole = await ofBuilding()
    const each = [] as unknown[][]

    for (const house of houses) {
      each.push(...(await ofBuilding(house.id)))
    }

    expect(whole.reduce((sum, [, cents]) => sum + Number(cents), 0)).toBe(100)
    expect([...each].sort()).toEqual([...whole].sort())
  })

  it('names no asset to whoever reads the figures but not the assets (section 7, #660)', async () => {
    // A role of the operator's own with the figures and without the assets.
    const figuresOnly = JSON.stringify({
      userId: 'u-lead',
      tenantId: small,
      roles: ['management'],
      rights: ['report.read'],
    })
    const answer = (
      await http()
        .get(`/reports/costs?from=${from}&to=${to}`)
        .set(testIdentityHeader, figuresOnly)
        .expect(200)
    ).body as CostView
    const table = await http()
      .get(`/reports/costs/table?from=${from}&to=${to}&format=csv`)
      .set(testIdentityHeader, figuresOnly)
      .expect(200)

    expect(answer.assets).toEqual([])
    expect(answer.buildings.length).toBeGreaterThan(0)
    expect(table.text).not.toContain('Aufzug Haus A')
    // With the assets, they are there.
    expect(((await view('u-lead').expect(200)).body as CostView).assets.length).toBeGreaterThan(0)
  })
})

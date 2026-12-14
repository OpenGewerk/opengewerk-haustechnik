import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  catalogueOf,
  rightsOfRoles,
  type RoleKey,
  shippedRoles,
  type TenantId,
} from '@opengewerk/haustechnik-domain'
import { Database, newId, SecretKey } from '@opengewerk/platform-server'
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
import { asTheDeadlineRun } from '../database/every-area.js'
import { removeAfterRetention } from '../retention/removal.js'
import { ApiModule } from './api.module.js'
import { as, onDevice, testIdentities } from './test-identity.js'

/**
 * The ways into a property and its rooms (#654): what each opens and a hint
 * for whoever sees the codes, the code sealed and shown only on request with
 * a trace, on a device only while its person has open work at the property,
 * and every trace gone a year later.
 */

const small = newId<'tenant'>() as TenantId
const other = newId<'tenant'>() as TenantId
const code = '4712-geheim'

const people: Readonly<Record<string, RoleKey>> = {
  'u-lead': 'management',
  'u-duties': 'technical_management',
  'u-site': 'site_management',
  'u-tech': 'technician',
  'u-south': 'technician',
  'u-house': 'site_management',
  'u-own': 'caretaker' as RoleKey,
  'u-report': 'reporter',
}

let admin: Pool
let database: Database
let app: INestApplication
let area: { north: string; south: string }

function http() {
  return request(app.getHttpServer())
}

function by(userId: keyof typeof people & string, tenantId: TenantId = small): string {
  return as(tenantId, userId, people[userId] as RoleKey)
}

/** A property in an area, with a room in it, past the application. */
async function propertyIn(areaId: string, tenantId: TenantId = small) {
  const property = newId<'property'>()
  const building = newId<'building'>()
  const floor = newId<'floor'>()
  const room = newId<'room'>()

  await admin.query(
    `insert into properties (id, tenant_id, area_id, name, street, postal_code, city, federal_state)
     values ($1, $2, $3, $4, 'Hauptstraße 1', '68535', 'Edingen-Neckarhausen', 'DE-BW')`,
    [property, tenantId, areaId, `Schule ${property.slice(-6)}`],
  )
  await admin.query(
    `insert into buildings (id, tenant_id, property_id, area_id, name, kinds)
     values ($1, $2, $3, $4, 'Schulhaus', '{school}')`,
    [building, tenantId, property, areaId],
  )
  await admin.query(
    `insert into floors (id, tenant_id, building_id, property_id, area_id, name, level)
     values ($1, $2, $3, $4, $5, 'Erdgeschoss', 0)`,
    [floor, tenantId, building, property, areaId],
  )
  await admin.query(
    `insert into rooms (id, tenant_id, floor_id, building_id, property_id, area_id, name)
     values ($1, $2, $3, $4, $5, $6, 'Serverraum E.07')`,
    [room, tenantId, floor, building, property, areaId],
  )

  return { property, room }
}

/** Open work of a person at a property. */
async function workAt(property: string, userId: string, status = 'open'): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into activities (tenant_id, property_id, area_id, kind, title, status, performer, performer_user_id)
     select tenant_id, id, area_id, 'maintenance', 'Wartung Brandmeldeanlage', $2, 'own_staff', $3
       from properties where id = $1
     returning id`,
    [property, status, userId],
  )

  return rows[0]?.id ?? ''
}

function added(property: string, body: object, header = by('u-site')) {
  return http().post(`/properties/${property}/accesses`).set(testIdentityHeader, header).send(body)
}

function revealed(property: string, access: string, header = by('u-tech')) {
  return http()
    .post(`/properties/${property}/accesses/${access}/reveal`)
    .set(testIdentityHeader, header)
}

/** The rows of the ways in a device of the person gets, page by page. */
async function pulledAccesses(
  userId: keyof typeof people & string,
  deviceId = 'phone',
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  let since = 0

  for (;;) {
    const answer = await http()
      .get(`/sync?since=${String(since)}`)
      .set(testIdentityHeader, onDevice(by(userId), deviceId))
      .expect(200)
    const body = answer.body as {
      readonly changes: readonly {
        readonly entity: string
        readonly rows: Record<string, unknown>[]
      }[]
      readonly cursor: number
      readonly hasMore: boolean
    }

    for (const change of body.changes) {
      if (change.entity === 'place_accesses') {
        rows.push(...change.rows)
      }
    }

    if (!body.hasMore) {
      return rows
    }

    since = body.cursor
  }
}

/** A showing written on a device, through the outbox. */
function shownOnDevice(
  userId: keyof typeof people & string,
  access: string,
  valueSetAt: unknown,
  deviceId = 'phone',
  revealedAt = new Date().toISOString(),
  somebody = by(userId),
) {
  return http()
    .post('/sync')
    .set(testIdentityHeader, onDevice(somebody, deviceId))
    .send({
      deviceId,
      operations: [
        {
          id: newId<'operation'>(),
          entity: 'place_access_reveals',
          recordId: newId<'place-access-reveal'>(),
          kind: 'create',
          baseVersion: null,
          patches: [
            { field: 'accessId', from: null, to: access },
            { field: 'revealedAt', from: null, to: revealedAt },
            { field: 'valueSetAt', from: null, to: valueSetAt },
          ],
          recordedAt: new Date().toISOString(),
        },
      ],
    })
}

/** Writes past the locks that keep a trace as written, as a restore would hold it. */
async function pastTheLocks(statement: string, values: unknown[]): Promise<void> {
  const client = await admin.connect()

  try {
    await client.query('begin')
    await client.query('set local session_replication_role = replica')
    await client.query(statement, values)
    await client.query('commit')
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

/** What the exchange says the rows of a device are narrowed to. */
async function narrowedFor(
  userId: keyof typeof people & string,
  deviceId = 'phone',
): Promise<Readonly<Record<string, string>>> {
  let since = 0

  for (;;) {
    const answer = await http()
      .get(`/sync?since=${String(since)}`)
      .set(testIdentityHeader, onDevice(by(userId), deviceId))
      .expect(200)
    const body = answer.body as {
      readonly cursor: number
      readonly hasMore: boolean
      readonly narrowed: Readonly<Record<string, string>>
    }

    if (!body.hasMore) {
      return body.narrowed
    }

    since = body.cursor
  }
}

async function revealsOf(
  access: string,
): Promise<{ user_id: string; value_set_at: Date | null }[]> {
  const { rows } = await admin.query<{ user_id: string; value_set_at: Date | null }>(
    'select user_id, value_set_at from place_access_reveals where access_id = $1 order by created_at',
    [access],
  )

  return rows
}

beforeAll(async () => {
  admin = await connect()
  await resetToMigrated()

  for (const [tenantId, name] of [
    [small, 'Wohnbau Nord eG'],
    [other, 'Gebäudeverwaltung Süd'],
  ] as const) {
    await admin.query('insert into tenants (id, name) values ($1, $2)', [tenantId, name])

    for (const role of shippedRoles) {
      await admin.query(
        `insert into tenant_roles (tenant_id, key, label, rights, leads, second_factor)
         values ($1, $2, $3, $4, $5, $6)`,
        [tenantId, role.key, role.label, [...role.rights], role.leads, role.secondFactor],
      )
    }

    // A role of the operator's own that keeps the places in its areas.
    await admin.query(
      `insert into tenant_roles (tenant_id, key, label, rights, leads, second_factor)
       values ($1, 'caretaker', 'Hausmeisterei', $2, false, false)`,
      [tenantId, ['location.read', 'location.write', 'code.reveal']],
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
    await admin.query('insert into auth_users (id, name, email) values ($1, $1, $2)', [
      userId,
      `${userId}@beispiel.example`,
    ])

    for (const tenantId of [small, other]) {
      await admin.query('insert into memberships (tenant_id, user_id, roles) values ($1, $2, $3)', [
        tenantId,
        userId,
        [role],
      ])
    }
  }

  // The Haustechnik of the north and of the south; the others see every area.
  for (const tenantId of [small, other]) {
    await admin.query(
      `insert into member_all_areas (tenant_id, user_id)
       values ($1, 'u-lead'), ($1, 'u-duties'), ($1, 'u-site') on conflict do nothing`,
      [tenantId],
    )
  }
  await admin.query(
    `insert into member_areas (tenant_id, user_id, area_id)
     values ($1, 'u-tech', $2), ($1, 'u-south', $3), ($1, 'u-house', $3), ($1, 'u-own', $2)`,
    [small, area.north, area.south],
  )

  database = Database.connect(applicationDatabaseUrl())

  const module = await Test.createTestingModule({
    imports: [
      ApiModule.create(database, testIdentities, {
        catalogue: catalogueOf(probeCatalogueBundle),
        sealing: SecretKey.from('a test secret for the codes, long enough to seal'),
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

describe('a way into a place (#654)', () => {
  it('is kept with its code sealed, which no list and no log holds', async () => {
    const { property } = await propertyIn(area.north)
    const made = await added(property, {
      designation: 'Schlüsseltresor Hof',
      hint: 'Links neben dem Hoftor.',
      value: code,
    }).expect(201)
    const access = made.body as { id: string; valueSetAt: string | null }

    expect(access.valueSetAt).not.toBeNull()
    expect(JSON.stringify(made.body)).not.toContain(code)

    const listed = await http()
      .get(`/properties/${property}/accesses`)
      .set(testIdentityHeader, by('u-tech'))
      .expect(200)

    expect(listed.body).toEqual([
      expect.objectContaining({
        id: access.id,
        designation: 'Schlüsseltresor Hof',
        hint: 'Links neben dem Hoftor.',
        roomId: null,
      }),
    ])
    expect(JSON.stringify(listed.body)).not.toContain(code)

    const { rows: logged } = await admin.query<{ content: string }>(
      `select coalesce(old_value::text, '') || coalesce(new_value::text, '') as content
         from audit_entries where table_name in ('place_accesses', 'secrets')`,
    )

    expect(logged.length).toBeGreaterThan(0)
    expect(logged.map((row) => row.content).join('')).not.toContain(code)
  })

  it('is seen by all four roles and kept only from the Objektleitung on', async () => {
    const { property } = await propertyIn(area.north)

    for (const userId of ['u-lead', 'u-duties', 'u-site', 'u-tech'] as const) {
      await http()
        .get(`/properties/${property}/accesses`)
        .set(testIdentityHeader, by(userId))
        .expect(200)
    }

    await http()
      .get(`/properties/${property}/accesses`)
      .set(testIdentityHeader, by('u-report'))
      .expect(403)
    await added(property, { designation: 'Tor' }, by('u-tech')).expect(403)

    const access = (await added(property, { designation: 'Tor', value: code }).expect(201))
      .body as {
      id: string
    }

    await http()
      .patch(`/properties/${property}/accesses/${access.id}`)
      .set(testIdentityHeader, by('u-tech'))
      .send({ hint: 'Hinten' })
      .expect(403)
    await http()
      .delete(`/properties/${property}/accesses/${access.id}`)
      .set(testIdentityHeader, by('u-tech'))
      .expect(403)
    await revealed(property, access.id, by('u-report')).expect(403)
  })

  it('shows its code on request and keeps who saw it, when, and which code', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Alarmanlage', value: code }).expect(201))
      .body as { id: string; valueSetAt: string }

    expect(await revealsOf(access.id)).toEqual([])

    const shown = await revealed(property, access.id).expect(201)

    expect(shown.body).toEqual({ state: 'readable', value: code, valueSetAt: access.valueSetAt })
    expect(await revealsOf(access.id)).toEqual([
      { user_id: 'u-tech', value_set_at: new Date(access.valueSetAt) },
    ])
  })

  it('names who saw its code from the request, whatever a write names', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string; valueSetAt: string }

    await database.forTenant({ tenantId: small, userId: 'u-tech' }, (tx) =>
      tx.execute(sql`insert into place_access_reveals (tenant_id, access_id, property_id, area_id, user_id, revealed_at)
        select tenant_id, id, property_id, area_id, 'u-site', now() from place_accesses where id = ${access.id}`),
    )

    expect((await revealsOf(access.id)).map((row) => row.user_id)).toEqual(['u-tech'])
  })

  it('is out of reach outside the own areas and of another operator', async () => {
    const { property } = await propertyIn(area.south)
    const access = (await added(property, { designation: 'Tor', value: code }).expect(201))
      .body as {
      id: string
    }

    await http()
      .get(`/properties/${property}/accesses`)
      .set(testIdentityHeader, by('u-tech'))
      .expect(404)
    await revealed(property, access.id).expect(404)
    await revealed(property, access.id, by('u-lead', other)).expect(404)
    expect(await revealsOf(access.id)).toEqual([])
  })

  it('is kept only by whoever holds the area of its property, a way into a room as well (#309)', async () => {
    // A property in the north with a building of its own in the south.
    const { property } = await propertyIn(area.north)
    const building = newId<'building'>()
    const floor = newId<'floor'>()
    const room = newId<'room'>()

    await admin.query(
      `insert into buildings (id, tenant_id, property_id, area_id, own_area_id, name, kinds)
       values ($1, $2, $3, $4, $4, 'Turnhalle', '{school}')`,
      [building, small, property, area.south],
    )
    await admin.query(
      `insert into floors (id, tenant_id, building_id, property_id, area_id, name, level)
       values ($1, $2, $3, $4, $5, 'Erdgeschoss', 0)`,
      [floor, small, building, property, area.south],
    )
    await admin.query(
      `insert into rooms (id, tenant_id, floor_id, building_id, property_id, area_id, name)
       values ($1, $2, $3, $4, $5, $6, 'Geräteraum')`,
      [room, small, floor, building, property, area.south],
    )

    await http()
      .get(`/properties/${property}/accesses`)
      .set(testIdentityHeader, by('u-house'))
      .expect(200)
    await added(property, { designation: 'Geräteraum', roomId: room }, by('u-house')).expect(403)

    const access = (await added(property, { designation: 'Geräteraum', roomId: room }).expect(201))
      .body as { id: string; areaId: string }

    expect(access.areaId).toBe(area.south)
    await http()
      .patch(`/properties/${property}/accesses/${access.id}`)
      .set(testIdentityHeader, by('u-house'))
      .send({ hint: 'Hinten' })
      .expect(403)
    await http()
      .delete(`/properties/${property}/accesses/${access.id}`)
      .set(testIdentityHeader, by('u-house'))
      .expect(403)
  })

  it('answers a change that leaves nothing to write with the way in as it stands', async () => {
    const { property, room } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tor', roomId: room }).expect(201))
      .body as { id: string }

    // Somebody moved it into this room first.
    const answer = await http()
      .patch(`/properties/${property}/accesses/${access.id}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ roomId: room })
      .expect(200)

    expect(answer.body).toMatchObject({ id: access.id, roomId: room })
  })

  it('forgets the code of a room in an area of its own when somebody without that area removes the property, and marks what hangs below it there', async () => {
    const { property } = await propertyIn(area.north)
    const building = newId<'building'>()
    const floor = newId<'floor'>()
    const room = newId<'room'>()

    await admin.query(
      `insert into buildings (id, tenant_id, property_id, area_id, own_area_id, name, kinds)
       values ($1, $2, $3, $4, $4, 'Turnhalle', '{school}')`,
      [building, small, property, area.south],
    )
    await admin.query(
      `insert into floors (id, tenant_id, building_id, property_id, area_id, name, level)
       values ($1, $2, $3, $4, $5, 'Erdgeschoss', 0)`,
      [floor, small, building, property, area.south],
    )
    await admin.query(
      `insert into rooms (id, tenant_id, floor_id, building_id, property_id, area_id, name)
       values ($1, $2, $3, $4, $5, $6, 'Geräteraum')`,
      [room, small, floor, building, property, area.south],
    )

    const access = (
      await added(property, { designation: 'Geräteraum', roomId: room, value: code }).expect(201)
    ).body as { id: string }
    const asset = newId<'asset'>()

    await admin.query(
      `insert into assets (id, tenant_id, property_id, area_id, building_id, room_id, kind, number, name)
       values ($1, $2, $3, $4, $5, $6, 'probe.elevator', 'A-701', 'Aufzug')`,
      [asset, small, property, area.south, building, room],
    )

    // Removed by a role of the operator's own that keeps the places of the
    // north and does not see the south.
    await http()
      .delete(`/properties/${property}`)
      .set(
        testIdentityHeader,
        JSON.stringify({
          userId: 'u-own',
          tenantId: small,
          roles: ['caretaker'],
          rights: ['location.read', 'location.write', 'code.reveal'],
        }),
      )
      .expect(200)

    const { rows } = await admin.query<{ deleted: boolean }>(
      'select deleted_at is not null as deleted from place_accesses where id = $1',
      [access.id],
    )

    expect(rows).toEqual([{ deleted: true }])
    // And the places and the asset below it with it, in that area as well (#701).
    const below = await admin.query<{ what: string; deleted: boolean }>(
      `select 'building' as what, deleted_at is not null as deleted from buildings where id = $1
       union all select 'floor', deleted_at is not null from floors where id = $2
       union all select 'room', deleted_at is not null from rooms where id = $3
       union all select 'asset', deleted_at is not null from assets where id = $4`,
      [building, floor, room, asset],
    )

    expect(below.rows).toEqual([
      { what: 'building', deleted: true },
      { what: 'floor', deleted: true },
      { what: 'room', deleted: true },
      { what: 'asset', deleted: true },
    ])
    expect(
      (
        await admin.query(
          "select 1 from secrets where purpose = 'place_access' and record_id = $1",
          [access.id],
        )
      ).rowCount,
    ).toBe(0)
    await revealed(property, access.id, by('u-south')).expect(404)
  })

  it('takes the area of its room, and a room of another property is refused', async () => {
    const north = await propertyIn(area.north)
    const south = await propertyIn(area.south)

    const access = (
      await added(north.property, { designation: 'Serverraum', roomId: north.room }).expect(201)
    ).body as { areaId: string; roomId: string }

    expect(access).toMatchObject({ areaId: area.north, roomId: north.room })
    await added(north.property, { designation: 'Serverraum', roomId: south.room }).expect(400)
  })

  it('moves the moment of its code with every new code, also past a clock ahead', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tor', value: 'alt-1' }).expect(201))
      .body as { id: string }
    const ahead = new Date(Date.now() + 3_600_000)

    await admin.query('update place_accesses set value_set_at = $2 where id = $1', [
      access.id,
      ahead,
    ])

    const changed = await http()
      .patch(`/properties/${property}/accesses/${access.id}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ value: 'neu-2' })
      .expect(200)

    expect(new Date(String(changed.body.valueSetAt)).getTime()).toBe(ahead.getTime() + 1)
    expect((await revealed(property, access.id).expect(201)).body).toMatchObject({
      state: 'readable',
      value: 'neu-2',
    })
  })

  it('forgets its code the moment it is removed, and with its property', async () => {
    const first = await propertyIn(area.north)
    const second = await propertyIn(area.north)
    const removed = (await added(first.property, { designation: 'Tor', value: code }).expect(201))
      .body as { id: string }
    const withProperty = (
      await added(second.property, { designation: 'Tor', value: code }).expect(201)
    ).body as { id: string }
    const sealedOf = async (id: string) =>
      (
        await admin.query(
          "select 1 from secrets where purpose = 'place_access' and record_id = $1",
          [id],
        )
      ).rowCount

    expect(await sealedOf(removed.id)).toBe(1)

    await http()
      .delete(`/properties/${first.property}/accesses/${removed.id}`)
      .set(testIdentityHeader, by('u-site'))
      .expect(200)
    expect(await sealedOf(removed.id)).toBe(0)

    await admin.query('update properties set deleted_at = now() where id = $1', [second.property])
    expect(await sealedOf(withProperty.id)).toBe(0)

    const { rows } = await admin.query<{ deleted: boolean; value_set_at: Date | null }>(
      'select deleted_at is not null as deleted, value_set_at from place_accesses where id = $1',
      [withProperty.id],
    )

    expect(rows).toEqual([{ deleted: true, value_set_at: null }])
  })
})

describe('the code of a way in on a device (#654)', () => {
  it('stands there only while its person has open work at the property', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string; valueSetAt: string }
    const onDeviceRow = async () =>
      (await pulledAccesses('u-tech')).find((row) => row['id'] === access.id)

    // Without work there: whether there is a code, and not the code.
    expect(await onDeviceRow()).toMatchObject({ valueState: 'readable' })
    expect((await onDeviceRow())?.['value']).toBeUndefined()

    const work = await workAt(property, 'u-tech')

    expect(await onDeviceRow()).toMatchObject({ valueState: 'readable', value: code })

    const { rows: delivered } = await admin.query<{ user_id: string; device_id: string }>(
      'select user_id, device_id from place_access_deliveries where access_id = $1',
      [access.id],
    )

    expect(delivered).toEqual([{ user_id: 'u-tech', device_id: 'phone' }])

    // Done, the code leaves the device with the next exchange: the narrowing
    // of the ways in changes, so that a device lets every row go and takes
    // them anew, as it did when the work came.
    const withWork = (await narrowedFor('u-tech'))['place_accesses']

    await admin.query("update activities set status = 'done' where id = $1", [work])
    expect((await onDeviceRow())?.['value']).toBeUndefined()
    expect((await narrowedFor('u-tech'))['place_accesses']).not.toBe(withWork)
  })

  it('stands on no device for work somebody else works on, though nobody leads it', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string }
    const { rows } = await admin.query<{ id: string }>(
      `insert into activities (tenant_id, property_id, area_id, kind, title, status)
       select tenant_id, id, area_id, 'work_order', 'Tür richten', 'open' from properties where id = $1
       returning id`,
      [property],
    )

    await admin.query(
      `insert into work_order_participants (tenant_id, property_id, area_id, activity_id, user_id)
       select tenant_id, property_id, area_id, id, 'u-site' from activities where id = $1`,
      [rows[0]?.id],
    )

    const held = (await pulledAccesses('u-tech')).find((row) => row['id'] === access.id)

    expect(held).toMatchObject({ valueState: 'readable' })
    expect(held?.['value']).toBeUndefined()
  })

  it('stands on no device for work a contractor does, though no person of the operator leads it', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string }

    await admin.query(
      `insert into activities (tenant_id, property_id, area_id, kind, title, status, performer)
       select tenant_id, id, area_id, 'maintenance', 'Wartung durch die Firma', 'open', 'contractor'
         from properties where id = $1`,
      [property],
    )

    const held = (await pulledAccesses('u-tech')).find((row) => row['id'] === access.id)

    expect(held).toMatchObject({ valueState: 'readable' })
    expect(held?.['value']).toBeUndefined()
  })

  it('never stands in the office, which shows it at the route', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string }

    await workAt(property, 'u-lead')

    const answer = await http()
      .get('/sync?since=0')
      .set(testIdentityHeader, by('u-lead'))
      .expect(200)

    expect(JSON.stringify(answer.body)).not.toContain(code)
    expect(JSON.stringify(answer.body)).toContain(access.id)
  })

  it('takes a showing on a device only for a code that device got', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string; valueSetAt: string }

    // Never handed to this device: a trace of something that never was.
    const refused = await shownOnDevice('u-tech', access.id, access.valueSetAt).expect(201)

    expect(refused.body.receipts[0]).toMatchObject({ outcome: 'conflict' })
    expect(await revealsOf(access.id)).toEqual([])

    await workAt(property, 'u-tech')
    await pulledAccesses('u-tech')

    const taken = await shownOnDevice('u-tech', access.id, access.valueSetAt).expect(201)

    expect(taken.body.receipts[0]).toMatchObject({ outcome: 'applied' })
    expect(await revealsOf(access.id)).toEqual([
      { user_id: 'u-tech', value_set_at: new Date(access.valueSetAt) },
    ])

    // Another device of the same person got nothing.
    const elsewhere = await shownOnDevice('u-tech', access.id, access.valueSetAt, 'tablet').expect(
      201,
    )

    expect(elsewhere.body.receipts[0]).toMatchObject({ outcome: 'conflict' })
  })
})

describe('the trace of a code (#654)', () => {
  it('stands on a device only for its own person, and never names another', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string }

    await revealed(property, access.id, by('u-site')).expect(201)
    await revealed(property, access.id, by('u-tech')).expect(201)

    for (const [userId, header] of [
      ['u-tech', onDevice(by('u-tech'), 'phone')],
      ['u-lead', onDevice(by('u-lead'), 'tablet')],
    ] as const) {
      const answer = await http().get('/sync?since=0').set(testIdentityHeader, header).expect(200)
      const held = (
        answer.body as { changes: { entity: string; rows: Record<string, unknown>[] }[] }
      ).changes
        .filter((change) => change.entity === 'place_access_reveals')
        .flatMap((change) => change.rows)

      expect(held.every((row) => row['userId'] === userId)).toBe(true)
    }

    const tech = await http()
      .get('/sync?since=0')
      .set(testIdentityHeader, onDevice(by('u-tech'), 'phone'))
      .expect(200)

    expect(
      (tech.body as { changes: { entity: string; rows: Record<string, unknown>[] }[] }).changes
        .filter((change) => change.entity === 'place_access_reveals')
        .flatMap((change) => change.rows)
        .some((row) => row['accessId'] === access.id),
    ).toBe(true)
  })

  it('goes a year after it was shown, with the pass of the deadlines and on no other way', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string }

    await revealed(property, access.id).expect(201)
    await revealed(property, access.id).expect(201)
    // One of the two shown more than a year ago, past the lock that keeps it
    // as written.
    await pastTheLocks(
      `update place_access_reveals set created_at = now() - interval '13 months'
        where id = (select id from place_access_reveals where access_id = $1 order by created_at limit 1)`,
      [access.id],
    )

    // Before the pass, and as anybody, the database refuses it.
    await expect(
      database.forTenant({ tenantId: small, userId: 'u-lead' }, (tx) =>
        tx.execute(sql`delete from place_access_reveals where access_id = ${access.id}`),
      ),
    ).rejects.toThrow()

    // And a device that got a code before this one more than a year ago.
    await admin.query(
      `insert into place_access_deliveries (tenant_id, access_id, property_id, area_id, user_id, device_id, value_set_at)
       select tenant_id, id, property_id, area_id, 'u-tech', 'old-phone', value_set_at - interval '1 day'
         from place_accesses where id = $1`,
      [access.id],
    )
    await pastTheLocks(
      `update place_access_deliveries set created_at = now() - interval '13 months'
        where access_id = $1 and device_id = 'old-phone'`,
      [access.id],
    )

    const before = (await narrowedFor('u-tech'))['place_access_reveals']
    const removed = await removeAfterRetention(database, small)

    expect(removed.access_reveal).toBeGreaterThanOrEqual(2)
    expect(await revealsOf(access.id)).toHaveLength(1)
    expect(
      (
        await admin.query(
          "select 1 from place_access_deliveries where access_id = $1 and device_id = 'old-phone'",
          [access.id],
        )
      ).rowCount,
    ).toBe(0)
    // A device that holds its own showings lets the removed ones go.
    expect((await narrowedFor('u-tech'))['place_access_reveals']).not.toBe(before)
    // And the log copies nothing of what went: it says how many, not who.
    expect(
      (
        await admin.query(
          `select 1 from audit_entries
            where table_name in ('place_access_reveals', 'place_access_deliveries') and operation = 'delete'`,
        )
      ).rowCount,
    ).toBe(0)
  })

  it('lets the own showings go from a device whose person loses their area', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string }

    await revealed(property, access.id, by('u-south')).expect(404)
    await admin.query(
      "insert into member_areas (tenant_id, user_id, area_id) values ($1, 'u-south', $2)",
      [small, area.north],
    )
    await revealed(property, access.id, by('u-south')).expect(201)

    const withNorth = (await narrowedFor('u-south'))['place_access_reveals']

    await admin.query(
      "delete from member_areas where tenant_id = $1 and user_id = 'u-south' and area_id = $2",
      [small, area.north],
    )
    expect((await narrowedFor('u-south'))['place_access_reveals']).not.toBe(withNorth)
  })

  it('keeps the delivery of a code that still holds, so that a showing without a network a year later lands', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string; valueSetAt: string }

    await workAt(property, 'u-tech')
    await pulledAccesses('u-tech', 'year-phone')
    await pastTheLocks(
      `update place_access_deliveries set created_at = now() - interval '13 months'
        where access_id = $1 and device_id = 'year-phone'`,
      [access.id],
    )
    await removeAfterRetention(database, small)

    // Shown in the cellar, sent before the device pulls again.
    const taken = await shownOnDevice('u-tech', access.id, access.valueSetAt, 'year-phone').expect(
      201,
    )

    expect(taken.body.receipts[0]).toMatchObject({ outcome: 'applied' })
    expect((await revealsOf(access.id)).map((row) => row.user_id)).toEqual(['u-tech'])
  })

  it('refuses in the database to let the delivery of a code that still holds go (#700)', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string }

    await workAt(property, 'u-tech')
    await pulledAccesses('u-tech', 'old-phone')
    await pastTheLocks(
      `update place_access_deliveries set created_at = now() - interval '13 months'
        where access_id = $1 and device_id = 'old-phone'`,
      [access.id],
    )

    // The deadline run itself, past the removal that already asks for it.
    const deleting = () =>
      asTheDeadlineRun(database, { tenantId: small, reason: 'retention.removal' }, (tx) =>
        tx.execute(sql`delete from place_access_deliveries where access_id = ${access.id}`),
      )

    // Refused by the lock that keeps the delivery of a code that holds (#700).
    await expect(deleting()).rejects.toMatchObject({ cause: { code: 'HT021' } })

    // Once the code is replaced, the delivery of the old one may go.
    await http()
      .patch(`/properties/${property}/accesses/${access.id}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ value: '0000' })
      .expect(200)
    await deleting()

    expect(
      (
        await admin.query(
          "select 1 from place_access_deliveries where access_id = $1 and device_id = 'old-phone'",
          [access.id],
        )
      ).rowCount,
    ).toBe(0)
  })

  it('takes a showing made on site before the person lost the area of its property, from that device only (#702)', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string; valueSetAt: string }

    await admin.query(
      "insert into member_areas (tenant_id, user_id, area_id) values ($1, 'u-south', $2)",
      [small, area.north],
    )
    await workAt(property, 'u-south')
    await pulledAccesses('u-south')

    // Shown without a network, then the area goes.
    const shownAt = new Date().toISOString()

    await admin.query(
      "delete from member_areas where tenant_id = $1 and user_id = 'u-south' and area_id = $2",
      [small, area.north],
    )

    // A device that never got the value writes nothing, out of sight as well.
    const elsewhere = await shownOnDevice(
      'u-south',
      access.id,
      access.valueSetAt,
      'tablet',
      shownAt,
    ).expect(201)

    expect(elsewhere.body.receipts[0]).toMatchObject({
      outcome: 'conflict',
      reason: 'record_missing',
    })
    expect(await revealsOf(access.id)).toEqual([])

    // Nor does another person who sends under the same name of a device.
    const somebodyElse = await shownOnDevice(
      'u-house',
      access.id,
      access.valueSetAt,
      'phone',
      shownAt,
    ).expect(201)

    expect(somebodyElse.body.receipts[0]).toMatchObject({ outcome: 'conflict' })
    expect(await revealsOf(access.id)).toEqual([])

    const taken = await shownOnDevice(
      'u-south',
      access.id,
      access.valueSetAt,
      'phone',
      shownAt,
    ).expect(201)

    expect(taken.body.receipts[0]).toMatchObject({ outcome: 'applied' })

    const { rows } = await admin.query<{ user_id: string; area_id: string; revealed_at: Date }>(
      'select user_id, area_id, revealed_at from place_access_reveals where access_id = $1',
      [access.id],
    )

    expect(rows).toEqual([
      { user_id: 'u-south', area_id: area.north, revealed_at: new Date(shownAt) },
    ])
  })

  it('takes a showing made on site before its property moved to an area the person does not have (#702)', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string; valueSetAt: string }

    await workAt(property, 'u-tech')
    await pulledAccesses('u-tech')

    // Shown without a network, then the property moves to the south.
    const shownAt = new Date().toISOString()

    await http()
      .patch(`/properties/${property}`)
      .set(testIdentityHeader, by('u-lead'))
      .send({ areaId: area.south })
      .expect(200)

    const taken = await shownOnDevice(
      'u-tech',
      access.id,
      access.valueSetAt,
      'phone',
      shownAt,
    ).expect(201)

    expect(taken.body.receipts[0]).toMatchObject({ outcome: 'applied' })

    const { rows } = await admin.query<{ user_id: string; area_id: string }>(
      'select user_id, area_id from place_access_reveals where access_id = $1',
      [access.id],
    )

    expect(rows).toEqual([{ user_id: 'u-tech', area_id: area.south }])
  })

  it('takes a showing made on site before the right to see the codes was taken away (#702)', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string; valueSetAt: string }

    await workAt(property, 'u-tech')
    await pulledAccesses('u-tech')

    // The same person, now without the right to see the codes.
    const withoutTheRight = JSON.stringify({
      userId: 'u-tech',
      tenantId: small,
      roles: ['technician'],
      rights: [...rightsOfRoles(['technician'])].filter((right) => right !== 'code.reveal'),
    })
    const taken = await shownOnDevice(
      'u-tech',
      access.id,
      access.valueSetAt,
      'phone',
      new Date().toISOString(),
      withoutTheRight,
    ).expect(201)

    expect(taken.body.receipts[0]).toMatchObject({ outcome: 'applied' })
    expect((await revealsOf(access.id)).map((row) => row.user_id)).toEqual(['u-tech'])

    // Without a delivery to that device the missing right changes nothing.
    const elsewhere = await shownOnDevice(
      'u-tech',
      access.id,
      access.valueSetAt,
      'tablet',
      new Date().toISOString(),
      withoutTheRight,
    ).expect(201)

    expect(elsewhere.body.receipts[0]).toMatchObject({ outcome: 'conflict' })
  })

  it('takes a showing made on site before the office removed the way in', async () => {
    const { property } = await propertyIn(area.north)
    const access = (await added(property, { designation: 'Tresor', value: code }).expect(201))
      .body as { id: string; valueSetAt: string }

    await workAt(property, 'u-tech')
    await pulledAccesses('u-tech')

    // Shown without a network, then the office removes the way in.
    const shownAt = new Date().toISOString()

    await http()
      .delete(`/properties/${property}/accesses/${access.id}`)
      .set(testIdentityHeader, by('u-site'))
      .expect(200)

    const taken = await shownOnDevice(
      'u-tech',
      access.id,
      access.valueSetAt,
      'phone',
      shownAt,
    ).expect(201)

    expect(taken.body.receipts[0]).toMatchObject({ outcome: 'applied' })
    expect((await revealsOf(access.id)).map((row) => row.user_id)).toEqual(['u-tech'])
  })
})

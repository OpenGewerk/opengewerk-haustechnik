import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  type AuditPage,
  catalogueOf,
  everyRoomHeld,
  type RoleKey,
  shippedRoles,
  type TenantId,
} from '@opengewerk/haustechnik-domain'
import {
  Database,
  newId,
  type PrintJob,
  RendererUnavailableError,
} from '@opengewerk/platform-server'
import type { Pool } from 'pg'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  applicationDatabaseUrl,
  connect,
  resetToMigrated,
  testIdentityHeader,
} from '../database/test-database.js'
import { ApiModule } from './api.module.js'
import { as, testIdentities } from './test-identity.js'

/**
 * The locking systems of the properties (#655): each of one property, in its
 * area, its keys with a number once in the system and the rooms each locks,
 * the copies of a key numbered once, and the labels of the copies. Read from
 * the Objektleitung on and kept there, in the own areas.
 */

const small = newId<'tenant'>() as TenantId
const other = newId<'tenant'>() as TenantId
const address = 'https://haustechnik.example'
const bytes = Buffer.from('%PDF-1.7\n% Etikett\n%%EOF\n', 'utf8')

const people: Readonly<Record<string, RoleKey>> = {
  'u-lead': 'management',
  'u-site': 'site_management',
  'u-tech': 'technician',
  'u-report': 'reporter',
  'u-house': 'site_management',
  'u-own': 'keykeeper' as RoleKey,
}

let admin: Pool
let database: Database
let app: INestApplication
let area: { north: string; south: string }
let printed: PrintJob[] = []
/** Whether the renderer fails, as one that is down. */
let renderingFails = false
/** While set, the renderer waits for it, as one that is slow. */
let renderingWaits: Promise<void> | null = null
/** Whom each print was made for, as the renderer was told. */
let renderedFor: unknown[] = []
/** What the renderer answers in place of a PDF, as one that went wrong. */
let renderingAnswers: Uint8Array | null = null

function http() {
  return request(app.getHttpServer())
}

/** The rights of the role of the operator's own, which the header names itself. */
const keeping = ['location.read', 'key.read', 'key.write']

function by(userId: keyof typeof people & string, tenantId: TenantId = small): string {
  const header = as(tenantId, userId, people[userId] as RoleKey)

  return userId === 'u-own'
    ? JSON.stringify({ ...(JSON.parse(header) as object), rights: keeping })
    : header
}

/** A property in an area with two rooms, the second one in a building of `roomArea`, past the application. */
async function propertyIn(areaId: string, roomArea = areaId, tenantId: TenantId = small) {
  const property = newId<'property'>()
  const building = newId<'building'>()
  const other = newId<'building'>()
  const floor = newId<'floor'>()
  const otherFloor = newId<'floor'>()
  const room = newId<'room'>()
  const farRoom = newId<'room'>()

  await admin.query(
    `insert into properties (id, tenant_id, area_id, name, street, postal_code, city, federal_state)
     values ($1, $2, $3, $4, 'Hauptstraße 1', '68535', 'Edingen-Neckarhausen', 'DE-BW')`,
    [property, tenantId, areaId, `Schulzentrum ${property.slice(-6)}`],
  )
  await admin.query(
    `insert into buildings (id, tenant_id, property_id, area_id, own_area_id, name, kinds)
     values ($1, $2, $3, $4, null, 'Schulhaus', '{school}'),
            ($5, $2, $3, $6, $7, 'Turnhalle', '{school}')`,
    [building, tenantId, property, areaId, other, roomArea, roomArea === areaId ? null : roomArea],
  )
  await admin.query(
    `insert into floors (id, tenant_id, building_id, property_id, area_id, name, level)
     values ($1, $2, $3, $4, $5, 'Untergeschoss', -1), ($6, $2, $7, $4, $8, 'Erdgeschoss', 0)`,
    [floor, tenantId, building, property, areaId, otherFloor, other, roomArea],
  )
  await admin.query(
    `insert into rooms (id, tenant_id, floor_id, building_id, property_id, area_id, number, name)
     values ($1, $2, $3, $4, $5, $6, 'U.03', 'Elektroraum'),
            ($7, $2, $8, $9, $5, $10, 'E.14', 'Heizraum')`,
    [room, tenantId, floor, building, property, areaId, farRoom, otherFloor, other, roomArea],
  )

  return { property, building, room, farRoom }
}

function systemMade(property: string, header = by('u-site'), name = 'Schließanlage Schulzentrum') {
  return http()
    .post('/locking-systems')
    .set(testIdentityHeader, header)
    .send({ propertyId: property, name, description: 'BKS Janus, Sicherungskarte 41-8820' })
}

function keyMade(system: string, body: object, header = by('u-site')) {
  return http().post(`/locking-systems/${system}/keys`).set(testIdentityHeader, header).send(body)
}

interface KeyPageAnswer {
  readonly key: { readonly id: string; readonly number: string; readonly locksEveryRoom: boolean }
  readonly rooms: readonly { readonly id: string; readonly name: string }[]
  readonly hiddenRooms: number
  readonly everyRoomOpen: boolean
  readonly copies: readonly {
    readonly id: string
    readonly number: number
    readonly name: string
    readonly labelId: string | null
  }[]
}

async function keyPage(key: string, header = by('u-site')): Promise<KeyPageAnswer> {
  return (await http().get(`/keys/${key}`).set(testIdentityHeader, header).expect(200))
    .body as KeyPageAnswer
}

/** A system with a key T-03 that locks the first room, with `copies` copies. */
async function systemWithKey(areaId: string, copies = 3, roomArea = areaId) {
  const place = await propertyIn(areaId, roomArea)
  const system = (await systemMade(place.property).expect(201)).body as { id: string }
  const key = (
    await keyMade(system.id, {
      number: 'T-03',
      name: 'Technikräume',
      roomIds: [place.room],
      copies,
    }).expect(201)
  ).body as { id: string }

  return { ...place, system: system.id, key: key.id }
}

async function labelsOf(key: string): Promise<{ code: string; blocked_at: Date | null }[]> {
  const { rows } = await admin.query<{ code: string; blocked_at: Date | null }>(
    `select l.code, l.blocked_at from key_copy_labels l join key_copies c on c.id = l.copy_id
      where c.key_id = $1 order by c.number, l.created_at`,
    [key],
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

    // A role of the operator's own that keeps the keys in the north only.
    await admin.query(
      `insert into tenant_roles (tenant_id, key, label, rights, leads, second_factor)
       values ($1, 'keykeeper', 'Schlüsselverwaltung', $2, false, false)`,
      [tenantId, keeping],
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

  for (const tenantId of [small, other]) {
    await admin.query(
      `insert into member_all_areas (tenant_id, user_id)
       values ($1, 'u-lead'), ($1, 'u-site'), ($1, 'u-tech'), ($1, 'u-report') on conflict do nothing`,
      [tenantId],
    )
  }
  await admin.query(
    `insert into member_areas (tenant_id, user_id, area_id)
     values ($1, 'u-house', $2), ($1, 'u-own', $3)`,
    [small, area.south, area.north],
  )

  database = Database.connect(applicationDatabaseUrl())

  const module = await Test.createTestingModule({
    imports: [
      ApiModule.create(database, testIdentities, {
        catalogue: catalogueOf(probeCatalogueBundle),
        trustedOrigins: [address],
        renderer: async (job, printedFor) => {
          renderedFor.push(printedFor)

          if (renderingWaits) {
            await renderingWaits
          }

          if (renderingFails) {
            throw new RendererUnavailableError('Kein Renderer eingerichtet.')
          }

          printed.push(job)

          return renderingAnswers ?? bytes
        },
      }),
    ],
  }).compile()

  app = module.createNestApplication()
  await app.init()
})

beforeEach(() => {
  printed = []
  renderingFails = false
  renderingWaits = null
  renderedFor = []
  renderingAnswers = null
})

afterAll(async () => {
  await app.close()
  await database.close()
  await admin.end()
})

describe('a locking system (#655)', () => {
  it('is made at a property in its area and listed with what it holds', async () => {
    const made = await systemWithKey(area.north, 4)
    const listed = await http()
      .get('/locking-systems')
      .set(testIdentityHeader, by('u-site'))
      .expect(200)
    const entry = (
      listed.body as { id: string; keys: number; copies: number; areaId?: string }[]
    ).find((each) => each.id === made.system)

    expect(entry).toMatchObject({ keys: 1, copies: 4 })

    const { rows } = await admin.query<{ area_id: string }>(
      'select area_id from locking_systems where id = $1',
      [made.system],
    )

    expect(rows[0]?.area_id).toBe(area.north)
  })

  it('is read and kept from the Objektleitung on, not by the Haustechnik or a reporter', async () => {
    const { property } = await propertyIn(area.north)

    for (const userId of ['u-tech', 'u-report'] as const) {
      await http().get('/locking-systems').set(testIdentityHeader, by(userId)).expect(403)
      await systemMade(property, by(userId)).expect(403)
    }

    await systemMade(property, by('u-lead')).expect(201)
  })

  it('stays in the own areas: neither listed, read nor made outside them', async () => {
    const north = await systemWithKey(area.north)
    const { property } = await propertyIn(area.north)

    const listed = await http()
      .get('/locking-systems')
      .set(testIdentityHeader, by('u-house'))
      .expect(200)

    expect((listed.body as { id: string }[]).map((each) => each.id)).not.toContain(north.system)
    await http()
      .get(`/locking-systems/${north.system}`)
      .set(testIdentityHeader, by('u-house'))
      .expect(404)
    await http().get(`/keys/${north.key}`).set(testIdentityHeader, by('u-house')).expect(404)
    await systemMade(property, by('u-house')).expect(404)
    await keyMade(north.system, { number: 'X-1', name: 'Fremd' }, by('u-house')).expect(404)
  })

  it('is made only by whoever holds the area of the property, not through a building in another', async () => {
    // The property in the north, a building of it in the south.
    const { property } = await propertyIn(area.north, area.south)
    const refused = await systemMade(property, by('u-house')).expect(403)

    expect((refused.body as { message: string }).message).toContain('ihren Bereich')
  })

  it('follows its property into another area with its keys, rooms, copies and labels', async () => {
    const made = await systemWithKey(area.north, 2)

    await http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-site'))
      .send({})
      .expect(200)
    await admin.query('update properties set area_id = $2 where id = $1', [
      made.property,
      area.south,
    ])

    for (const table of ['locking_systems', 'keys', 'key_rooms', 'key_copies', 'key_copy_labels']) {
      const { rows } = await admin.query<{ area_id: string }>(
        `select distinct area_id from ${table} where property_id = $1`,
        [made.property],
      )

      expect(rows.map((row) => row.area_id)).toEqual([area.south])
    }
  })

  it('is marked with everything below it when removed, and so is all of it with its property', async () => {
    const one = await systemWithKey(area.north)
    const two = await systemWithKey(area.north)

    await http()
      .delete(`/locking-systems/${one.system}`)
      .set(testIdentityHeader, by('u-site'))
      .expect(200)
    await admin.query('update properties set deleted_at = now() where id = $1', [two.property])

    for (const { property } of [one, two]) {
      for (const table of ['locking_systems', 'keys', 'key_rooms', 'key_copies']) {
        const { rows } = await admin.query<{ open: number }>(
          // The rooms of a key are a list: they go, the others are marked.
          table === 'key_rooms'
            ? 'select count(*)::int as open from key_rooms where property_id = $1'
            : `select count(*)::int as open from ${table} where property_id = $1 and deleted_at is null`,
          [property],
        )

        expect({ table, open: rows[0]?.open }).toEqual({ table, open: 0 })
      }
    }
  })

  it('stays at its property: a change cannot name another', async () => {
    const made = await systemWithKey(area.north)
    const { property } = await propertyIn(area.north)
    const refused = await http()
      .patch(`/locking-systems/${made.system}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ propertyId: property })
      .expect(422)

    expect((refused.body as { message: string }).message).toContain('bleibt an ihrer Liegenschaft')
  })

  it('is refused without a name or with a description that is too long', async () => {
    const { property } = await propertyIn(area.north)
    const nameless = await http()
      .post('/locking-systems')
      .set(testIdentityHeader, by('u-site'))
      .send({ propertyId: property, name: ' ' })
      .expect(422)

    expect((nameless.body as { message: string }).message).toBe('Wie heißt die Schließanlage?')

    const long = await http()
      .post('/locking-systems')
      .set(testIdentityHeader, by('u-site'))
      .send({ propertyId: property, name: 'Anlage', description: 'x'.repeat(201) })
      .expect(422)

    expect((long.body as { message: string }).message).toContain('höchstens 200 Zeichen')
  })

  it('hands out its plan as a table, keys against rooms', async () => {
    const made = await systemWithKey(area.north)
    const answer = await http()
      .get(`/locking-systems/${made.system}/table?format=csv`)
      .set(testIdentityHeader, by('u-site'))
      .expect(200)
    const text = answer.text

    expect(text).toContain('U.03 Elektroraum')
    // Every room of the property is a column, also one no key names.
    expect(text).toContain('E.14 Heizraum')
    expect(text).toMatch(/T-03;Technikräume;3;;;x/)
  })

  it('tells two rooms of one name apart by their building, and by their floor where needed', async () => {
    const made = await systemWithKey(area.north)
    const { rows } = await admin.query<{ id: string; area_id: string }>(
      `select id, area_id from floors where building_id = $1`,
      [made.building],
    )
    const floor = rows[0]
    const upper = newId<'floor'>()

    await admin.query(
      `insert into floors (id, tenant_id, building_id, property_id, area_id, name, level)
       values ($1, $2, $3, $4, $5, 'Obergeschoss', 1)`,
      [upper, small, made.building, made.property, floor?.area_id],
    )
    await admin.query(
      `insert into rooms (id, tenant_id, floor_id, building_id, property_id, area_id, number, name)
       values ($1, $2, $3, $4, $5, $6, 'E.14', 'Heizraum'), ($7, $2, $8, $4, $5, $6, 'E.14', 'Heizraum')`,
      [
        newId<'room'>(),
        small,
        floor?.id,
        made.building,
        made.property,
        floor?.area_id,
        newId<'room'>(),
        upper,
      ],
    )
    const answer = await http()
      .get(`/locking-systems/${made.system}/table?format=csv`)
      .set(testIdentityHeader, by('u-site'))
      .expect(200)
    const header = answer.text.split('\n')[0] ?? ''

    expect(header).toContain('E.14 Heizraum (Turnhalle)')
    expect(header).toContain('E.14 Heizraum (Schulhaus, Untergeschoss)')
    expect(header).toContain('E.14 Heizraum (Schulhaus, Obergeschoss)')
  })
})

describe('a key (#655)', () => {
  it('has a number once in its system, compared without case and spaces', async () => {
    const made = await systemWithKey(area.north)
    const twice = await keyMade(made.system, { number: ' t-03 ', name: 'Noch einer' }).expect(409)

    expect((twice.body as { message: string }).message).toContain(
      'Diese Nummer trägt schon ein Schlüssel der Schließanlage',
    )

    // Removed, its number stays taken: it stands on the labels of its copies.
    await http().delete(`/keys/${made.key}`).set(testIdentityHeader, by('u-site')).expect(200)
    await keyMade(made.system, { number: 'T-03', name: 'Neu' }).expect(409)
  })

  it('keeps its number once a label of a copy is printed, also when every copy is gone', async () => {
    const made = await systemWithKey(area.north, 1)
    const renumbered = (number: string) =>
      http().patch(`/keys/${made.key}`).set(testIdentityHeader, by('u-site')).send({ number })

    // A mistyped number is put right before anything is printed.
    await renumbered('T-04').expect(200)
    await http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-site'))
      .send({})
      .expect(200)

    const refused = await renumbered('T-05').expect(422)

    expect((refused.body as { message: string }).message).toBe(
      'Die Etiketten dieses Schlüssels sind gedruckt, er behält seine Nummer: sie steht darauf.',
    )
    // Not even in other letters; the same number goes through.
    await renumbered('t-04').expect(422)
    await renumbered('T-04').expect(200)

    // Its label blocked, the number stays all the same: it was printed.
    const [blocked] = (await keyPage(made.key)).copies

    await http()
      .post(`/keys/${made.key}/labels/${blocked?.labelId ?? ''}/block`)
      .set(testIdentityHeader, by('u-site'))
      .expect(200)
    await renumbered('T-05').expect(422)

    // Every copy removed: the labels were printed all the same.
    for (const copy of (await keyPage(made.key)).copies) {
      await http()
        .delete(`/keys/${made.key}/copies/${copy.id}`)
        .set(testIdentityHeader, by('u-site'))
        .expect(200)
    }

    await renumbered('T-05').expect(422)
  })

  it('keeps its rooms when only its name changes', async () => {
    const made = await systemWithKey(area.north, 1, area.south)

    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ roomIds: [made.room, made.farRoom] })
      .expect(200)
    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-own'))
      .send({ name: 'Technik' })
      .expect(200)

    expect((await keyPage(made.key)).rooms).toHaveLength(2)
  })

  it('is refused with a slash in its number or rooms beside every room', async () => {
    const made = await systemWithKey(area.north)
    const slash = await keyMade(made.system, { number: 'T/1', name: 'Technik' }).expect(422)

    expect((slash.body as { message: string }).message).toContain('Schrägstrich')

    const both = await keyMade(made.system, {
      number: 'GHS',
      name: 'Generalhauptschlüssel',
      locksEveryRoom: true,
      roomIds: [made.room],
    }).expect(422)

    expect((both.body as { message: string }).message).toBe(
      'Ein Schlüssel für alle Räume nennt keine einzelnen Räume.',
    )
  })

  it('locks only rooms of its property', async () => {
    const made = await systemWithKey(area.north)
    const elsewhere = await propertyIn(area.north)
    const refused = await keyMade(made.system, {
      number: 'X-2',
      name: 'Fremder Raum',
      roomIds: [elsewhere.room],
    }).expect(422)

    expect((refused.body as { message: string }).message).toBe(
      'Einen der Räume gibt es an der Liegenschaft nicht oder nicht mehr.',
    )

    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ roomIds: [elsewhere.room] })
      .expect(422)
  })

  it('counts for a key that locks every room the rooms in areas the person does not see (#705)', async () => {
    // The second room in a building of the south, beside the first in the north.
    const made = await systemWithKey(area.north, 1, area.south)

    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ locksEveryRoom: true, roomIds: [] })
      .expect(200)

    // On the page of the key and in the system, the room of the south counted, never named.
    const seenByOwn = await keyPage(made.key, by('u-own'))

    expect(seenByOwn.hiddenRooms).toBe(1)
    expect(JSON.stringify(seenByOwn)).not.toContain('Heizraum')

    const system = (
      await http()
        .get(`/locking-systems/${made.system}`)
        .set(testIdentityHeader, by('u-own'))
        .expect(200)
    ).body as { keys: { hiddenRooms: number }[] }

    expect(system.keys[0]?.hiddenRooms).toBe(1)
    // Whoever sees every area sees no room out of sight.
    expect((await keyPage(made.key, by('u-site'))).hiddenRooms).toBe(0)
  })

  it('leaves whether it locks every room to whoever sees every room of the property (#705)', async () => {
    const made = await systemWithKey(area.north, 1, area.south)

    // Some rooms to every room, and back: refused to the person who sees the north only.
    for (const body of [
      { locksEveryRoom: true, roomIds: [] },
      { locksEveryRoom: false, roomIds: [made.room] },
    ]) {
      if (!body.locksEveryRoom) {
        await http()
          .patch(`/keys/${made.key}`)
          .set(testIdentityHeader, by('u-site'))
          .send({ locksEveryRoom: true, roomIds: [] })
          .expect(200)
      }

      const refused = await http()
        .patch(`/keys/${made.key}`)
        .set(testIdentityHeader, by('u-own'))
        .send(body)
        .expect(422)

      expect(refused.body.message).toBe(everyRoomHeld)
    }

    expect(await keyPage(made.key, by('u-own'))).toMatchObject({
      everyRoomOpen: false,
      hiddenRooms: 1,
    })

    // A new key for every room alike, and the system says so; a key with own rooms goes in.
    const anew = await keyMade(
      made.system,
      { number: 'G-1', name: 'General', locksEveryRoom: true, roomIds: [], copies: 1 },
      by('u-own'),
    ).expect(422)

    expect(anew.body.message).toBe(everyRoomHeld)
    expect(
      (
        (
          await http()
            .get(`/locking-systems/${made.system}`)
            .set(testIdentityHeader, by('u-own'))
            .expect(200)
        ).body as { everyRoomOpen: boolean }
      ).everyRoomOpen,
    ).toBe(false)
    await keyMade(
      made.system,
      { number: 'T-04', name: 'Elektro', locksEveryRoom: false, roomIds: [made.room], copies: 1 },
      by('u-own'),
    ).expect(201)
    expect((await keyPage(made.key, by('u-site'))).everyRoomOpen).toBe(true)

    // Whoever sees every room switches it, and the name still changes for the north.
    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ locksEveryRoom: false, roomIds: [made.room, made.farRoom] })
      .expect(200)
    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-own'))
      .send({ name: 'Technik' })
      .expect(200)
  })

  it('keeps the rooms in an area the person does not hold when the rooms change', async () => {
    // The second room in a building of the south, beside the first in the north.
    const made = await systemWithKey(area.north, 1, area.south)

    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ roomIds: [made.room, made.farRoom] })
      .expect(200)

    const seenByOwn = await keyPage(made.key, by('u-own'))

    expect(seenByOwn.rooms.map((room) => room.name)).toEqual(['U.03 Elektroraum'])
    expect(seenByOwn.hiddenRooms).toBe(1)

    // The own role names no room at all; the one it does not see stays.
    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-own'))
      .send({ roomIds: [] })
      .expect(200)

    const after = await keyPage(made.key)

    expect(after.rooms.map((room) => room.id)).toEqual([made.farRoom])
  })

  it('locks every room without a row of a room, and the rows go when it does', async () => {
    const made = await systemWithKey(area.north)

    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ locksEveryRoom: true, roomIds: [] })
      .expect(200)

    const { rows } = await admin.query<{ open: number }>(
      'select count(*)::int as open from key_rooms where key_id = $1',
      [made.key],
    )

    expect(rows[0]?.open).toBe(0)
    expect((await keyPage(made.key)).key.locksEveryRoom).toBe(true)
  })

  it('no longer names a room that is removed', async () => {
    const made = await systemWithKey(area.north)

    await admin.query('update rooms set deleted_at = now() where id = $1', [made.room])

    expect((await keyPage(made.key)).rooms).toEqual([])
  })

  it('holds a building with a room it locks at its property, and no longer once it does not', async () => {
    const made = await systemWithKey(area.north)
    const { property } = await propertyIn(area.north)
    const moved = () =>
      http()
        .put(`/buildings/${made.building}/property`)
        .set(testIdentityHeader, by('u-lead'))
        .send({ propertyId: property })
    const refused = await moved().expect(400)

    expect((refused.body as { message: string }).message).toContain(
      'ein Schlüssel mit einem Raum, den er schließt',
    )

    // The room no longer chosen: its row is gone and holds nothing.
    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ roomIds: [] })
      .expect(200)
    await moved().expect(200)
  })
})

describe('the copies of a key (#655)', () => {
  it('are numbered once, after the highest the key ever had', async () => {
    const made = await systemWithKey(area.north, 3)
    const first = await keyPage(made.key)

    expect(first.copies.map((copy) => copy.name)).toEqual(['T-03/1', 'T-03/2', 'T-03/3'])

    await http()
      .delete(`/keys/${made.key}/copies/${first.copies[2]?.id ?? ''}`)
      .set(testIdentityHeader, by('u-site'))
      .expect(200)
    await http()
      .post(`/keys/${made.key}/copies`)
      .set(testIdentityHeader, by('u-site'))
      .send({ count: 2 })
      .expect(201)

    expect((await keyPage(made.key)).copies.map((copy) => copy.number)).toEqual([1, 2, 4, 5])
  })

  it('are made 1 to 50 at once and 240 at most', async () => {
    const made = await systemWithKey(area.north, 1)

    for (const count of [0, 51, 1.5]) {
      const refused = await http()
        .post(`/keys/${made.key}/copies`)
        .set(testIdentityHeader, by('u-site'))
        .send({ count })
        .expect(422)

      expect((refused.body as { message: string }).message).toBe(
        'Auf einmal entstehen 1 bis 50 Exemplare.',
      )
    }

    await keyMade(made.system, { number: 'V-1', name: 'Viele', copies: 51 }).expect(422)

    // 240 copies a key holds at most, as many as one print of labels takes.
    const many = (
      await keyMade(made.system, { number: 'V-2', name: 'Viele', copies: 50 }).expect(201)
    ).body as { id: string }

    for (let made = 50; made < 200; made += 50) {
      await http()
        .post(`/keys/${many.id}/copies`)
        .set(testIdentityHeader, by('u-site'))
        .send({ count: 50 })
        .expect(201)
    }

    const full = await http()
      .post(`/keys/${many.id}/copies`)
      .set(testIdentityHeader, by('u-site'))
      .send({ count: 41 })
      .expect(422)

    expect((full.body as { message: string }).message).toBe(
      'Ein Schlüssel hat höchstens 240 Exemplare.',
    )

    // Exactly 240 go, one more does not.
    await http()
      .post(`/keys/${many.id}/copies`)
      .set(testIdentityHeader, by('u-site'))
      .send({ count: 40 })
      .expect(201)
    await http()
      .post(`/keys/${many.id}/copies`)
      .set(testIdentityHeader, by('u-site'))
      .send({ count: 1 })
      .expect(422)
  })

  it('are kept only by whoever keeps the keys', async () => {
    const made = await systemWithKey(area.north, 1)

    await http()
      .post(`/keys/${made.key}/copies`)
      .set(testIdentityHeader, by('u-tech'))
      .send({ count: 1 })
      .expect(403)
    await http().get(`/keys/${made.key}`).set(testIdentityHeader, by('u-tech')).expect(403)
  })
})

describe('the labels of the copies (#655)', () => {
  it('are made once for each copy that is not lost and printed again as they are', async () => {
    const made = await systemWithKey(area.north, 3)
    const { copies } = await keyPage(made.key)

    await admin.query(
      "update key_copies set lost_at = now(), lost_reason = 'In der Turnhalle verloren' where id = $1",
      [copies[2]?.id],
    )
    await http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-site'))
      .send({ format: 'sheet' })
      .expect(200)

    const once = await labelsOf(made.key)

    expect(once).toHaveLength(2)
    expect(printed.at(-1)?.html).toContain('T-03/2')
    expect(printed.at(-1)?.html).not.toContain('T-03/3')
    // The copy in the line that may take two, the system on its own (#705).
    expect(printed.at(-1)?.html).toContain('class="name">T-03/1 Technikräume<')
    expect(printed.at(-1)?.html).toContain('class="place">Schließanlage Schulzentrum<')

    await http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-site'))
      .send({})
      .expect(200)

    expect(await labelsOf(made.key)).toEqual(once)
    expect((await keyPage(made.key)).copies.map((copy) => copy.labelId !== null)).toEqual([
      true,
      true,
      false,
    ])
  })

  it('leave nothing behind when the print fails, so the number can still be put right', async () => {
    const made = await systemWithKey(area.north, 1)

    renderingFails = true
    await http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-site'))
      .send({})
      .expect(503)

    expect(await labelsOf(made.key)).toEqual([])
    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-site'))
      .send({ number: 'T-09' })
      .expect(200)
  })

  it('write no label when the renderer answers with no PDF or one cut short', async () => {
    const made = await systemWithKey(area.north, 1)

    for (const answer of [new Uint8Array(), Buffer.from('%PDF-', 'latin1')]) {
      renderingAnswers = answer
      await http()
        .post(`/keys/${made.key}/labels/print`)
        .set(testIdentityHeader, by('u-site'))
        .send({})
        .expect(502)
    }

    expect(await labelsOf(made.key)).toEqual([])
  })

  it('take one copy written in two cases as one', async () => {
    const made = await systemWithKey(area.north, 1)
    const { rows } = await admin.query<{ id: string }>(
      `select id from key_copies where key_id = $1`,
      [made.key],
    )
    const copy = rows[0]?.id ?? ''

    await http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-site'))
      .send({ copyIds: [copy, copy.toUpperCase()] })
      .expect(200)

    expect(await labelsOf(made.key)).toHaveLength(1)
  })

  it('hold no lock while the renderer works, and write nothing when the key changed meanwhile', async () => {
    const made = await systemWithKey(area.north, 1)
    let open = () => undefined as void
    renderingWaits = new Promise((resolve) => {
      open = resolve
    })
    const printing = http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-site'))
      .send({})
      .then((answer) => answer)

    try {
      for (let waited = 0; renderedFor.length === 0; waited += 20) {
        if (waited > 5000) {
          throw new Error('Der Druck kam nicht beim Renderer an.')
        }

        await new Promise((resolve) => setTimeout(resolve, 20))
      }

      // The key is not held: a change of its name goes through at once.
      await http()
        .patch(`/keys/${made.key}`)
        .set(testIdentityHeader, by('u-lead'))
        .send({ name: 'Neuer Name' })
        .timeout(5000)
        .expect(200)
    } finally {
      open()
    }

    const refused = await printing

    expect(refused.status).toBe(409)
    // It says what happened: the key changed, nobody made a label (#705).
    expect((refused.body as { message: string }).message).toContain(
      'Der Schlüssel hat sich während des Drucks geändert',
    )
    expect(await labelsOf(made.key)).toEqual([])
    // The queue of the renderer is told the tenant (#704).
    expect(renderedFor).toEqual([expect.objectContaining({ tenantId: small })])
  })

  it('make a new label after one is blocked, and a block of the old one leaves the new one', async () => {
    const made = await systemWithKey(area.north, 1)
    const printed = () =>
      http()
        .post(`/keys/${made.key}/labels/print`)
        .set(testIdentityHeader, by('u-site'))
        .send({})
        .expect(200)
    const blocked = (labelId: string) =>
      http()
        .post(`/keys/${made.key}/labels/${labelId}/block`)
        .set(testIdentityHeader, by('u-site'))
        .expect(200)

    await printed()

    const first = (await keyPage(made.key)).copies[0]?.labelId ?? ''

    await blocked(first)
    await printed()
    // Asked again for the label seen before: the new one stays valid.
    await blocked(first)

    const labels = await labelsOf(made.key)

    expect(labels).toHaveLength(2)
    expect(labels[0]?.blocked_at).not.toBeNull()
    expect(labels[1]?.blocked_at).toBeNull()

    // The block stands in the log of the key, through its copy (#705).
    const log = await http()
      .get(`/audit/changes?table=keys&record=${made.key}`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(200)
    const blocks = (log.body as AuditPage).changes.filter(
      (change) => change.table === 'key_copy_labels',
    )

    expect(blocks.length).toBeGreaterThanOrEqual(3)

    // A label of another key is not reached from this one.
    const other = await systemWithKey(area.north, 1)

    await http()
      .post(`/keys/${other.key}/labels/${(await keyPage(made.key)).copies[0]?.labelId ?? ''}/block`)
      .set(testIdentityHeader, by('u-site'))
      .expect(404)
  })

  it('keeps a lost copy, which cannot be removed', async () => {
    const made = await systemWithKey(area.north, 1)
    const copy = (await keyPage(made.key)).copies[0]?.id ?? ''

    await admin.query(
      "update key_copies set lost_at = now(), lost_reason = 'Verloren' where id = $1",
      [copy],
    )
    await http()
      .delete(`/keys/${made.key}/copies/${copy}`)
      .set(testIdentityHeader, by('u-site'))
      .expect(404)
  })

  it('print only the copies of the key that are named, and nothing for whoever does not keep the keys', async () => {
    const made = await systemWithKey(area.north, 2)
    const other = await systemWithKey(area.north, 1)
    const foreign = (await keyPage(other.key)).copies[0]?.id ?? ''
    const own = (await keyPage(made.key)).copies[0]?.id ?? ''

    await http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-site'))
      .send({ copyIds: [own, foreign] })
      .expect(422)
    await http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-tech'))
      .send({})
      .expect(403)

    expect(await labelsOf(made.key)).toEqual([])
  })
})

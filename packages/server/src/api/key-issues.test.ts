import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  catalogueOf,
  drawingInThePrint,
  missingRight,
  type RoleKey,
  shippedRoles,
  type TenantId,
} from '@opengewerk/haustechnik-domain'
import { Database, newId, type PrintJob } from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'
import type { Pool } from 'pg'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  applicationDatabaseUrl,
  connect,
  resetToMigrated,
  testIdentityHeader,
} from '../database/test-database.js'
import { deviceScope, pullScope } from '../sync/device-scope.js'
import { runDeadlinesOf } from '../deadlines/engine.js'
import { ApiModule } from './api.module.js'
import { as, onDevice, testIdentities } from './test-identity.js'

/**
 * Handing out a copy of a key and taking it back (#656): in the office and on
 * the device with the signature of whoever takes it, one handing out open at
 * a time, never changed, the receipt frozen when it is written and printed
 * from that, a loss that marks the copy and blocks its label, and the
 * receipts that go three years after they ended, when the Leitung confirms.
 */

const small = newId<'tenant'>() as TenantId
const address = 'https://haustechnik.example'
const bytes = Buffer.from('%PDF-1.7\n% Quittung\n%%EOF\n', 'utf8')
const drawing = 'M10,10L200,120L380,40'

const people: Readonly<Record<string, RoleKey>> = {
  'u-lead': 'management',
  'u-site': 'site_management',
  'u-tech': 'technician',
  'u-house': 'site_management',
}

let admin: Pool
let database: Database
let app: INestApplication
let area: { north: string; south: string }
let firm: string
let printed: PrintJob[] = []

function http() {
  return request(app.getHttpServer())
}

function by(userId: keyof typeof people & string): string {
  return as(small, userId, people[userId] as RoleKey)
}

/** A property in an area with a locking system, a key T-03 and `copies` copies, past the application. */
async function keyIn(areaId: string, copies = 2) {
  const property = newId<'property'>()

  await admin.query(
    `insert into properties (id, tenant_id, area_id, name, street, postal_code, city, federal_state)
     values ($1, $2, $3, $4, 'Hauptstraße 1', '68535', 'Edingen-Neckarhausen', 'DE-BW')`,
    [property, small, areaId, `Schulzentrum ${property.slice(-6)}`],
  )

  const system = (
    await http()
      .post('/locking-systems')
      .set(testIdentityHeader, by('u-lead'))
      .send({ propertyId: property, name: 'Schließanlage Schulzentrum' })
      .expect(201)
  ).body as { id: string }
  const key = (
    await http()
      .post(`/locking-systems/${system.id}/keys`)
      .set(testIdentityHeader, by('u-lead'))
      .send({ number: 'T-03', name: 'Technikräume', locksEveryRoom: true, copies })
      .expect(201)
  ).body as { id: string }
  const page = (await http().get(`/keys/${key.id}`).set(testIdentityHeader, by('u-lead'))).body as {
    copies: { id: string; name: string }[]
  }

  return { property, system: system.id, key: key.id, copies: page.copies }
}

function issued(key: string, copy: string, body: object = {}, header = by('u-site')) {
  return http()
    .post(`/keys/${key}/copies/${copy}/issues`)
    .set(testIdentityHeader, header)
    .send({
      recipientKind: 'contractor',
      contractorId: firm,
      personName: 'Marco Petri',
      dueOn: null,
      path: drawing,
      signedAt: new Date().toISOString(),
      ...body,
    })
}

function ended(issue: string, body: object, header = by('u-site')) {
  return http().post(`/key-issues/${issue}/return`).set(testIdentityHeader, header).send(body)
}

/** Writes past the locks that keep a handing out as written, as a restore would hold it. */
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

/** The rows of a kind a device of the person gets, from the start. */
async function pulled(userId: keyof typeof people & string, entity: string) {
  const rows: Record<string, unknown>[] = []
  let since = 0

  for (;;) {
    const body = (
      await http()
        .get(`/sync?since=${String(since)}`)
        .set(testIdentityHeader, onDevice(by(userId), 'phone'))
        .expect(200)
    ).body as {
      changes: { entity: string; rows: Record<string, unknown>[] }[]
      cursor: number
      hasMore: boolean
    }

    for (const change of body.changes) {
      if (change.entity === entity) {
        rows.push(...change.rows)
      }
    }

    if (!body.hasMore) {
      return rows
    }

    since = body.cursor
  }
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
      userId === 'u-site' ? 'Dennis Roth' : userId === 'u-tech' ? 'Tobias Wendt' : userId,
      `${userId}@beispiel.example`,
    ])
    await admin.query('insert into memberships (tenant_id, user_id, roles) values ($1, $2, $3)', [
      small,
      userId,
      [role],
    ])
  }

  await admin.query(
    `insert into member_all_areas (tenant_id, user_id)
     values ($1, 'u-lead'), ($1, 'u-site'), ($1, 'u-tech') on conflict do nothing`,
    [small],
  )
  await admin.query(
    `insert into member_areas (tenant_id, user_id, area_id) values ($1, 'u-house', $2)`,
    [small, area.south],
  )

  const { rows: firms } = await admin.query<{ id: string }>(
    `insert into contractors (tenant_id, name) values ($1, 'Elektro Beispiel GmbH') returning id`,
    [small],
  )

  firm = firms[0]?.id ?? ''
  database = Database.connect(applicationDatabaseUrl())

  const module = await Test.createTestingModule({
    imports: [
      ApiModule.create(database, testIdentities, {
        catalogue: catalogueOf(probeCatalogueBundle),
        trustedOrigins: [address],
        renderer: (job) => {
          printed.push(job)

          return Promise.resolve(bytes)
        },
      }),
    ],
  }).compile()

  app = module.createNestApplication()
  await app.init()
})

beforeEach(() => {
  printed = []
})

afterAll(async () => {
  await app.close()
  await database.close()
  await admin.end()
})

describe('handing out a copy (#656)', () => {
  it('writes who handed it out and freezes the receipt, which the PDF prints', async () => {
    const made = await keyIn(area.north)
    const copy = made.copies[0]?.id ?? ''
    const issue = (await issued(made.key, copy, { dueOn: '2099-12-19' }).expect(201)).body as {
      id: string
    }
    const { rows } = await admin.query<{ issued_by: string; state: Record<string, unknown> }>(
      'select issued_by, state from key_issues where id = $1',
      [issue.id],
    )

    expect(rows[0]?.issued_by).toBe('u-site')
    expect(rows[0]?.state).toMatchObject({
      copy: 'T-03/1',
      key: { number: 'T-03', name: 'Technikräume' },
      locks: 'alle Räume der Liegenschaft',
      recipient: 'Marco Petri, Elektro Beispiel GmbH',
      dueOn: '2099-12-19',
      issuedBy: 'Dennis Roth',
    })

    // Renamed afterwards, the receipt says what was handed out.
    await http()
      .patch(`/keys/${made.key}`)
      .set(testIdentityHeader, by('u-lead'))
      .send({ name: 'Umbenannt' })
      .expect(200)
    await http()
      .get(`/key-issues/${issue.id}/pdf`)
      .set(testIdentityHeader, by('u-site'))
      .expect(200)

    expect(printed.at(-1)?.html).toContain('Technikräume')
    expect(printed.at(-1)?.html).not.toContain('Umbenannt')
    expect(printed.at(-1)?.html).toContain('Marco Petri, Elektro Beispiel GmbH')
  })

  it('goes out once at a time, and again once it is back', async () => {
    const made = await keyIn(area.north)
    const copy = made.copies[0]?.id ?? ''
    const issue = (await issued(made.key, copy).expect(201)).body as { id: string }
    const twice = await issued(made.key, copy).expect(409)

    expect((twice.body as { message: string }).message).toContain('schon ausgegeben')

    await ended(issue.id, { kind: 'returned', endedOn: today(), path: drawing }).expect(201)
    await issued(made.key, copy).expect(201)
  })

  it('is handed out from the Objektleitung on and in the own areas', async () => {
    const made = await keyIn(area.north)
    const copy = made.copies[0]?.id ?? ''

    await issued(made.key, copy, {}, by('u-tech')).expect(403)
    await issued(made.key, copy, {}, by('u-house')).expect(404)
    await issued(made.key, copy, {}, by('u-lead')).expect(201)
  })

  it('goes to a person of the operator with an access, or a firm of the list', async () => {
    const made = await keyIn(area.north)
    const copy = made.copies[0]?.id ?? ''
    const stranger = await issued(made.key, copy, {
      recipientKind: 'staff',
      recipientUserId: 'u-nobody',
      contractorId: undefined,
    }).expect(422)

    expect((stranger.body as { message: string }).message).toBe(
      'Diese Person hat keinen Zugang bei diesem Betreiber.',
    )

    const unsigned = await issued(made.key, copy, { path: null }).expect(422)

    expect((unsigned.body as { message: string }).message).toContain('Unterschrift')

    // Nobody who no longer works here: blocked, or past the last day.
    await admin.query(
      `insert into auth_users (id, name, email) values ('u-gone', 'Ehemals Hier', 'gone@beispiel.example')
       on conflict do nothing`,
    )
    await admin.query(
      `insert into memberships (tenant_id, user_id, roles, blocked_at)
       values ($1, 'u-gone', '{site_management}', now()) on conflict do nothing`,
      [small],
    )
    await issued(made.key, copy, {
      recipientKind: 'staff',
      recipientUserId: 'u-gone',
      contractorId: undefined,
      personName: 'Ehemals Hier',
    }).expect(422)

    // Nor past the last day, nor an access from outside with its limits.
    await admin.query(
      `insert into auth_users (id, name, email)
       values ('u-ended', 'Abgelaufen', 'ended@beispiel.example'),
              ('u-outside', 'Von Außen', 'outside@beispiel.example')
       on conflict do nothing`,
    )
    await admin.query(
      `insert into memberships (tenant_id, user_id, roles, last_day)
       values ($1, 'u-ended', '{site_management}', '2020-01-01'),
              ($1, 'u-outside', '{auditor}', null) on conflict do nothing`,
      [small],
    )
    await admin.query(
      `insert into member_limit_properties (tenant_id, user_id, property_id)
       values ($1, 'u-outside', $2) on conflict do nothing`,
      [small, made.property],
    )

    for (const userId of ['u-ended', 'u-outside']) {
      await issued(made.key, copy, {
        recipientKind: 'staff',
        recipientUserId: userId,
        contractorId: undefined,
        personName: 'Jemand',
      }).expect(422)
    }

    const offered = (
      await http().get('/key-issues/people').set(testIdentityHeader, by('u-site')).expect(200)
    ).body as { userId: string }[]

    expect(offered.map((person) => person.userId)).toContain('u-tech')

    for (const userId of ['u-gone', 'u-ended', 'u-outside']) {
      expect(offered.map((person) => person.userId)).not.toContain(userId)
    }

    await issued(made.key, copy, {
      recipientKind: 'staff',
      recipientUserId: 'u-tech',
      contractorId: undefined,
      personName: 'Tobias Wendt',
    }).expect(201)
  })

  it('stays as it was written, for every role and the owner of the tables alike', async () => {
    const made = await keyIn(area.north)
    const issue = (await issued(made.key, made.copies[0]?.id ?? '').expect(201)).body as {
      id: string
    }

    await expect(
      admin.query("update key_issues set person_name = 'Jemand anderes' where id = $1", [issue.id]),
    ).rejects.toMatchObject({ code: 'HT024' })
    await expect(
      database.forTenant({ tenantId: small, userId: 'u-lead' }, (tx) =>
        tx.execute(sql`delete from key_issues where id = ${issue.id}`),
      ),
    ).rejects.toMatchObject({ cause: { code: 'HT024' } })
  })

  it('keeps a copy that was handed out, and the key and system with one out', async () => {
    const made = await keyIn(area.north)
    const copy = made.copies[0]?.id ?? ''

    await issued(made.key, copy).expect(201)
    await http()
      .delete(`/keys/${made.key}/copies/${copy}`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(409)
    await http().delete(`/keys/${made.key}`).set(testIdentityHeader, by('u-lead')).expect(409)
  })

  it('keeps a copy that is out when its property is removed, until it is back', async () => {
    const made = await keyIn(area.north)
    const issue = (await issued(made.key, made.copies[0]?.id ?? '').expect(201)).body as {
      id: string
    }
    const refused = await http()
      .delete(`/properties/${made.property}`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(409)

    expect((refused.body as { message: string }).message).toContain('ausgegebenes Exemplar')

    await ended(issue.id, { kind: 'returned', endedOn: today(), path: drawing }).expect(201)
    await http()
      .delete(`/properties/${made.property}`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(200)
  })

  it('names a person of the operator on the receipt by their account, not by the form', async () => {
    const made = await keyIn(area.north)
    const issue = (
      await issued(made.key, made.copies[0]?.id ?? '', {
        recipientKind: 'staff',
        recipientUserId: 'u-tech',
        contractorId: undefined,
        personName: 'Jemand anderes',
      }).expect(201)
    ).body as { id: string }

    await http()
      .get(`/key-issues/${issue.id}/pdf`)
      .set(testIdentityHeader, by('u-site'))
      .expect(200)

    expect(printed.at(-1)?.html).toContain('Tobias Wendt')
    expect(printed.at(-1)?.html).not.toContain('Jemand anderes')

    const page = (await http().get(`/keys/${made.key}`).set(testIdentityHeader, by('u-site')))
      .body as { copies: { issue: { recipient: string } | null }[] }

    expect(page.copies[0]?.issue?.recipient).toBe('Tobias Wendt')
  })

  it('finds the person of a firm a copy went to in the information to a person', async () => {
    const made = await keyIn(area.north)

    await issued(made.key, made.copies[0]?.id ?? '', { personName: 'Ilse Quittenbaum' }).expect(201)

    const matches = (
      await http()
        .get('/settings/subject-access/matches?term=quittenbaum')
        .set(testIdentityHeader, by('u-lead'))
        .expect(200)
    ).body as { part: string }[]

    expect(matches.map((match) => match.part)).toContain('keyReceipts')
  })
})

describe('taking a copy back (#656)', () => {
  it('records a loss, which marks the copy lost and blocks its label', async () => {
    const made = await keyIn(area.north)
    const copy = made.copies[0]?.id ?? ''

    await http()
      .post(`/keys/${made.key}/labels/print`)
      .set(testIdentityHeader, by('u-lead'))
      .send({})
      .expect(200)

    const issue = (await issued(made.key, copy).expect(201)).body as { id: string }

    await ended(issue.id, {
      kind: 'lost',
      endedOn: today(),
      lostReason: 'In der Turnhalle',
    }).expect(201)

    const { rows } = await admin.query<{ lost_reason: string; blocked: boolean }>(
      `select c.lost_reason, l.blocked_at is not null as blocked
         from key_copies c join key_copy_labels l on l.copy_id = c.id where c.id = $1`,
      [copy],
    )

    expect(rows[0]).toEqual({ lost_reason: 'In der Turnhalle', blocked: true })
    await issued(made.key, copy).expect(409)

    // The information to whoever recorded the loss names its day and the reason they wrote.
    const access = (
      await http()
        .get('/settings/subject-access/people/u-site?format=json')
        .set(testIdentityHeader, by('u-lead'))
        .expect(200)
    ).body as { parts: { key: string; rows: Record<string, unknown>[] }[] }
    const lost = access.parts
      .find((part) => part.key === 'keys')
      ?.rows.find((row) => row['what'] === 'als verloren eingetragen')

    expect(lost).toMatchObject({ day: today(), reason: 'In der Turnhalle' })
  })

  it('stands in the information to whoever got it with their signature and its end, and to whoever handed it out without', async () => {
    const made = await keyIn(area.north)
    const copy = made.copies[0]?.id ?? ''
    const issue = (
      await issued(made.key, copy, {
        recipientKind: 'staff',
        recipientUserId: 'u-tech',
        contractorId: null,
        personName: 'Tobias Wendt',
      }).expect(201)
    ).body as { id: string }

    await ended(issue.id, { kind: 'returned', endedOn: today(), path: drawing }).expect(201)

    const keysOf = async (userId: string) =>
      (
        (
          await http()
            .get(`/settings/subject-access/people/${userId}?format=json`)
            .set(testIdentityHeader, by('u-lead'))
            .expect(200)
        ).body as { parts: { key: string; rows: Record<string, unknown>[] }[] }
      ).parts
        .find((part) => part.key === 'keys')
        ?.rows.filter((row) => row['place'] === `Schulzentrum ${made.property.slice(-6)}`) ?? []

    expect(await keysOf('u-tech')).toEqual([
      // The JSON says where the signature is; the PDF draws it.
      expect.objectContaining({ what: 'bekommen', drawing: drawingInThePrint, day: null }),
      expect.objectContaining({ what: 'zurückgegeben', drawing: null, day: today(), reason: null }),
    ])
    expect(await keysOf('u-site')).toEqual([
      expect.objectContaining({ what: 'ausgegeben', drawing: null }),
      // Who took it back finds their own signature there.
      expect.objectContaining({ what: 'zurückgenommen', drawing: drawingInThePrint, day: today() }),
    ])

    // Lost, recorded by somebody else with a reason: the recipient learns the day, not the reason.
    const lostIssue = (
      await issued(made.key, made.copies[1]?.id ?? '', {
        recipientKind: 'staff',
        recipientUserId: 'u-tech',
        contractorId: null,
        personName: 'Tobias Wendt',
      }).expect(201)
    ).body as { id: string }

    await ended(lostIssue.id, {
      kind: 'lost',
      endedOn: today(),
      lostReason: 'In der Turnhalle',
    }).expect(201)

    const lost = (await keysOf('u-tech')).filter((row) => row['what'] === 'verloren')

    expect(lost).toEqual([expect.objectContaining({ day: today(), reason: null, drawing: null })])
  })

  it('stands once in the information to a person who took their own copy back', async () => {
    const made = await keyIn(area.north)
    const issue = (
      await issued(made.key, made.copies[0]?.id ?? '', {
        recipientKind: 'staff',
        recipientUserId: 'u-site',
        contractorId: null,
        personName: 'Dennis Roth',
      }).expect(201)
    ).body as { id: string }

    await ended(issue.id, { kind: 'returned', endedOn: today(), path: drawing }).expect(201)

    const rows = (
      (
        await http()
          .get('/settings/subject-access/people/u-site?format=json')
          .set(testIdentityHeader, by('u-lead'))
          .expect(200)
      ).body as { parts: { key: string; rows: Record<string, unknown>[] }[] }
    ).parts
      .find((part) => part.key === 'keys')
      ?.rows.filter((row) => row['place'] === `Schulzentrum ${made.property.slice(-6)}`)

    expect(rows?.map((row) => row['what']).sort()).toEqual([
      'ausgegeben',
      'bekommen',
      'zurückgenommen',
    ])
  })

  it('stands in the log of its key with its end, without the drawing or the receipt', async () => {
    const made = await keyIn(area.north)
    const issue = (await issued(made.key, made.copies[0]?.id ?? '').expect(201)).body as {
      id: string
    }

    await ended(issue.id, { kind: 'returned', endedOn: today(), path: drawing }).expect(201)

    const log = await http()
      .get(`/audit/changes?table=keys&record=${made.key}`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(200)
    const tables = (log.body as { changes: { table: string }[] }).changes.map(
      (change) => change.table,
    )

    expect(tables).toContain('key_issues')
    expect(tables).toContain('key_returns')
    expect(JSON.stringify(log.body)).not.toContain(drawing)
    expect(JSON.stringify(log.body)).not.toContain('alle Räume der Liegenschaft')
  })

  it('ends once, not before it went out, with a signature or a reason', async () => {
    const made = await keyIn(area.north)
    const issue = (await issued(made.key, made.copies[0]?.id ?? '').expect(201)).body as {
      id: string
    }

    await ended(issue.id, { kind: 'returned', endedOn: today() }).expect(422)
    await ended(issue.id, { kind: 'lost', endedOn: today() }).expect(422)
    await ended(issue.id, { kind: 'returned', endedOn: '2000-01-01', path: drawing }).expect(422)
    await ended(issue.id, { kind: 'returned', endedOn: today(), path: drawing }).expect(201)
    await ended(issue.id, { kind: 'returned', endedOn: today(), path: drawing }).expect(409)
    await ended(
      issue.id,
      { kind: 'returned', endedOn: today(), path: drawing },
      by('u-tech'),
    ).expect(403)
  })
})

describe('a copy handed out on a device (#656)', () => {
  it('reaches the devices of whoever hands out, with the copies and their labels', async () => {
    const made = await keyIn(area.north)

    expect((await pulled('u-site', 'key_copies')).map((row) => row['id'])).toEqual(
      expect.arrayContaining(made.copies.map((copy) => copy.id)),
    )
    expect(await pulled('u-tech', 'key_copies')).toEqual([])
    expect(await pulled('u-house', 'key_copies')).toEqual([])
  })

  it('travels with the sync, is written by the person sending, and is frozen there', async () => {
    const made = await keyIn(area.north, 5)
    const copy = made.copies[1]?.id ?? ''
    const sent = (
      recordId: string,
      named: object[] = [],
      signedAt = new Date().toISOString(),
      copyOf = copy,
    ) =>
      http()
        .post('/sync')
        .set(testIdentityHeader, onDevice(by('u-site'), 'phone'))
        .send({
          deviceId: 'phone',
          operations: [
            {
              id: newId<'operation'>(),
              entity: 'key_issues',
              recordId,
              kind: 'create',
              baseVersion: null,
              // A field named again is sent as named.
              patches: [
                ...[
                  { field: 'copyId', from: null, to: copyOf },
                  { field: 'recipientKind', from: null, to: 'contractor' },
                  { field: 'contractorId', from: null, to: firm },
                  { field: 'personName', from: null, to: 'Marco Petri' },
                  { field: 'path', from: null, to: drawing },
                  { field: 'signedAt', from: null, to: signedAt },
                ].filter(
                  (patch) =>
                    !named.some((other) => (other as { field: string }).field === patch.field),
                ),
                ...named,
              ],
              recordedAt: new Date().toISOString(),
            },
          ],
        })
    const first = newId<'key-issue'>()

    // A device that names who handed it out is not believed: the server writes that.
    const named = (
      await sent(newId<'key-issue'>(), [{ field: 'issuedBy', from: null, to: 'u-lead' }]).expect(
        201,
      )
    ).body as { receipts: { outcome: string; reason?: string }[] }

    expect(named.receipts[0]).toMatchObject({ outcome: 'conflict', reason: 'set_by_server' })

    // Signed far ahead of the server, or long ago: not taken (#656). Ahead it
    // would hold the copy out until then, long ago bring its receipt early to
    // its three years.
    // And a quarter of an hour before the copy was made, a moment ago: a
    // conflict about this one, not a refusal of the whole transmission.
    const day = 24 * 60 * 60 * 1000

    for (const offset of [40 * day, -40 * day, -15 * 60 * 1000]) {
      const odd = newId<'key-issue'>()
      const moment = new Date(Date.now() + offset).toISOString()
      const refused = (await sent(odd, [], moment).expect(201)).body as {
        receipts: { outcome: string }[]
      }

      expect(refused.receipts[0]?.outcome).not.toBe('applied')

      const { rows: none } = await admin.query('select 1 from key_issues where id = $1', [odd])

      expect(none).toEqual([])
    }

    await sent(first).expect(201)

    const { rows } = await admin.query<{ issued_by: string; frozen: boolean }>(
      'select issued_by, state is not null as frozen from key_issues where id = $1',
      [first],
    )

    expect(rows[0]).toEqual({ issued_by: 'u-site', frozen: true })

    // A clock a few minutes slow, on a copy made a moment ago: taken, as
    // the database takes it, not refused with the whole transmission.
    const slow = newId<'key-issue'>()
    const fewMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString()
    const taken = (await sent(slow, [], fewMinutesAgo, made.copies[0]?.id ?? '').expect(201))
      .body as { receipts: { outcome: string }[] }

    expect(taken.receipts[0]?.outcome).toBe('applied')

    // A copy named in capitals is the same copy, signed before it was made,
    // and a person of the operator with a firm beside: conflicts about these,
    // not refusals of the whole transmission.
    const shouted = (
      await sent(
        newId<'key-issue'>(),
        [],
        new Date(Date.now() - 15 * 60 * 1000).toISOString(),
        (made.copies[2]?.id ?? '').toUpperCase(),
      ).expect(201)
    ).body as { receipts: { outcome: string }[] }

    expect(shouted.receipts[0]?.outcome).toBe('conflict')

    // On free copies, so that nothing but the recipient is wrong.
    const mixed = (
      await sent(
        newId<'key-issue'>(),
        [{ field: 'recipientUserId', from: null, to: 'u-tech' }],
        undefined,
        made.copies[3]?.id ?? '',
      ).expect(201)
    ).body as { receipts: { outcome: string; fields?: string[] }[] }

    expect(mixed.receipts[0]).toMatchObject({ outcome: 'conflict', fields: ['recipientUserId'] })

    const staffWithFirm = (
      await sent(
        newId<'key-issue'>(),
        [
          { field: 'recipientKind', from: null, to: 'staff' },
          { field: 'recipientUserId', from: null, to: 'u-tech' },
        ],
        undefined,
        made.copies[4]?.id ?? '',
      ).expect(201)
    ).body as { receipts: { outcome: string; fields?: string[] }[] }

    // A moment the database cannot hold at all: a conflict, not a failure.
    for (const moment of ['+010000-01-01T00:00:00.000Z', '0000-01-01T00:00:00.000Z']) {
      const absurd = (
        await sent(newId<'key-issue'>(), [], moment, made.copies[2]?.id ?? '').expect(201)
      ).body as { receipts: { outcome: string; fields?: string[] }[] }

      expect(absurd.receipts[0]).toMatchObject({ outcome: 'conflict', fields: ['signedAt'] })
    }

    // A firm named by something that is no identifier: a conflict as well.
    const noFirm = (
      await sent(
        newId<'key-issue'>(),
        [{ field: 'contractorId', from: null, to: 'not-a-uuid' }],
        undefined,
        made.copies[2]?.id ?? '',
      ).expect(201)
    ).body as { receipts: { outcome: string; fields?: string[] }[] }

    expect(noFirm.receipts[0]).toMatchObject({ outcome: 'conflict', fields: ['contractorId'] })
    expect(staffWithFirm.receipts[0]).toMatchObject({
      outcome: 'conflict',
      fields: ['contractorId'],
    })

    // The same copy once more, from a device that was away: a conflict, not a second.
    const again = (await sent(newId<'key-issue'>()).expect(201)).body as {
      receipts: { outcome: string }[]
    }

    expect(again.receipts[0]?.outcome).toBe('conflict')
  })
})

describe('the receipts past their time (#656)', () => {
  it('go when the Leitung confirms, three years after the end of the year they ended', async () => {
    const made = await keyIn(area.north)
    const issue = (await issued(made.key, made.copies[0]?.id ?? '').expect(201)).body as {
      id: string
    }

    await ended(issue.id, { kind: 'returned', endedOn: today(), path: drawing }).expect(201)
    await http()
      .post('/settings/record-retention/key-receipts')
      .set(testIdentityHeader, by('u-lead'))
      .send({ issueIds: [issue.id] })
      .expect(400)

    await pastTheLocks("update key_returns set ended_on = '2020-06-01' where issue_id = $1", [
      issue.id,
    ])

    const proposals = (
      await http()
        .get('/settings/record-retention/proposals')
        .set(testIdentityHeader, by('u-lead'))
        .expect(200)
    ).body as { keyReceipts: { issueId: string; keptUntil: string }[] }

    expect(proposals.keyReceipts).toContainEqual(
      expect.objectContaining({ issueId: issue.id, keptUntil: '2023-12-31' }),
    )

    await http()
      .post('/settings/record-retention/key-receipts')
      .set(testIdentityHeader, by('u-site'))
      .send({ issueIds: [issue.id] })
      .expect(403)
    const before = await namedReceipts('u-site')

    await http()
      .post('/settings/record-retention/key-receipts')
      .set(testIdentityHeader, by('u-lead'))
      .send({ issueIds: [issue.id] })
      .expect(201)

    const { rows } = await admin.query<{ left: number }>(
      `select (select count(*) from key_issues where id = $1)::int
            + (select count(*) from key_returns where issue_id = $1)::int as left`,
      [issue.id],
    )

    expect(rows[0]?.left).toBe(0)

    // Counted, so that a device that held the receipt lets it go as well.
    const { rows: counted } = await admin.query<{ removed: number }>(
      `select coalesce(sum(removed_count), 0)::int as removed from retention_removals
        where tenant_id = $1 and kind = 'key_receipt'`,
      [small],
    )

    expect(counted[0]?.removed).toBeGreaterThanOrEqual(1)
    expect(await namedReceipts('u-site')).not.toBe(before)
  })
})

/** What a device of a person names the handings out by, at a pull. */
async function namedReceipts(userId: string): Promise<string | undefined> {
  return database.forTenant({ tenantId: small, userId }, async (tx) => {
    const scope = pullScope(await deviceScope(tx, userId), { holds: () => true })

    return scope.narrowed?.['key_issues']
  })
}

function today(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date())
}

describe('the copies out, overdue and lost (#657)', () => {
  /** Hands a copy out to a person of the operator, past the application if it is to be overdue. */
  async function out(key: string, copy: string, recipient: string, overdue = false) {
    const issue = (
      await issued(key, copy, {
        recipientKind: 'staff',
        recipientUserId: recipient,
        contractorId: null,
        personName: recipient,
        dueOn: '2099-12-31',
      }).expect(201)
    ).body as { id: string }

    if (overdue) {
      await pastTheLocks('update key_issues set due_on = current_date - 1 where id = $1', [
        issue.id,
      ])
    }

    return issue.id
  }

  it('lists every copy out to who may see them all, with its state, and to nobody else', async () => {
    const made = await keyIn(area.north, 4)
    const [onTime, late, back, lost] = made.copies.map((copy) => copy.id)
    const onTimeIssue = await out(made.key, onTime ?? '', 'u-tech')
    const lateIssue = await out(made.key, late ?? '', 'u-tech', true)
    const backIssue = await out(made.key, back ?? '', 'u-tech')
    const lostIssue = await out(made.key, lost ?? '', 'u-tech')

    await ended(backIssue, { kind: 'returned', endedOn: today(), path: drawing }).expect(201)
    await ended(lostIssue, { kind: 'lost', endedOn: today(), lostReason: 'Verloren' }).expect(201)

    const listed = (
      await http().get('/key-issues').set(testIdentityHeader, by('u-lead')).expect(200)
    ).body as { issueId: string; state: string; person: string; detail: string | null }[]
    const stateOf = new Map(listed.map((entry) => [entry.issueId, entry.state]))

    // Under the person of the operator, their role, as the board draws it.
    expect(listed.find((entry) => entry.issueId === onTimeIssue)).toMatchObject({
      person: 'Tobias Wendt',
      detail: 'Haustechnik',
    })

    expect(stateOf.get(onTimeIssue)).toBe('out')
    expect(stateOf.get(lateIssue)).toBe('overdue')
    expect(stateOf.get(lostIssue)).toBe('lost')
    expect(stateOf.has(backIssue)).toBe(false)

    for (const path of ['/key-issues', '/key-issues/table?format=csv']) {
      const refused = await http().get(path).set(testIdentityHeader, by('u-site')).expect(403)

      expect(refused.body.message).toBe(missingRight('key.overview'))
    }

    const table = await http()
      .get('/key-issues/table?format=csv')
      .set(testIdentityHeader, by('u-lead'))
      .expect(200)

    expect(table.text).toContain('Überfällig')

    // The table holds what the screen narrows to. A second property with a
    // system of its own and an overdue copy, which no narrowing to the first
    // lets in.
    const other = await keyIn(area.north, 1)

    await out(other.key, other.copies[0]?.id ?? '', 'u-tech', true)

    const rowsOf = async (query: string) =>
      (
        await http()
          .get(`/key-issues/table?format=csv&state=overdue${query}`)
          .set(testIdentityHeader, by('u-lead'))
          .expect(200)
      ).text
        .trim()
        .split(/\r?\n/)
        .slice(1)
        .filter(
          (line) =>
            line.includes(made.property.slice(-6)) || line.includes(other.property.slice(-6)),
        )

    expect(await rowsOf('')).toHaveLength(2)

    for (const query of [
      `&propertyId=${made.property}`,
      `&systemId=${made.system}`,
      `&propertyId=${made.property.toUpperCase()}`,
    ]) {
      const lines = await rowsOf(query)

      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(made.property.slice(-6))
    }

    for (const wrong of [
      'state=out',
      'propertyId=nope',
      'systemId=1',
      'state=overdue&state=lost',
    ]) {
      await http()
        .get(`/key-issues/table?format=csv&${wrong}`)
        .set(testIdentityHeader, by('u-lead'))
        .expect(400)
    }
  })

  it('shows a person the copies they hold, also where they see no area', async () => {
    // u-house sees the south only, and holds a copy of a key in the north.
    const made = await keyIn(area.north, 2)
    const [held, other] = made.copies.map((copy) => copy.id)
    const heldIssue = await out(made.key, held ?? '', 'u-house')

    await out(made.key, other ?? '', 'u-tech')

    const mine = (
      await http().get('/key-issues/mine').set(testIdentityHeader, by('u-house')).expect(200)
    ).body as { issueId: string }[]

    expect(mine.map((entry) => entry.issueId)).toEqual([heldIssue])
  })

  it('has a deadline on the day it is due back, until it is back', async () => {
    const made = await keyIn(area.north, 1)
    const issue = await out(made.key, made.copies[0]?.id ?? '', 'u-tech')
    const job = { database, catalogue: catalogueOf(probeCatalogueBundle), now: () => new Date() }
    const deadlines = async () =>
      (
        await admin.query<{ status: string }>(
          "select status from deadlines where key_issue_id = $1 and status <> 'dropped'",
          [issue],
        )
      ).rows

    await runDeadlinesOf(job, small, new Date())
    expect(await deadlines()).toHaveLength(1)

    // Who holds the copy, only to whoever may see keys: the deadline alone does not say.
    const listed = async (header: string) =>
      (
        (
          await http()
            .get('/deadlines?kind=key_issue.due&status=open')
            .set(testIdentityHeader, header)
            .expect(200)
        ).body as { rows: { keyIssue?: { id: string; recipient: string; copy: string } }[] }
      ).rows.find((row) => row.keyIssue?.id === issue)?.keyIssue
    const deadlinesOnly = JSON.stringify({
      userId: 'u-lead',
      tenantId: small,
      roles: ['management'],
      rights: ['deadline.read'],
    })

    expect(await listed(by('u-lead'))).toMatchObject({ recipient: 'Tobias Wendt', copy: 'T-03/1' })
    expect(await listed(deadlinesOnly)).toMatchObject({ recipient: '', copy: '' })

    // Nor in the label every reader gets and searches.
    const found = async (query: string) =>
      (
        (
          await http()
            .get(`/deadlines?kind=key_issue.due&status=open${query}`)
            .set(testIdentityHeader, deadlinesOnly)
            .expect(200)
        ).body as { rows: { keyIssue?: { id: string }; source?: { label: string } }[] }
      ).rows.filter((row) => row.keyIssue?.id === issue)

    expect((await found('')).map((row) => row.source?.label)).toEqual(['Schlüssel'])
    expect(await found('&search=T-03%2F1')).toEqual([])

    // The deadline moves with the handing out when its property changes its area.
    await admin.query('update properties set area_id = $1 where id = $2', [
      area.south,
      made.property,
    ])

    const { rows: moved } = await admin.query<{ area_id: string }>(
      'select area_id from deadlines where key_issue_id = $1',
      [issue],
    )

    expect(moved.map((row) => row.area_id)).toEqual([area.south])

    await ended(issue, { kind: 'returned', endedOn: today(), path: drawing }).expect(201)
    await runDeadlinesOf(job, small, new Date())
    expect(await deadlines()).toEqual([])

    // And goes with it once the receipt is removed, as it is after its retention.
    await admin.query('delete from key_returns where issue_id = $1', [issue])
    await admin.query('delete from key_issues where id = $1', [issue])

    const { rows: left } = await admin.query('select 1 from deadlines where key_issue_id = $1', [
      issue,
    ])

    expect(left).toEqual([])
  })

  it('names the overdue copies of its property in the situation of a building, to who sees keys', async () => {
    const made = await keyIn(area.north, 2)
    const [late, onTime] = made.copies.map((copy) => copy.id)

    await out(made.key, late ?? '', 'u-tech', true)
    await out(made.key, onTime ?? '', 'u-tech')

    const { rows } = await admin.query<{ id: string }>(
      `insert into buildings (tenant_id, property_id, area_id, name, kinds)
       select tenant_id, property_id, area_id, 'Haus A', '{school}' from keys where id = $1
       returning id`,
      [made.key],
    )
    const building = rows[0]?.id ?? ''
    const situation = async (header: string) =>
      (
        await http()
          .get(`/overview/buildings/${building}`)
          .set(testIdentityHeader, header)
          .expect(200)
      ).body as { overdueKeys: unknown[] | null }

    expect((await situation(by('u-site'))).overdueKeys).toHaveLength(1)
    expect((await situation(by('u-tech'))).overdueKeys).toBeNull()
  })
})

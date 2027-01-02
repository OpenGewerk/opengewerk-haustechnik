import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  addDays,
  catalogueOf,
  recordRetentionKinds,
  recordRetentionYears,
  type RecordRetentionProposals,
  type RoleKey,
  shippedRoles,
  type TenantId,
} from '@opengewerk/haustechnik-domain'
import { Database, FileStore, newId } from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { Pool } from 'pg'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  applicationDatabaseUrl,
  connect,
  resetToMigrated,
  testIdentityHeader,
} from '../database/test-database.js'
import { leastState, nextEvidenceNumber } from '../database/test-evidence.js'
import { runDeadlinesOf } from '../deadlines/engine.js'
import { activityRetentionSource, defectRetentionSource } from '../deadlines/sources.js'
import { askedAlone } from '../deadlines/test-sources.js'
import { dayInGermany } from '../today.js'
import { stateFingerprint } from '../evidence/fingerprint.js'
import { removeAfterRetention } from '../retention/removal.js'
import { deviceScope, pullScope } from '../sync/device-scope.js'
import { ApiModule } from './api.module.js'
import { as, onDevice, testIdentities } from './test-identity.js'

/**
 * What hangs on no evidence and its own retention (#412, section 2.6 of the
 * concept, decided on 21.10.2026). An activity without evidence becomes its
 * shell six years from the end of the year it ended, a remedied defect loses
 * its content five years after it was remedied, both on the confirmation of
 * whoever leads; a task done goes a year after, the person at a reading, a
 * booking and a material three years after, on the pass of the deadlines.
 * The database counts every end and refuses every other way.
 */

const tenant = newId<'tenant'>() as TenantId

const people: Readonly<Record<string, RoleKey>> = {
  'u-lead': 'management',
  'u-duties': 'technical_management',
  'u-site': 'technician',
  // Leads, and sees the southern area alone.
  'u-south': 'management',
}

const catalogue = catalogueOf(probeCatalogueBundle)

let admin: Pool
let database: Database
let app: INestApplication
const folder = mkdtempSync(join(tmpdir(), 'retention-beyond-evidence-'))

/** The places: an asset in the north, one in a building with the southern area of its own. */
const place = { property: '', north: '', south: '', assetNorth: '', assetSouth: '' }
const duty = { north: '', south: '' }

function http() {
  return request(app.getHttpServer())
}

function by(userId: string): string {
  return as(tenant, userId, people[userId] as RoleKey)
}

async function one<T>(query: string, values: unknown[] = []): Promise<T> {
  return (await admin.query(query, values)).rows[0] as T
}

/** The entries of the change log of one record. */
async function logged(table: string, id: string): Promise<number> {
  return Number(
    (
      await admin.query<{ n: string }>(
        'select count(*) as n from audit_entries where table_name = $1 and record_id = $2',
        [table, id],
      )
    ).rows[0]?.n,
  )
}

/**
 * What the database answers a statement of a person, of nobody, or of the
 * pass of the deadlines, which says so (#542): its class, or that it wrote.
 */
async function refusalOf(
  userId: string | null | 'the pass',
  statement: ReturnType<typeof sql>,
): Promise<unknown> {
  try {
    await database.forTenant(
      userId === null || userId === 'the pass'
        ? { tenantId: tenant, reason: 'probe' }
        : { tenantId: tenant, userId },
      async (tx) => {
        await tx.execute(sql`select set_config('app.all_areas', 'on', true)`)

        if (userId === 'the pass') {
          await tx.execute(sql`select set_config('app.deadline_run', 'on', true)`)
        }

        await tx.execute(statement)
      },
    )
  } catch (error) {
    return (
      (error as { cause?: { code?: string }; code?: string }).cause?.code ??
      (error as { code?: string }).code
    )
  }

  return 'written'
}

/** A record made through its route, whose id the answer gives. */
async function made(
  path: string,
  body: object,
  method: 'post' | 'patch' = 'post',
  userId = 'u-duties',
) {
  const answer = await http()[method](path).set(testIdentityHeader, by(userId)).send(body)

  if (answer.status >= 300) {
    throw new Error(`${path}: ${JSON.stringify(answer.body)}`)
  }

  return answer.body.id as string
}

/** A day no retention has run out since, in whatever year the tests run. */
const lately = addDays(dayInGermany(), -100)

/**
 * An inspection at an asset, closed as not performed on a day the owner
 * writes, as for a row from before; with a note in its duty and a document.
 */
async function closedInspection(assetId: string, endedOn: string, title = 'Sichtkontrolle') {
  const { id } = await one<{ id: string }>(
    `insert into activities (tenant_id, property_id, area_id, asset_id, kind, title, status,
                             closing_reason, responsible_user_id, ended_on)
     select tenant_id, property_id, area_id, id, 'inspection', $2, 'not_performed',
            'Anlage außer Betrieb, Herr Maier informiert.', 'u-duties', $3
       from assets where id = $1
     returning id`,
    [assetId, title, endedOn],
  )

  return id
}

/** An evidence of a duty in an activity, put in past the application. */
async function evidenceOf(dutyId: string, activityId: string) {
  const number = nextEvidenceNumber()
  const state = leastState(number, '2019-03-14', 'without_defects')

  await admin.query(
    `insert into evidence (tenant_id, property_id, area_id, duty_id, activity_id, performed_on, result,
                           number, origin, examiner, examiner_organisation, written_by, state, fingerprint)
     select tenant_id, property_id, area_id, id, $2, '2019-03-14', 'without_defects', $3, 'report',
            'Erika Muster', 'Prüfstelle Süd', 'u-duties', $4, $5
       from duties where id = $1`,
    [dutyId, activityId, number, JSON.stringify(state), stateFingerprint(state)],
  )
}

/** A defect at an asset, remedied on a day the owner writes, with a photo whose file nothing else names. */
async function remediedDefect(assetId: string, remediedOn: string) {
  const defect = await one<{ id: string }>(
    `insert into defects (tenant_id, property_id, area_id, asset_id, description, found_on, status,
                          remedied_on, checked_on, check_note)
     select tenant_id, property_id, area_id, id, 'Tür im Keller bei Frau Huber schleift', '2018-11-02',
            'verified', $2, $2, 'Von Herrn Maier nachgeprüft'
       from assets where id = $1
     returning id`,
    [assetId, remediedOn],
  )
  const photo = await one<{ id: string }>(
    `insert into attachments (tenant_id, property_id, area_id, defect_id, title)
     select tenant_id, property_id, area_id, id, 'Foto der Tür bei Frau Huber' from defects where id = $1
     returning id`,
    [defect.id],
  )
  const file = photo.id.replaceAll('-', '').repeat(2)

  await admin.query(
    `insert into files (tenant_id, sha256, size_bytes, media_type)
     select tenant_id, $2, 1, 'image/jpeg' from attachments where id = $1`,
    [photo.id, file],
  )
  await admin.query(
    `insert into attachment_versions (tenant_id, attachment_id, sha256, file_name, media_type, size_bytes)
     select tenant_id, id, $2, 'tuer-huber.jpg', 'image/jpeg', 1 from attachments where id = $1`,
    [photo.id, file],
  )

  return { id: defect.id, photo: photo.id, file }
}

/** What a device of a person names the tasks by, at a pull. */
async function namedTasks(userId: string): Promise<string | undefined> {
  return database.forTenant({ tenantId: tenant, userId }, async (tx) => {
    const scope = pullScope(await deviceScope(tx, userId), { holds: () => true })

    return scope.narrowed?.['tasks']
  })
}

function proposals(userId: string) {
  return http().get('/settings/record-retention/proposals').set(testIdentityHeader, by(userId))
}

function emptyActivities(userId: string, activityIds: readonly string[]) {
  return http()
    .post('/settings/record-retention/activity-emptyings')
    .set(testIdentityHeader, by(userId))
    .send({ activityIds })
}

function emptyDefects(userId: string, defectIds: readonly string[]) {
  return http()
    .post('/settings/record-retention/defect-emptyings')
    .set(testIdentityHeader, by(userId))
    .send({ defectIds })
}

beforeAll(async () => {
  admin = await connect()
  await resetToMigrated()
  await admin.query('insert into tenants (id, name) values ($1, $2)', [tenant, 'Probe'])

  for (const role of shippedRoles) {
    await admin.query(
      `insert into tenant_roles (tenant_id, key, label, rights, leads, second_factor)
       values ($1, $2, $3, $4, $5, $6)`,
      [tenant, role.key, role.label, [...role.rights], role.leads, role.secondFactor],
    )
  }

  for (const [userId, role] of Object.entries(people)) {
    await admin.query('insert into auth_users (id, name, email) values ($1, $2, $3)', [
      userId,
      userId,
      `${userId}@beispiel.example`,
    ])
    await admin.query('insert into memberships (tenant_id, user_id, roles) values ($1, $2, $3)', [
      tenant,
      userId,
      [role],
    ])
  }

  database = Database.connect(applicationDatabaseUrl())

  const built = await Test.createTestingModule({
    imports: [
      ApiModule.create(database, testIdentities, { catalogue, files: new FileStore(folder) }),
    ],
  }).compile()

  app = built.createNestApplication()
  await app.init()

  place.property = await made('/properties', {
    name: 'Werkhof Nord',
    street: 'Probeweg 1',
    postalCode: '68535',
    city: 'Edingen-Neckarhausen',
    federalState: 'DE-BW',
  })

  const north = await made(`/properties/${place.property}/buildings`, {
    name: 'Halle 1',
    kinds: ['school'],
  })
  const south = await made(`/properties/${place.property}/buildings`, {
    name: 'Halle 2',
    kinds: ['school'],
  })

  place.north = (
    await one<{ area_id: string }>('select area_id from properties where id = $1', [place.property])
  ).area_id
  place.south = await made('/areas', { name: 'Süd' }, 'post', 'u-lead')
  await made(`/buildings/${south}`, { ownAreaId: place.south }, 'patch', 'u-lead')
  await admin.query('delete from member_all_areas where tenant_id = $1 and user_id = $2', [
    tenant,
    'u-south',
  ])
  await admin.query('insert into member_areas (tenant_id, user_id, area_id) values ($1, $2, $3)', [
    tenant,
    'u-south',
    place.south,
  ])

  place.assetNorth = await made(`/buildings/${north}/assets`, {
    kind: 'probe.elevator',
    name: 'Aufzug Nord',
  })
  place.assetSouth = await made(`/buildings/${south}/assets`, {
    kind: 'probe.elevator',
    name: 'Aufzug Süd',
  })

  const dutyAt = async (assetId: string) =>
    (
      await one<{ id: string }>(
        `insert into duties (tenant_id, property_id, area_id, asset_id, label, basis, source_note,
                             counting, interval_months, confirmed_by)
         select tenant_id, property_id, area_id, id, 'Sichtkontrolle', 'own_decision', 'Hausordnung',
                'from_performance', 12, 'u-duties'
           from assets where id = $1
         returning id`,
        [assetId],
      )
    ).id

  duty.north = await dutyAt(place.assetNorth)
  duty.south = await dutyAt(place.assetSouth)

  await admin.query(`insert into stores (tenant_id, name) values ($1, 'Lager Nord')`, [tenant])
  await admin.query(
    `insert into articles (tenant_id, number, designation, unit) values ($1, 'ART-1', 'Dichtung', 'piece')`,
    [tenant],
  )
})

afterAll(async () => {
  await app.close()
  await database.close()
  await admin.end()
  rmSync(folder, { recursive: true, force: true })
})

describe('an activity without evidence', () => {
  it('is proposed and becomes its shell on the confirmation of whoever leads, six years from the end of its year', async () => {
    // Ended in 2019: kept to the end of 2025, gone from 2026.
    const id = await closedInspection(place.assetNorth, '2019-05-01')
    const before = await logged('activities', id)

    const proposed = await proposals('u-lead')

    expect(proposed.status).toBe(200)
    expect(
      (proposed.body as RecordRetentionProposals).activities.find(
        (proposal) => proposal.activityId === id,
      ),
    ).toMatchObject({ endedOn: '2019-05-01', retentionEndedOn: '2026-01-01', kind: 'Prüfung' })

    const confirmed = await emptyActivities('u-lead', [id])

    expect(confirmed.status).toBe(201)
    expect(
      await one(
        'select title, closing_reason, responsible_user_id, emptied_at is not null as emptied from activities where id = $1',
        [id],
      ),
    ).toEqual({
      title: 'Gelöscht nach Ablauf der Aufbewahrung',
      closing_reason: 'Gelöscht nach Ablauf der Aufbewahrung.',
      responsible_user_id: null,
      emptied: true,
    })
    expect(
      await one(
        'select confirmed_by, years, ended_on::text from activity_emptyings where activity_id = $1',
        [id],
      ),
    ).toEqual({ confirmed_by: 'u-lead', years: 6, ended_on: '2026-01-01' })
    // The log does not copy what went; the confirmation stands in it.
    expect(await logged('activities', id)).toBe(before)
  })

  it('is neither proposed nor emptied before the end of its retention', async () => {
    // Ended on the last day of a year six years ago: kept to the end of this one.
    const lastYearKept = Number(dayInGermany().slice(0, 4)) - 6
    const id = await closedInspection(place.assetNorth, `${String(lastYearKept)}-12-31`)

    expect(
      (await proposals('u-lead')).body.activities.map(
        (proposal: { activityId: string }) => proposal.activityId,
      ),
    ).not.toContain(id)

    const refused = await emptyActivities('u-lead', [id])

    expect(refused.status).toBe(409)
    expect(refused.body.message).toBe('Die Aufbewahrung dieses Vorgangs ist nicht abgelaufen.')
    expect(await one('select emptied_at from activities where id = $1', [id])).toEqual({
      emptied_at: null,
    })
  })

  it('is emptied only by whoever leads', async () => {
    const id = await closedInspection(place.assetNorth, '2018-02-01')

    expect((await emptyActivities('u-duties', [id])).status).toBe(403)
    // Past the route, the database refuses it as well.
    expect(
      await refusalOf(
        'u-duties',
        sql`insert into activity_emptyings (tenant_id, property_id, area_id, activity_id, confirmed_by)
            select tenant_id, property_id, area_id, id, 'u-duties' from activities where id = ${id}`,
      ),
    ).toBe('HT008')
    expect(await one('select emptied_at from activities where id = $1', [id])).toEqual({
      emptied_at: null,
    })
  })

  it('is none while it has an evidence, also one in an area the person who confirms does not see', async () => {
    // In the south, with an evidence of the northern duty.
    const id = await closedInspection(place.assetSouth, '2018-02-01', 'Mit Nachweis im Norden')

    await evidenceOf(duty.north, id)

    expect(
      (await proposals('u-south')).body.activities.map(
        (proposal: { activityId: string }) => proposal.activityId,
      ),
    ).not.toContain(id)
    expect((await emptyActivities('u-south', [id])).status).toBe(409)
    expect(await one('select emptied_at from activities where id = $1', [id])).toEqual({
      emptied_at: null,
    })
  })

  it('takes its day of ending from its status, whatever the application says', async () => {
    const { id } = await one<{ id: string }>(
      `insert into activities (tenant_id, property_id, area_id, asset_id, kind, title)
       select tenant_id, property_id, area_id, id, 'inspection', 'Offen' from assets where id = $1
       returning id`,
      [place.assetNorth],
    )

    expect(
      await refusalOf(
        'u-duties',
        sql`update activities set ended_on = '2001-01-01' where id = ${id}`,
      ),
    ).toBe('written')
    expect(await one('select ended_on from activities where id = $1', [id])).toEqual({
      ended_on: null,
    })
    expect(
      await refusalOf(
        'u-duties',
        sql`update activities set status = 'not_performed', closing_reason = 'Entfällt.', ended_on = '2001-01-01'
             where id = ${id}`,
      ),
    ).toBe('written')
    expect(
      await one(
        `select ended_on = (now() at time zone 'Europe/Berlin')::date as today from activities where id = $1`,
        [id],
      ),
    ).toEqual({ today: true })
  })
})

describe('the deadline of the end', () => {
  it('is told the engine for one activity or defect alone as among all of them', async () => {
    const today = () => dayInGermany()
    const activities = [
      await closedInspection(place.assetNorth, '2018-09-01', 'Eine'),
      await closedInspection(place.assetNorth, '2018-10-01', 'Noch eine'),
    ]
    const defects = [
      (await remediedDefect(place.assetNorth, '2019-09-01')).id,
      (await remediedDefect(place.assetNorth, '2019-10-01')).id,
    ]

    for (const [ids, source] of [
      [activities, activityRetentionSource({ today })],
      [defects, defectRetentionSource({ today })],
    ] as const) {
      const { all, alone, unknown } = await askedAlone(database, tenant, source)

      expect(all.map(({ sourceId }) => sourceId)).toEqual(expect.arrayContaining([...ids]))
      expect(alone).toEqual(all.map((deadline) => [deadline]))
      expect(unknown).toEqual([])
    }
  })

  it('stands with whoever leads once an activity or a defect has ended, and is done with the confirmation', async () => {
    const activity = await closedInspection(place.assetNorth, '2018-09-01', 'Mit Frist')
    const young = await closedInspection(place.assetNorth, lately, 'Ohne Frist')
    const defect = await remediedDefect(place.assetNorth, '2019-09-01')
    const deadlineOf = async (column: string, id: string) =>
      (
        await admin.query<{ kind: string; status: string; closed_by: string | null }>(
          `select kind, status, closed_by from deadlines where ${column} = $1 and kind like '%retention_ends'`,
          [id],
        )
      ).rows

    await runDeadlinesOf({ database, catalogue, now: () => new Date() }, tenant, new Date())

    expect(await deadlineOf('activity_id', activity)).toEqual([
      { kind: 'activity.retention_ends', status: 'open', closed_by: null },
    ])
    expect(await deadlineOf('activity_id', young)).toEqual([])
    expect(await deadlineOf('defect_id', defect.id)).toEqual([
      { kind: 'defect.retention_ends', status: 'open', closed_by: null },
    ])

    expect((await emptyActivities('u-lead', [activity])).status).toBe(201)
    expect((await emptyDefects('u-lead', [defect.id])).status).toBe(201)
    expect(await deadlineOf('activity_id', activity)).toEqual([
      { kind: 'activity.retention_ends', status: 'done', closed_by: 'u-lead' },
    ])
    expect(await deadlineOf('defect_id', defect.id)).toEqual([
      { kind: 'defect.retention_ends', status: 'done', closed_by: 'u-lead' },
    ])
  })
})

describe('a remedied defect', () => {
  it('loses its content and its photos on the confirmation of whoever leads, five years after it was remedied, and keeps its row', async () => {
    const defect = await remediedDefect(place.assetNorth, '2020-03-01')
    const before = await logged('defects', defect.id)

    expect(
      (await proposals('u-lead')).body.defects.find(
        (proposal: { defectId: string }) => proposal.defectId === defect.id,
      ),
    ).toMatchObject({ remediedOn: '2020-03-01', retentionEndedOn: '2025-03-01' })
    expect((await emptyDefects('u-lead', [defect.id])).status).toBe(201)
    expect(
      await one(
        `select description, check_note, status, found_on::text, remedied_on::text, asset_id,
                emptied_at is not null as emptied
           from defects where id = $1`,
        [defect.id],
      ),
    ).toEqual({
      description: 'Gelöscht nach Ablauf der Aufbewahrung.',
      check_note: 'Gelöscht nach Ablauf der Aufbewahrung.',
      status: 'verified',
      found_on: '2018-11-02',
      remedied_on: '2020-03-01',
      asset_id: place.assetNorth,
      emptied: true,
    })
    expect(
      await one(
        `select title, deleted_at is not null as removed,
                (select count(*)::int from attachment_versions v where v.attachment_id = a.id) as versions,
                (select count(*)::int from files f where f.sha256 = $2) as files
           from attachments a where a.id = $1`,
        [defect.photo, defect.file],
      ),
    ).toEqual({
      title: 'Gelöscht nach Ablauf der Aufbewahrung',
      removed: true,
      versions: 0,
      files: 0,
    })
    expect(await logged('defects', defect.id)).toBe(before)
  })

  it('is neither proposed nor emptied before five years, nor by whoever does not lead', async () => {
    const defect = await remediedDefect(place.assetNorth, '2022-03-01')
    const old = await remediedDefect(place.assetNorth, '2019-03-01')

    expect(
      (await proposals('u-lead')).body.defects.map(
        (proposal: { defectId: string }) => proposal.defectId,
      ),
    ).not.toContain(defect.id)
    expect((await emptyDefects('u-lead', [defect.id])).status).toBe(409)
    expect((await emptyDefects('u-duties', [old.id])).status).toBe(403)
    expect(
      await refusalOf(
        'u-duties',
        sql`insert into defect_emptyings (tenant_id, property_id, area_id, defect_id, confirmed_by)
            select tenant_id, property_id, area_id, id, 'u-duties' from defects where id = ${old.id}`,
      ),
    ).toBe('HT008')
    expect(await one('select description from defects where id = $1', [old.id])).toEqual({
      description: 'Tür im Keller bei Frau Huber schleift',
    })
  })

  it('is not changed any more once emptied, and loses its content on no other way', async () => {
    const defect = await remediedDefect(place.assetNorth, '2019-06-01')
    const other = await remediedDefect(place.assetNorth, '2019-06-01')

    expect((await emptyDefects('u-lead', [defect.id])).status).toBe(201)
    expect(
      await refusalOf(
        'u-lead',
        sql`update defects set description = 'Wieder da' where id = ${defect.id}`,
      ),
    ).toBe('HT010')
    expect(
      await refusalOf('u-lead', sql`update defects set emptied_at = now() where id = ${other.id}`),
    ).toBe('HT010')
  })

  it('takes its day of being remedied from its status', async () => {
    const { id } = await one<{ id: string }>(
      `insert into defects (tenant_id, property_id, area_id, asset_id, description, found_on)
       select tenant_id, property_id, area_id, id, 'Leuchte defekt', '2026-10-01' from assets where id = $1
       returning id`,
      [place.assetNorth],
    )

    expect(
      await refusalOf(
        'u-duties',
        sql`update defects set remedied_on = '2001-01-01' where id = ${id}`,
      ),
    ).toBe('written')
    expect(await one('select remedied_on from defects where id = $1', [id])).toEqual({
      remedied_on: null,
    })
    expect(
      await refusalOf(
        'u-duties',
        sql`update defects set status = 'remedied', remedied_on = '2001-01-01' where id = ${id}`,
      ),
    ).toBe('written')
    expect(
      await one(
        `select remedied_on = (now() at time zone 'Europe/Berlin')::date as today from defects where id = $1`,
        [id],
      ),
    ).toEqual({ today: true })
  })
})

describe('the pass of the deadlines', () => {
  it('removes a task a year after it was done and keeps every other, and counts what went', async () => {
    const task = async (status: string, doneOn: string | null) =>
      (
        await one<{ id: string }>(
          `insert into tasks (tenant_id, property_id, area_id, title, due_on, assignee_user_id, status, done_on)
           select tenant_id, id, area_id, 'Schlüssel bei Frau Huber holen', '2024-01-01', 'u-site', $2, $3
             from properties where id = $1
           returning id`,
          [place.property, status, doneOn],
        )
      ).id
    const old = await task('done', '2024-05-01')
    const young = await task('done', lately)
    const open = await task('open', null)

    await admin.query(
      `insert into deadlines (tenant_id, kind, source_id, source_label, anchor_on, due_on, meter_property_id,
                              property_id, area_id, task_id)
       select tenant_id, 'meter.due', id, 'Zähler', '2024-01-01', '2027-01-01', id, id, area_id, $2
         from properties where id = $1`,
      [place.property, old],
    )

    const named = await namedTasks('u-lead')
    const removed = await removeAfterRetention(database, tenant)

    expect(removed.task).toBe(1)
    // A device that holds every task pulls them again and lets the one go.
    expect(await namedTasks('u-lead')).not.toBe(named)
    expect(
      (await admin.query('select id from tasks where id = any($1)', [[old, young, open]])).rows
        .map((row) => row.id)
        .sort(),
    ).toEqual([young, open].sort())
    expect(
      await one('select task_id from deadlines where source_id = $1', [place.property]),
    ).toEqual({ task_id: null })
    expect(
      await one(
        `select removed_count from retention_removals where kind = 'task' order by created_at desc`,
      ),
    ).toEqual({ removed_count: 1 })
  })

  it('removes no task for a person, before its year or while open', async () => {
    const { id } = await one<{ id: string }>(
      `insert into tasks (tenant_id, property_id, area_id, title, due_on, assignee_user_id, status, done_on)
       select tenant_id, id, area_id, 'Alt', '2020-01-01', 'u-site', 'done', '2020-05-01'
         from properties where id = $1
       returning id`,
      [place.property],
    )
    const { id: young } = await one<{ id: string }>(
      `insert into tasks (tenant_id, property_id, area_id, title, due_on, assignee_user_id, status, done_on)
       select tenant_id, id, area_id, 'Jung', '2026-01-01', 'u-site', 'done', $2
         from properties where id = $1
       returning id`,
      [place.property, lately],
    )

    expect(await refusalOf('u-lead', sql`delete from tasks where id = ${id}`)).toBe('HT009')
    expect(await refusalOf('the pass', sql`delete from tasks where id = ${young}`)).toBe('HT009')
    // Nobody is not yet the pass of the deadlines (#542).
    expect(await refusalOf(null, sql`delete from tasks where id = ${id}`)).toBe('HT009')
    expect(await refusalOf('the pass', sql`delete from tasks where id = ${id}`)).toBe('written')
  })

  it('lets the person at a reading go three years after it and keeps the reading', async () => {
    const meter = await one<{ id: string }>(
      `insert into assets (tenant_id, property_id, area_id, building_id, kind, name)
       select tenant_id, property_id, area_id, building_id, 'probe.meter', 'Zähler Nord' from assets where id = $1
       returning id`,
      [place.assetNorth],
    )
    const reading = async (on: string) =>
      (
        await one<{ id: string }>(
          `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on, value_milli,
                                       source, recorded_by)
           select tenant_id, property_id, area_id, id, $2, $2, 1000, 'by_hand', 'u-site' from assets where id = $1
           returning id`,
          [meter.id, on],
        )
      ).id
    const old = await reading('2023-01-01')
    const young = await reading(lately)
    const before = await logged('meter_readings', old)

    expect(
      await refusalOf(
        'u-lead',
        sql`update meter_readings set recorded_by = null where id = ${old}`,
      ),
    ).toBe('HT005')
    expect(
      await refusalOf(
        'the pass',
        sql`update meter_readings set recorded_by = null where id = ${young}`,
      ),
    ).toBe('HT005')
    // Nobody is not yet the pass of the deadlines (#542).
    expect(
      await refusalOf(null, sql`update meter_readings set recorded_by = null where id = ${old}`),
    ).toBe('HT005')
    // Any other column the application may not even write.
    expect(
      await refusalOf(
        null,
        sql`update meter_readings set recorded_by = null, value_milli = 2000 where id = ${old}`,
      ),
    ).toBe('42501')

    const removed = await removeAfterRetention(database, tenant)

    expect(removed.reading_person).toBe(1)
    expect(
      await one('select recorded_by, updated_by, value_milli from meter_readings where id = $1', [
        old,
      ]),
    ).toEqual({ recorded_by: null, updated_by: null, value_milli: '1000' })
    expect(await one('select recorded_by from meter_readings where id = $1', [young])).toEqual({
      recorded_by: 'u-site',
    })
    // The log does not copy the person once more.
    expect(await logged('meter_readings', old)).toBe(before)
  })

  it('lets the person at a booking and at a material go three years after it and keeps both', async () => {
    const order = await one<{ id: string }>(
      `insert into activities (tenant_id, property_id, area_id, asset_id, kind, title)
       select tenant_id, property_id, area_id, id, 'work_order', 'Dichtung tauschen' from assets where id = $1
       returning id`,
      [place.assetNorth],
    )
    const material = await one<{ id: string }>(
      `insert into work_order_materials (tenant_id, property_id, area_id, activity_id, activity_kind, store_id,
                                         article_id, quantity_milli, taken_at, taken_by)
       select a.tenant_id, a.property_id, a.area_id, a.id, 'work_order', s.id, r.id, 1000, '2023-02-01', 'u-site'
         from activities a, stores s, articles r where a.id = $1 and s.tenant_id = a.tenant_id and r.tenant_id = a.tenant_id
       returning id`,
      [order.id],
    )
    const booking = await one<{ id: string }>(
      `insert into stock_movements (tenant_id, store_id, article_id, kind, quantity_milli, booked_by, booked_at)
       select s.tenant_id, s.id, r.id, 'receipt', 5000, 'u-site', '2023-02-01'
         from stores s, articles r where s.tenant_id = $1 and r.tenant_id = $1
       returning id`,
      [tenant],
    )
    const young = await one<{ id: string }>(
      `insert into stock_movements (tenant_id, store_id, article_id, kind, quantity_milli, booked_by, booked_at)
       select s.tenant_id, s.id, r.id, 'receipt', 5000, 'u-site', $2
         from stores s, articles r where s.tenant_id = $1 and r.tenant_id = $1
       returning id`,
      [tenant, lately],
    )

    expect(
      await refusalOf(
        'u-lead',
        sql`update stock_movements set booked_by = null where id = ${booking.id}`,
      ),
    ).toBe('HT005')
    expect(
      await refusalOf(
        'the pass',
        sql`update stock_movements set booked_by = null where id = ${young.id}`,
      ),
    ).toBe('HT005')
    // Nobody is not yet the pass of the deadlines (#542).
    expect(
      await refusalOf(
        null,
        sql`update stock_movements set booked_by = null where id = ${booking.id}`,
      ),
    ).toBe('HT005')
    expect(
      await refusalOf(
        null,
        sql`update work_order_materials set taken_by = null where id = ${material.id}`,
      ),
    ).toBe('HT005')
    expect(
      await refusalOf(
        'u-lead',
        sql`update work_order_materials set taken_by = null where id = ${material.id}`,
      ),
    ).toBe('HT005')

    const removed = await removeAfterRetention(database, tenant)

    expect(removed.booking_person).toBe(2)
    expect(
      await one('select booked_by, quantity_milli from stock_movements where id = $1', [
        booking.id,
      ]),
    ).toEqual({ booked_by: null, quantity_milli: 5000 })
    expect(
      await one('select taken_by, quantity_milli from work_order_materials where id = $1', [
        material.id,
      ]),
    ).toEqual({ taken_by: null, quantity_milli: 1000 })
    expect(await one('select booked_by from stock_movements where id = $1', [young.id])).toEqual({
      booked_by: 'u-site',
    })
  })
})

/**
 * The conflicts of the sync about what goes after its retention
 * (GHSA-98cv-mr3p-h5p6): a conflict keeps values of its record, what a device
 * wanted, what it had seen and what the server had. Once the record goes or is
 * emptied, its conflicts keep nothing of it, those from before and those that
 * come after; a conflict about any other record keeps its values.
 */
describe('the conflicts of the sync of what goes after its retention', () => {
  const full = {
    fields: ['remark'],
    wanted: { remark: 'Tür bei Frau Huber klemmt' },
    seen: { remark: 'Tür bei Frau Huber schleift' },
    found: { remark: 'Tür ersetzt' },
  }
  const none = { fields: [], wanted: {}, seen: {}, found: {} }

  /**
   * A conflict about a record, put in past the application, or written in a
   * transaction of a person as the sync writes it.
   */
  async function conflictAbout(entity: string, recordId: string, userId?: string): Promise<string> {
    const values = sql`(${tenant}, ${newId()}, ${entity}, ${recordId}, 'changed_elsewhere', array['remark'],
                        ${JSON.stringify(full.wanted)}::jsonb, ${JSON.stringify(full.seen)}::jsonb,
                        ${JSON.stringify(full.found)}::jsonb, 'tablet-a', now())`
    const statement = sql`insert into sync_conflicts
        (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id, recorded_at)
      values ${values} returning id`

    if (userId === undefined) {
      const query = new PgDialect().sqlToQuery(statement)

      return (await one<{ id: string }>(query.sql, query.params)).id
    }

    return database.forTenant({ tenantId: tenant, userId }, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(statement)

      return rows[0]?.id ?? ''
    })
  }

  /** A conflict about a record the server refused, as the sync writes it for a person. */
  async function refused(userId: string, entity: string, recordId: string, wanted: object) {
    return database.forTenant({ tenantId: tenant, userId }, async (tx) => {
      const nothing = JSON.stringify(
        Object.fromEntries(Object.keys(wanted).map((field) => [field, null])),
      )
      const { rows } = await tx.execute<{ id: string }>(
        sql`insert into sync_conflicts
              (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id, user_id, recorded_at)
            values (${tenant}, ${newId()}, ${entity}, ${recordId}, 'record_missing',
                    array[${Object.keys(wanted)[0]}], ${JSON.stringify(wanted)}::jsonb, ${nothing}::jsonb,
                    ${nothing}::jsonb, 'tablet-a', ${userId}, now())
            returning id`,
      )

      return rows[0]?.id ?? ''
    })
  }

  async function keptOf(conflictId: string) {
    return one('select fields, wanted, seen, found from sync_conflicts where id = $1', [conflictId])
  }

  it('keep nothing of an activity emptied, of what it removed and of its documents, and those of another stay', async () => {
    const emptied = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung Konflikte')
    const other = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung bleibt')
    const answer = async (activityId: string) =>
      (
        await one<{ id: string }>(
          `insert into activity_answers (tenant_id, property_id, area_id, activity_id, field_key, result, remark)
           select tenant_id, property_id, area_id, id, 'door', 'not_ok', 'Tür bei Frau Huber schleift'
             from activities where id = $1
           returning id`,
          [activityId],
        )
      ).id
    const answerEmptied = await answer(emptied)
    const answerOther = await answer(other)
    const document = await one<{ id: string }>(
      `insert into attachments (tenant_id, property_id, area_id, activity_id, title)
       select tenant_id, property_id, area_id, id, 'Foto bei Frau Huber' from activities where id = $1
       returning id`,
      [emptied],
    )

    const before = {
      activity: await conflictAbout('activities', emptied),
      answer: await conflictAbout('activity_answers', answerEmptied),
      document: await conflictAbout('attachments', document.id),
      other: await conflictAbout('activities', other),
      otherAnswer: await conflictAbout('activity_answers', answerOther),
    }

    expect((await emptyActivities('u-lead', [emptied])).status).toBe(201)

    expect(await keptOf(before.activity)).toEqual(none)
    expect(await keptOf(before.answer)).toEqual(none)
    expect(await keptOf(before.document)).toEqual(none)
    expect(await keptOf(before.other)).toEqual(full)
    expect(await keptOf(before.otherAnswer)).toEqual(full)

    // One that comes after, from a device that was away, keeps nothing of the
    // answer the emptying removed; one about the answer of the other stays
    // whole. A person who sees only the south keeps what their device sent:
    // they do not see the activity, and their list says nothing about it.
    expect(await keptOf(await conflictAbout('activity_answers', answerEmptied, 'u-site'))).toEqual(
      none,
    )
    expect(await keptOf(await conflictAbout('activities', emptied, 'u-south'))).toEqual(full)
    expect(await keptOf(await conflictAbout('activity_answers', answerOther, 'u-site'))).toEqual(
      full,
    )

    // Nor does it for a person whose access is limited to another property (#339).
    const elsewhere = await one<{ id: string }>(
      `insert into properties (tenant_id, area_id, name, street, postal_code, city, federal_state)
       select tenant_id, area_id, 'Werkhof Süd', street, postal_code, city, federal_state
         from properties where id = $1
       returning id`,
      [place.property],
    )

    await admin.query(
      'insert into member_limit_properties (tenant_id, user_id, property_id) values ($1, $2, $3)',
      [tenant, 'u-site', elsewhere.id],
    )

    try {
      expect(await keptOf(await conflictAbout('activities', emptied, 'u-site'))).toEqual(full)
      // Nor about an answer the emptying removed there.
      expect(
        await keptOf(await conflictAbout('activity_answers', answerEmptied, 'u-site')),
      ).toEqual(full)
    } finally {
      await admin.query('delete from member_limit_properties where user_id = $1', ['u-site'])
    }

    // Nor for an access limited to kinds of asset, which sees no answer.
    await admin.query(
      'insert into member_limit_asset_kinds (tenant_id, user_id, asset_kind) values ($1, $2, $3)',
      [tenant, 'u-site', 'probe.elevator'],
    )

    try {
      expect(
        await keptOf(await conflictAbout('activity_answers', answerEmptied, 'u-site')),
      ).toEqual(full)
    } finally {
      await admin.query('delete from member_limit_asset_kinds where user_id = $1', ['u-site'])
    }

    // Nor of one the device makes in it now, which names the activity: written
    // as the sync writes a create that finds no record, with every field of
    // what the device saw and of what the server has as null. Whoever does not
    // see the activity keeps what their device sent, as for any activity out
    // of their sight, and learns nothing about it from the list.
    const made = (userId: string, entity = 'activity_answers') =>
      database.forTenant({ tenantId: tenant, userId }, async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(
          sql`insert into sync_conflicts
                (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id, recorded_at)
              values (${tenant}, ${newId()}, ${entity}, ${newId()}, 'record_missing', array['activityId'],
                      ${JSON.stringify({ ...full.wanted, activityId: emptied })}::jsonb,
                      ${JSON.stringify({ remark: null, activityId: null })}::jsonb,
                      ${JSON.stringify({ activityId: null })}::jsonb, 'tablet-a', now())
              returning id`,
        )

        return rows[0]?.id ?? ''
      })

    expect(await keptOf(await made('u-site'))).toEqual(none)
    expect(await keptOf(await made('u-site', 'activity_duties'))).toEqual(none)
    expect(await keptOf(await made('u-site', 'work_orders'))).toEqual(none)
    expect(await keptOf(await made('u-south'))).toMatchObject({
      wanted: { ...full.wanted, activityId: emptied },
    })
  })

  it('keep nothing of a defect emptied and of its photo', async () => {
    const { id, photo } = await remediedDefect(place.assetNorth, '2019-06-01')
    const { id: versionOfThePhoto } = await one<{ id: string }>(
      'select id from attachment_versions where attachment_id = $1',
      [photo],
    )
    const before = {
      defect: await conflictAbout('defects', id),
      photo: await conflictAbout('attachments', photo),
    }
    const other = await remediedDefect(place.assetNorth, lately)
    const stays = await conflictAbout('defects', other.id)

    expect((await emptyDefects('u-lead', [id])).status).toBe(201)

    expect(await keptOf(before.defect)).toEqual(none)
    expect(await keptOf(before.photo)).toEqual(none)
    expect(await keptOf(stays)).toEqual(full)
    expect(await keptOf(await conflictAbout('attachments', photo, 'u-site'))).toEqual(none)
    // Nor of a version of the photo, which went with it; a version has no area
    // of its own and is held by whoever sees its document.
    expect(
      await keptOf(await conflictAbout('attachment_versions', versionOfThePhoto, 'u-site')),
    ).toEqual(none)
  })

  it('keep nothing of a task the pass removes, nor of the person at a reading and a material it lets go', async () => {
    const task = async (doneOn: string) =>
      (
        await one<{ id: string }>(
          `insert into tasks (tenant_id, property_id, area_id, title, due_on, assignee_user_id, status, done_on)
           select tenant_id, id, area_id, 'Schlüssel bei Frau Huber holen', '2024-01-01', 'u-site', 'done', $2
             from properties where id = $1
           returning id`,
          [place.property, doneOn],
        )
      ).id
    const old = await task('2024-05-01')
    const young = await task(lately)
    const meter = await one<{ id: string }>(
      `insert into assets (tenant_id, property_id, area_id, building_id, kind, name)
       select tenant_id, property_id, area_id, building_id, 'probe.meter', 'Zähler Konflikte' from assets where id = $1
       returning id`,
      [place.assetNorth],
    )
    const reading = async (on: string) =>
      (
        await one<{ id: string }>(
          `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on, value_milli,
                                       source, recorded_by)
           select tenant_id, property_id, area_id, id, $2, $2, 1000, 'by_hand', 'u-site' from assets where id = $1
           returning id`,
          [meter.id, on],
        )
      ).id
    const oldReading = await reading('2022-01-01')
    const youngReading = await reading(lately)
    const order = await one<{ id: string }>(
      `insert into activities (tenant_id, property_id, area_id, asset_id, kind, title)
       select tenant_id, property_id, area_id, id, 'work_order', 'Dichtung tauschen' from assets where id = $1
       returning id`,
      [place.assetNorth],
    )
    const material = await one<{ id: string }>(
      `insert into work_order_materials (tenant_id, property_id, area_id, activity_id, activity_kind, store_id,
                                         article_id, quantity_milli, taken_at, taken_by)
       select a.tenant_id, a.property_id, a.area_id, a.id, 'work_order', s.id, r.id, 1000, '2022-02-01', 'u-site'
         from activities a, stores s, articles r where a.id = $1 and s.tenant_id = a.tenant_id and r.tenant_id = a.tenant_id
       returning id`,
      [order.id],
    )
    const booking = await one<{ id: string }>(
      `insert into stock_movements (tenant_id, store_id, article_id, kind, quantity_milli, booked_by, booked_at)
       select s.tenant_id, s.id, r.id, 'receipt', 5000, 'u-site', '2022-02-01'
         from stores s, articles r where s.tenant_id = $1 and r.tenant_id = $1
       limit 1
       returning id`,
      [tenant],
    )
    const before = {
      booking: await conflictAbout('stock_movements', booking.id),
      old: await conflictAbout('tasks', old),
      young: await conflictAbout('tasks', young),
      oldReading: await conflictAbout('meter_readings', oldReading),
      youngReading: await conflictAbout('meter_readings', youngReading),
      material: await conflictAbout('work_order_materials', material.id),
    }

    await removeAfterRetention(database, tenant)

    expect(await keptOf(before.old)).toEqual(none)
    expect(await keptOf(before.young)).toEqual(full)
    expect(await keptOf(before.oldReading)).toEqual(none)
    expect(await keptOf(before.youngReading)).toEqual(full)
    expect(await keptOf(before.material)).toEqual(none)
    expect(await keptOf(before.booking)).toEqual(none)
    expect(await keptOf(await conflictAbout('stock_movements', booking.id, 'u-site'))).toEqual(none)
    // And after: the task is gone, the reading has no person.
    expect(await keptOf(await conflictAbout('tasks', old, 'u-site'))).toEqual(none)
    expect(await keptOf(await conflictAbout('meter_readings', oldReading, 'u-site'))).toEqual(none)
    expect(await keptOf(await conflictAbout('meter_readings', youngReading, 'u-site'))).toEqual(
      full,
    )
    // A task that never was, as one a device made and the server refused, and a
    // reading that never named a person keep what the device sent.
    expect(await keptOf(await conflictAbout('tasks', newId(), 'u-site'))).toEqual(full)

    const unnamed = await one<{ id: string }>(
      `insert into meter_readings (tenant_id, property_id, area_id, asset_id, key_date, read_on, value_milli, source)
       select tenant_id, property_id, area_id, id, '2021-01-01', '2021-01-01', 900, 'by_hand' from assets where id = $1
       returning id`,
      [meter.id],
    )

    expect(await keptOf(await conflictAbout('meter_readings', unnamed.id, 'u-site'))).toEqual(full)
  })

  it('keep nothing of a record the server refused at an activity once that activity is emptied', async () => {
    const activity = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung abgelehnt')
    // Written as the sync writes a create that finds no record, before the emptying.
    const refusedAs = (entity: string) =>
      database.forTenant({ tenantId: tenant, userId: 'u-site' }, async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(
          sql`insert into sync_conflicts
              (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id, recorded_at)
            values (${tenant}, ${newId()}, ${entity}, ${newId()}, 'record_missing', array['activityId'],
                    ${JSON.stringify({ ...full.wanted, activityId: activity })}::jsonb,
                    ${JSON.stringify({ remark: null, activityId: null })}::jsonb,
                    ${JSON.stringify({ activityId: null })}::jsonb, 'tablet-a', now())
            returning id`,
        )

        return rows[0]?.id ?? ''
      })
    const refused = await refusedAs('activity_answers')
    // A task the emptying of its activity does not remove keeps what the device
    // sent, as a conflict from before this version does.
    const refusedTask = await refusedAs('tasks')

    expect(await keptOf(refused)).toMatchObject({
      wanted: { ...full.wanted, activityId: activity },
    })
    expect((await emptyActivities('u-lead', [activity])).status).toBe(201)
    expect(await keptOf(refused)).toEqual(none)
    expect(await keptOf(refusedTask)).toMatchObject({
      wanted: { ...full.wanted, activityId: activity },
    })
  })

  it('keep nothing of a file at a document the server refused as well, in either order', async () => {
    const emptied = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung mit Foto')
    const other = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung mit anderem Foto')
    const file = (document: string) => ({
      attachmentId: document,
      fileName: 'frau-huber-tuer.jpg',
      sizeBytes: 640_000,
    })
    /** A photo as a device files it: the document and its version, both refused. */
    const photo = async (activityId: string, { userId = 'u-site', versionFirst = false } = {}) => {
      const document = newId()
      const wanted = { title: 'Foto bei Frau Huber', activityId }
      const ofVersion = () => refused(userId, 'attachment_versions', newId(), file(document))
      const before = versionFirst ? await ofVersion() : null
      const ofDocument = await refused(userId, 'attachments', document, wanted)

      return { document, wanted, ofDocument, ofVersion: before ?? (await ofVersion()) }
    }
    const gone = [await photo(emptied), await photo(emptied, { versionFirst: true })]
    const kept = [
      await photo(other),
      await photo(other, { versionFirst: true }),
      // Out of the sight of the person, who sees only the south.
      await photo(emptied, { userId: 'u-south' }),
      await photo(emptied, { userId: 'u-south', versionFirst: true }),
    ]
    // Another person who names the document of the first learns nothing by it.
    const named = gone[0]?.document ?? ''
    const ofAnother = await refused('u-south', 'attachment_versions', newId(), file(named))
    // Nor where theirs came before the document of the first.
    const later = newId()
    const ofAnotherFirst = await refused('u-south', 'attachment_versions', newId(), file(later))

    await refused('u-site', 'attachments', later, {
      title: 'Foto bei Frau Huber',
      activityId: emptied,
    })

    for (const each of [...gone, ...kept]) {
      expect(await keptOf(each.ofVersion)).toMatchObject({ wanted: file(each.document) })
    }

    expect((await emptyActivities('u-lead', [emptied])).status).toBe(201)

    // Those that come once it is emptied keep nothing from the start.
    gone.push(await photo(emptied), await photo(emptied, { versionFirst: true }))

    for (const each of gone) {
      expect(await keptOf(each.ofDocument)).toEqual(none)
      expect(await keptOf(each.ofVersion)).toEqual(none)
    }

    for (const each of kept) {
      expect(await keptOf(each.ofDocument)).toMatchObject({ wanted: each.wanted })
      expect(await keptOf(each.ofVersion)).toMatchObject({ wanted: file(each.document) })
    }

    expect(await keptOf(ofAnother)).toMatchObject({ wanted: file(named) })
    expect(await keptOf(ofAnotherFirst)).toMatchObject({ wanted: file(later) })
  })

  it('keep nothing of what a device did later to a record the server refused, in either order', async () => {
    const emptied = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung mit Nachtrag')
    const other = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung bleibt stehen')
    const later = { remark: 'Tür bei Frau Huber klemmt', title: 'Tür Huber', durationMinutes: 35 }
    /** What a device makes at an activity, and what it changes of it afterwards, both refused. */
    const both = async (
      entity: string,
      activityId: string,
      { userId = 'u-site', changeFirst = false } = {},
    ) => {
      const record = newId()
      const change = () => refused(userId, entity, record, later)
      const before = changeFirst ? await change() : null

      await refused(userId, entity, record, { activityId, kind: 'fault' })

      return { record, change: before ?? (await change()) }
    }
    const kinds = ['activity_answers', 'attachments', 'work_orders'] as const
    const each = async (activityId: string, userId = 'u-site') => {
      const made = []

      for (const entity of kinds) {
        made.push(await both(entity, activityId, { userId }))
        made.push(await both(entity, activityId, { userId, changeFirst: true }))
      }

      return made
    }
    const gone = await each(emptied)
    const kept = [...(await each(other)), ...(await each(emptied, 'u-south'))]
    // A version and what came later of it, both before their document.
    const document = newId()
    const version = newId()
    const ofVersion = [
      await refused('u-site', 'attachment_versions', version, { fileName: 'huber.jpg' }),
      await refused('u-site', 'attachment_versions', version, { attachmentId: document }),
    ]

    await refused('u-site', 'attachments', document, { activityId: emptied })

    // Of another person, who changed a record of the same id.
    const ofAnother = await refused('u-south', 'activity_answers', gone[0]?.record ?? '', later)
    const shared = newId()
    const ofAnotherFirst = await refused('u-south', 'activity_answers', shared, later)

    await refused('u-site', 'activity_answers', shared, { activityId: emptied })

    // Nor is the document taken that only another person names for a version.
    const sharedVersion = newId()

    await refused('u-south', 'attachment_versions', sharedVersion, { attachmentId: document })

    const nameless = await refused('u-site', 'attachment_versions', sharedVersion, later)

    // The list hands out when a conflict last changed, which marks alone do not.
    const { rows: touched } = await admin.query(
      'select entity from sync_conflicts where id = any($1) and updated_at <> created_at',
      [[...gone.map((one) => one.change), ...ofVersion]],
    )

    expect(touched).toEqual([])

    expect((await emptyActivities('u-lead', [emptied])).status).toBe(201)
    gone.push(...(await each(emptied)))

    for (const conflict of [...gone.map((one) => one.change), ...ofVersion]) {
      expect(await keptOf(conflict)).toEqual(none)
    }

    for (const conflict of [
      ...kept.map((one) => one.change),
      ofAnother,
      ofAnotherFirst,
      nameless,
    ]) {
      expect(await keptOf(conflict)).toMatchObject({ wanted: later })
    }
  })

  it('keep what they hold when somebody who sees another area confirms an emptying', async () => {
    const north = await closedInspection(place.assetNorth, '2025-05-01', 'Prüfung Nord bleibt')
    const answerNorth = await answerIn(north)
    const held = await conflictAbout('activity_answers', answerNorth, 'u-site')
    const southOld = await closedInspection(place.assetSouth, '2019-05-01', 'Prüfung Süd geleert')

    expect((await emptyActivities('u-south', [southOld])).status).toBe(201)
    expect(await keptOf(held)).toEqual(full)

    // The areas of the transaction are what they were, afterwards.
    expect(
      await database.forTenant({ tenantId: tenant, userId: 'u-south' }, async (tx) => {
        await tx.execute(
          sql`select public.record_emptied_after_retention(${tenant}, 'activities', ${north}, '{}', null)`,
        )
        await tx.execute(
          sql`select public.conflict_marks_for(${tenant}, 'activities', ${north}, '{}')`,
        )

        const { rows } = await tx.execute<{ areas: string; limits: string }>(
          sql`select coalesce(current_setting('app.all_areas', true), '') as areas,
                     coalesce(current_setting('app.all_limits', true), '') as limits`,
        )

        return rows[0]
      }),
    ).toEqual({ areas: '', limits: '' })
  })

  it('keep what they hold when somebody who leads within one property confirms an emptying', async () => {
    // Whoever leads may also be an auditor, limited to one property.
    const other = await made('/properties', {
      name: 'Werkhof West',
      areaId: place.north,
      street: 'Probeweg 2',
      postalCode: '68535',
      city: 'Edingen-Neckarhausen',
      federalState: 'DE-BW',
    })
    const hall = await made(`/properties/${other}/buildings`, {
      name: 'Halle West',
      kinds: ['school'],
    })
    const asset = await made(`/buildings/${hall}/assets`, {
      kind: 'probe.elevator',
      name: 'Aufzug West',
    })
    const answerWest = await answerIn(
      await closedInspection(asset, '2025-05-01', 'Prüfung West bleibt'),
    )
    const held = await conflictAbout('activity_answers', answerWest, 'u-site')
    const old = await closedInspection(
      place.assetNorth,
      '2019-05-01',
      'Prüfung Werkhof Nord geleert',
    )

    await admin.query(
      'insert into member_limit_properties (tenant_id, user_id, property_id) values ($1, $2, $3)',
      [tenant, 'u-lead', place.property],
    )

    try {
      expect((await emptyActivities('u-lead', [old])).status).toBe(201)
    } finally {
      await admin.query(
        'delete from member_limit_properties where tenant_id = $1 and user_id = $2',
        [tenant, 'u-lead'],
      )
    }

    expect(await keptOf(held)).toEqual(full)
  })

  it('say nothing about a record that moved out of the sight of the person, there or gone', async () => {
    // A hall of the south, with an inspection and its answer, moves to the north.
    const hall = await made(`/properties/${place.property}/buildings`, {
      name: 'Halle 3',
      kinds: ['school'],
    })

    await made(`/buildings/${hall}`, { ownAreaId: place.south }, 'patch', 'u-lead')
    const asset = await made(`/buildings/${hall}/assets`, {
      kind: 'probe.elevator',
      name: 'Aufzug Halle 3',
    })
    const moved = await closedInspection(asset, '2019-05-01', 'Prüfung umgezogen')
    const answer = await answerIn(moved)

    await made(`/buildings/${hall}`, { ownAreaId: place.north }, 'patch', 'u-lead')

    const marksOf = async (conflict: string) =>
      (
        await one<{ sight_marks: string[] }>(
          'select sight_marks from sync_conflicts where id = $1',
          [conflict],
        )
      ).sight_marks

    // The inspection is there, out of the sight of whoever sees the south.
    const there = await conflictAbout('activities', moved, 'u-south')

    expect(await marksOf(there)).toEqual(['out_of_sight'])

    expect((await emptyActivities('u-lead', [moved])).status).toBe(201)

    // Its answer went with the emptying, in the area it had as it went.
    const gone = await conflictAbout('activity_answers', answer, 'u-south')

    expect(await marksOf(gone)).toEqual(['out_of_sight'])

    // Nor a row whose area changed past the change log, as an update of the
    // owner without its triggers would.
    const unlogged = await closedInspection(
      place.assetSouth,
      '2019-05-01',
      'Prüfung ohne Protokoll',
    )

    await admin.query('begin')
    await admin.query('set local session_replication_role = replica')
    await admin.query('update activities set area_id = $1 where id = $2', [place.north, unlogged])
    await admin.query('commit')

    const past = await conflictAbout('activities', unlogged, 'u-south')

    expect(await marksOf(past)).toEqual(['out_of_sight'])

    for (const conflict of [there, gone, past]) {
      expect(await keptOf(conflict)).toEqual(full)
    }
  })

  it('hand the device the same list for a record out of its sight and an id nobody gave', async () => {
    const northAnswer = await answerIn(
      await closedInspection(place.assetNorth, '2025-05-01', 'Prüfung Norden Liste'),
    )
    const invented = newId()
    // Both name an inspection of the south, which the person sees.
    const southInspection = await closedInspection(
      place.assetSouth,
      '2025-05-01',
      'Prüfung Süden Liste',
    )

    for (const recordId of [northAnswer, invented]) {
      await database.forTenant({ tenantId: tenant, userId: 'u-south' }, (tx) =>
        tx.execute(
          sql`insert into sync_conflicts
                (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id,
                 user_id, recorded_at)
              values (${tenant}, ${newId()}, 'activity_answers', ${recordId}, 'record_missing', array['remark'],
                      ${JSON.stringify({ ...full.wanted, activityId: southInspection })}::jsonb, '{}'::jsonb, '{}'::jsonb,
                      'tablet-south', 'u-south',
                      now())`,
        ),
      )
    }

    // Nor do the marks of the sight, which stay in the database, tell them apart.
    const marks = await admin.query<{ record_id: string; sight_marks: string[] }>(
      'select record_id, sight_marks from sync_conflicts where device_id = $1 order by record_id',
      ['tablet-south'],
    )

    expect(marks.rows.map((row) => row.sight_marks)).toEqual(
      Array(2).fill(['held', `parent:activities:${southInspection}`]),
    )

    const listed = (
      await http()
        .get('/sync/conflicts')
        .set(testIdentityHeader, onDevice(by('u-south'), 'tablet-south'))
        .expect(200)
    ).body as Record<string, unknown>[]
    const shownOf = (recordId: string) => {
      const conflict = listed.find((each) => each['recordId'] === recordId)

      expect(conflict).toBeDefined()
      const {
        id: _id,
        operationId: _operation,
        recordId: _record,
        recordedAt: _at,
        createdAt: _created,
        updatedAt: _updated,
        ...rest
      } = conflict ?? {}

      return rest
    }

    expect(shownOf(northAnswer)).toEqual(shownOf(invented))
    expect(Object.keys(shownOf(invented)).some((key) => key.toLowerCase().includes('sight'))).toBe(
      false,
    )
  })

  it('tell nothing of an id that is given out of the sight of the person, whatever they name', async () => {
    const north = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung Norden vergeben')
    const northGone = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung Norden weg')
    const goes = await closedInspection(place.assetSouth, '2019-05-01', 'Prüfung Süden geht')
    const wentBefore = await answerIn(northGone)
    const order = await one<{ id: string }>(
      `insert into activities (tenant_id, property_id, area_id, asset_id, kind, title)
       select tenant_id, property_id, area_id, id, 'work_order', 'Dichtung im Norden' from assets where id = $1
       returning id`,
      [place.assetNorth],
    )
    const material = await one<{ id: string }>(
      `insert into work_order_materials (tenant_id, property_id, area_id, activity_id, activity_kind, store_id,
                                         article_id, quantity_milli, taken_at, taken_by)
       select a.tenant_id, a.property_id, a.area_id, a.id, 'work_order', s.id, r.id, 1000, '2023-02-01', 'u-site'
         from activities a, stores s, articles r
        where a.id = $1 and s.tenant_id = a.tenant_id and r.tenant_id = a.tenant_id
       returning id`,
      [order.id],
    )

    // Material of their own, refused first and made afterwards under the same id.
    const own = newId()
    const ofOwn = await refused('u-site', 'work_order_materials', own, { activityId: order.id })

    await admin.query(
      `insert into work_order_materials (id, tenant_id, property_id, area_id, activity_id, activity_kind, store_id,
                                         article_id, quantity_milli, taken_at, taken_by)
       select $1, tenant_id, property_id, area_id, activity_id, activity_kind, store_id, article_id, 2000,
              taken_at, 'u-site'
         from work_order_materials where id = $2`,
      [own, material.id],
    )

    // The documents of a firm and of a contract lie in no area, and the
    // policies let everybody read them, whoever holds the right.
    const firm = await one<{ id: string }>(
      `insert into contractors (tenant_id, name) values ($1, 'Aufzugsdienst Verborgen') returning id`,
      [tenant],
    )
    const contract = await one<{ id: string }>(
      `insert into contracts (tenant_id, contractor_id, title, starts_on)
       values ($1, $2, 'Wartung Aufzüge', '2020-01-01') returning id`,
      [tenant, firm.id],
    )
    const documents: { document: string; version: string }[] = []
    const sha256 = '5e'.repeat(32)

    await admin.query(
      `insert into files (tenant_id, sha256, size_bytes, media_type) values ($1, $2, 1000, 'application/pdf')`,
      [tenant, sha256],
    )

    for (const [column, id, gone] of [
      ['contractor_id', firm.id, false],
      ['contract_id', contract.id, false],
      ['contract_id', contract.id, true],
    ] as const) {
      const document = await one<{ id: string }>(
        `insert into attachments (tenant_id, title, ${column}) values ($1, 'Verborgen', $2) returning id`,
        [tenant, id],
      )
      const version = await one<{ id: string }>(
        `insert into attachment_versions (tenant_id, attachment_id, sha256, file_name, media_type, size_bytes)
         values ($1, $2, $3, 'verborgen.pdf', 'application/pdf', 1000) returning id`,
        [tenant, document.id, sha256],
      )

      if (gone) {
        // In one query, which one connection of the pool takes as a whole.
        await admin.query(
          `begin; set local session_replication_role = replica;
           delete from attachment_versions where id = '${version.id}'; commit`,
        )
      }

      documents.push({ document: document.id, version: version.id })
      // And a new version at that document.
      documents.push({ document: document.id, version: newId() })
    }

    documents.push({ document: newId(), version: newId() })

    expect((await emptyActivities('u-lead', [northGone])).status).toBe(201)

    // Given in the north and there, gone with its inspection, and given by nobody.
    const answers = [await answerIn(north), wentBefore, newId()]
    const materials = [material.id, newId()]
    const later = { remark: 'Tür bei Frau Huber klemmt' }
    /** What the list keeps of a record and of a change of it, both of one id, in either order. */
    const send = async (entity: string, recordId: string, activityId: string) => [
      await refused('u-south', entity, recordId, later),
      await refused('u-south', entity, recordId, { activityId, ...later }),
      await refused('u-south', entity, recordId, later),
    ]
    const sent: string[][] = []
    // From before the marks (0120), about records that were made: they go with
    // those, whatever a device names for them later.
    const ofTheirOwn = [
      await refused('u-south', 'activity_answers', answers[0] ?? '', later),
      await refused('u-south', 'work_order_materials', material.id, later),
    ]

    await admin.query('update sync_conflicts set sight_marks = null where id = any($1)', [
      ofTheirOwn,
    ])

    for (const [entity, ids] of [
      ['activity_answers', answers],
      ['work_order_materials', materials],
    ] as const) {
      for (const id of ids) {
        sent.push(await send(entity, id, goes))
      }
    }

    for (const { document, version } of documents) {
      sent.push([
        await refused('u-south', 'attachments', document, later),
        await refused('u-south', 'attachments', document, { activityId: goes, ...later }),
        await refused('u-south', 'attachment_versions', version, later),
      ])
    }

    /** What the list keeps of a version that names its document, in the order of the documents. */
    const ofVersions: string[] = []

    for (const { document, version } of documents) {
      ofVersions.push(
        await refused('u-south', 'attachment_versions', version, { attachmentId: document }),
      )
    }

    const shown = async (conflicts: readonly string[]) =>
      Promise.all(conflicts.map((conflict) => keptOf(conflict)))
    const whole = [
      expect.objectContaining({ wanted: later }),
      expect.objectContaining({ wanted: { activityId: goes, ...later } }),
      expect.objectContaining({ wanted: later }),
    ]

    // Nor does it tell when the record itself goes, or its person is forgotten.
    expect((await emptyActivities('u-lead', [north])).status).toBe(201)
    expect((await removeAfterRetention(database, tenant)).booking_person).toBe(2)

    const { rows: marked } = await admin.query<{ sight_marks: string[] | null }>(
      'select sight_marks from sync_conflicts where id = any($1)',
      [ofTheirOwn],
    )

    expect(marked.map((row) => row.sight_marks)).toEqual(ofTheirOwn.map(() => null))

    for (const conflict of ofTheirOwn) {
      expect(await keptOf(conflict)).toEqual(none)
    }

    // What their own device sent goes with the person who is forgotten (0120).
    expect(await keptOf(ofOwn)).toEqual(none)

    for (const each of sent) {
      expect(await shown(each)).toEqual(whole)
    }

    for (const conflict of ofVersions) {
      expect(await keptOf(conflict)).toMatchObject({ fields: ['attachmentId'] })
    }

    expect((await emptyActivities('u-lead', [goes])).status).toBe(201)

    for (const each of sent) {
      expect(await shown(each)).toEqual([none, none, none])
    }

    expect(await shown(ofVersions)).toEqual(ofVersions.map(() => none))
  })

  it('leave those from before this version as they are and take nothing from them', async () => {
    const north = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung Norden davor')
    const north2 = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung Norden zuvor')
    const stays = await closedInspection(place.assetSouth, '2019-05-01', 'Prüfung Süden steht')
    const went = await closedInspection(place.assetSouth, '2019-05-01', 'Prüfung Süden fort')
    const firm = await one<{ id: string }>(
      `insert into contractors (tenant_id, name) values ($1, 'Aufzugsdienst Davor') returning id`,
      [tenant],
    )
    const document = await one<{ id: string }>(
      `insert into attachments (tenant_id, title, contractor_id) values ($1, 'Davor', $2) returning id`,
      [tenant, firm.id],
    )

    expect((await emptyActivities('u-lead', [went])).status).toBe(201)

    const later = { remark: 'Tür bei Frau Huber klemmt' }
    const unseen = ['out_of_sight', 'before']
    const invented = newId()
    const inventedToo = newId()
    // The marks the version before and the update left: of a record that is
    // there, out of sight, and of one that never was.
    const cases: { entity: string; names: object; of: string; marks: string[] | null }[] = [
      { entity: 'activity_answers', names: later, of: await answerIn(north), marks: unseen },
      { entity: 'activity_answers', names: later, of: await answerIn(north2), marks: null },
      { entity: 'activity_answers', names: later, of: newId(), marks: null },
      {
        entity: 'activity_answers',
        names: later,
        of: newId(),
        marks: ['held', `parent:activities:${stays}`, 'before'],
      },
      {
        entity: 'attachment_versions',
        names: { attachmentId: document.id },
        of: document.id,
        marks: ['held', `parent:attachments:${document.id}`, 'before'],
      },
      {
        entity: 'attachment_versions',
        names: { attachmentId: invented },
        of: invented,
        marks: unseen,
      },
      {
        entity: 'attachment_versions',
        names: { attachmentId: inventedToo },
        of: inventedToo,
        marks: null,
      },
    ]

    for (const { entity, names, of, marks } of cases) {
      const ofVersion = entity === 'attachment_versions'
      const records = ofVersion ? [newId(), newId(), newId()] : [of]
      const old: string[] = []
      const fresh: string[] = []

      for (const record of records) {
        old.push(await refused('u-south', entity, record, names))
      }

      await admin.query('update sync_conflicts set sight_marks = $2 where id = any($1)', [
        old,
        marks,
      ])
      // One that names nothing, before and after the one that names the
      // activity.
      const first = await refused('u-south', entity, records[0] ?? '', later)
      // Of the third version one names the document before that.
      const named = ofVersion ? [await refused('u-south', entity, records[2] ?? '', names)] : []

      await refused('u-south', ofVersion ? 'attachments' : entity, of, { activityId: went })
      fresh.push(first, await refused('u-south', entity, records[0] ?? '', later))

      if (ofVersion) {
        // Only the old ones name the document so far, which counts for none.
        for (const conflict of fresh) {
          expect(await keptOf(conflict)).toMatchObject({ wanted: later })
        }

        // Of the first version one comes that names it, of the second none.
        fresh.push(await refused('u-south', entity, records[0] ?? '', names), ...named)
        expect(
          await keptOf(await refused('u-south', entity, records[1] ?? '', later)),
        ).toMatchObject({ wanted: later })
      }

      for (const conflict of old) {
        expect(await keptOf(conflict)).toMatchObject({ wanted: names })
      }

      for (const conflict of fresh) {
        expect(await keptOf(conflict)).toEqual(none)
      }
    }

    // What an old one goes with is not handed on either, of the same record or
    // of the document of a version.
    const led = newId()
    const ledDocument = newId()
    const handing = [
      await refused('u-south', 'activity_answers', led, later),
      await refused('u-south', 'attachments', ledDocument, later),
    ]

    await admin.query('update sync_conflicts set sight_marks = $2 where id = any($1)', [
      handing,
      ['held', `parent:activities:${stays}`, 'before'],
    ])

    const taking = async () => [
      await refused('u-south', 'activity_answers', led, later),
      await refused('u-south', 'attachment_versions', newId(), { attachmentId: ledDocument }),
    ]
    const taken = await taking()

    expect((await emptyActivities('u-lead', [stays])).status).toBe(201)
    taken.push(...(await taking()))

    for (const conflict of handing) {
      expect(await keptOf(conflict)).toEqual(none)
    }

    for (const conflict of taken) {
      expect(await keptOf(conflict)).not.toEqual(none)
    }
  })

  it('go with what was named first after them, and a later one with what was named last', async () => {
    const first = await closedInspection(place.assetSouth, '2019-05-01', 'Prüfung zuerst genannt')
    const went = await closedInspection(place.assetSouth, '2019-05-01', 'Prüfung danach genannt')
    const answer = newId()
    const document = newId()
    const version = newId()
    const later = { remark: 'Tür bei Frau Huber klemmt' }

    expect((await emptyActivities('u-lead', [went])).status).toBe(201)

    const sendBoth = async () => [
      await refused('u-south', 'activity_answers', answer, later),
      await refused('u-south', 'attachment_versions', version, { attachmentId: document }),
    ]
    const nameIt = async (activityId: string) => {
      await refused('u-south', 'activity_answers', answer, { activityId })
      await refused('u-south', 'attachments', document, { activityId })
    }
    const before = await sendBoth()

    await nameIt(first)
    await nameIt(went)

    // None is written a second time: a device may send thousands about one
    // record at once, and the writes of the tenant wait for them.
    for (const conflict of before) {
      expect(await keptOf(conflict)).not.toEqual(none)
    }

    for (const conflict of [...(await sendBoth()), ...(await sendBoth())]) {
      expect(await keptOf(conflict)).toEqual(none)
      // Nor does a mark grow with each conflict that takes it from another.
      expect(await one('select sight_marks from sync_conflicts where id = $1', [conflict])).toEqual(
        { sight_marks: ['held', `parent:activities:${went}`, 'beside'] },
      )
    }

    expect((await emptyActivities('u-lead', [first])).status).toBe(201)

    for (const conflict of before) {
      expect(await keptOf(conflict)).toEqual(none)
    }
  })

  it('say nothing about a record out of the sight of the person, emptied, kept or never there', async () => {
    const emptied = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung Norden geleert')
    const kept = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung Norden bleibt')

    expect((await emptyActivities('u-lead', [emptied])).status).toBe(201)

    // Whoever sees only the south sends a change to three ids of the north.
    const sent = {
      emptied: await conflictAbout('activities', emptied, 'u-south'),
      kept: await conflictAbout('activities', kept, 'u-south'),
      never: await conflictAbout('activities', newId(), 'u-south'),
    }

    for (const conflict of Object.values(sent)) {
      expect(await keptOf(conflict)).toEqual(full)
    }

    // Nor after the other one is emptied as well.
    expect((await emptyActivities('u-lead', [kept])).status).toBe(201)

    for (const conflict of Object.values(sent)) {
      expect(await keptOf(conflict)).toEqual(full)
    }

    // Nor through a record of the south they see, whose values name an
    // emptied record of the north: a change to an answer in the south that
    // names the emptied activity, and a document never made at an activity of
    // the south that names an emptied defect of the north.
    const south = await closedInspection(place.assetSouth, '2025-05-01', 'Prüfung Süd')
    const answerSouth = await answerIn(south)
    const { id: defectNorth } = await remediedDefect(place.assetNorth, '2019-06-01')

    expect((await emptyDefects('u-lead', [defectNorth])).status).toBe(201)

    const naming = async (entity: string, recordId: string, wanted: object) =>
      database.forTenant({ tenantId: tenant, userId: 'u-south' }, async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(
          sql`insert into sync_conflicts
                (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id, recorded_at)
              values (${tenant}, ${newId()}, ${entity}, ${recordId}, 'record_missing', array['activityId'],
                      ${JSON.stringify(wanted)}::jsonb, '{}'::jsonb, '{}'::jsonb, 'tablet-a', now())
              returning id`,
        )

        return rows[0]?.id ?? ''
      })
    const throughTheSouth = {
      emptied: await naming('activity_answers', answerSouth, { activityId: emptied }),
      kept: await naming('activity_answers', answerSouth, { activityId: kept }),
      defect: await naming('attachments', newId(), { activityId: south, defectId: defectNorth }),
      invented: await naming('attachments', newId(), { activityId: south, defectId: newId() }),
    }
    const wantedOf = async (conflict: string) =>
      (await one<{ wanted: object }>('select wanted from sync_conflicts where id = $1', [conflict]))
        .wanted

    expect(await wantedOf(throughTheSouth.emptied)).toEqual({ activityId: emptied })
    expect(await wantedOf(throughTheSouth.kept)).toEqual({ activityId: kept })
    expect(await wantedOf(throughTheSouth.defect)).toEqual({
      activityId: south,
      defectId: defectNorth,
    })
    expect(await wantedOf(throughTheSouth.invented)).not.toEqual({})

    // Nor when the records of the north they name are emptied only afterwards,
    // by whoever leads and sees every area.
    const laterActivity = await closedInspection(
      place.assetNorth,
      '2019-05-01',
      'Prüfung später geleert',
    )
    const { id: laterDefect } = await remediedDefect(place.assetNorth, '2019-06-01')
    const before = {
      activity: await naming('activity_answers', answerSouth, { activityId: laterActivity }),
      defect: await naming('attachments', newId(), { activityId: south, defectId: laterDefect }),
    }

    expect((await emptyActivities('u-lead', [laterActivity])).status).toBe(201)
    expect((await emptyDefects('u-lead', [laterDefect])).status).toBe(201)
    expect(await wantedOf(before.activity)).toEqual({ activityId: laterActivity })
    expect(await wantedOf(before.defect)).toEqual({ activityId: south, defectId: laterDefect })

    // Nor about a task of the north the pass removes.
    const { id: task } = await one<{ id: string }>(
      `insert into tasks (tenant_id, property_id, area_id, title, due_on, assignee_user_id, status, done_on)
       select tenant_id, id, area_id, 'Schlüssel im Norden holen', '2024-01-01', 'u-site', 'done', '2024-05-01'
         from properties where id = $1
       returning id`,
      [place.property],
    )
    const aboutTheTask = await conflictAbout('tasks', task, 'u-south')

    await removeAfterRetention(database, tenant)

    expect(await one('select count(*)::int as n from tasks where id = $1', [task])).toEqual({
      n: 0,
    })
    expect(await keptOf(aboutTheTask)).toEqual(full)
    // The conflicts through the south keep their values after all this too.
    expect(await wantedOf(throughTheSouth.kept)).toEqual({ activityId: kept })
  })

  /**
   * Two transactions at once (review of GHSA-98cv-mr3p-h5p6): the first holds
   * what it wrote open until `release` is called, the second starts once the
   * first has written. Whether the second waited for the first is what
   * `waited` says, read a moment after it started.
   */
  async function atOnce<T>(
    first: (tx: Parameters<Parameters<Database['forTenant']>[1]>[0]) => Promise<unknown>,
    firstOf: { userId?: string; pass?: boolean },
    second: () => Promise<T>,
  ): Promise<{ waited: boolean; result: T }> {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let wrote = () => {}
    const written = new Promise<void>((resolve) => {
      wrote = resolve
    })
    const opened = database.forTenant(
      firstOf.userId === undefined
        ? { tenantId: tenant, reason: 'probe' }
        : { tenantId: tenant, userId: firstOf.userId },
      async (tx) => {
        if (firstOf.pass) {
          await tx.execute(sql`select set_config('app.deadline_run', 'on', true)`)
          await tx.execute(sql`select set_config('app.all_areas', 'on', true)`)
        }

        try {
          await first(tx)
        } finally {
          wrote()
        }

        await held
      },
    )

    // A first transaction that fails says so here, instead of leaving the
    // test to wait for a signal that never comes.
    await Promise.race([written, opened])

    let done = false
    const after = second().then((result) => {
      done = true

      return result
    })

    await new Promise((resolve) => setTimeout(resolve, 400))

    const waited = !done

    release()
    await opened

    return { waited, result: await after }
  }

  async function answerIn(activityId: string): Promise<string> {
    return (
      await one<{ id: string }>(
        `insert into activity_answers (tenant_id, property_id, area_id, activity_id, field_key, result, remark)
         select tenant_id, property_id, area_id, id, 'door', 'not_ok', 'Tür bei Frau Huber schleift'
           from activities where id = $1
         returning id`,
        [activityId],
      )
    ).id
  }

  /** A task done in 2024, which the pass removes; deleting it writes nothing into the log. */
  async function oldTask(): Promise<string> {
    return (
      await one<{ id: string }>(
        `insert into tasks (tenant_id, property_id, area_id, title, due_on, assignee_user_id, status, done_on)
         select tenant_id, id, area_id, 'Schlüssel bei Frau Huber holen', '2024-01-01', 'u-site', 'done', '2024-05-01'
           from properties where id = $1
         returning id`,
        [place.property],
      )
    ).id
  }

  it('keep nothing when a device writes one while an emptying is not committed yet', async () => {
    const activity = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung zugleich')
    const answer = await answerIn(activity)
    const { waited, result } = await atOnce(
      (tx) =>
        tx.execute(
          sql`insert into activity_emptyings (tenant_id, property_id, area_id, activity_id, confirmed_by)
              select tenant_id, property_id, area_id, id, 'u-lead' from activities where id = ${activity}`,
        ),
      { userId: 'u-lead' },
      () => conflictAbout('activity_answers', answer, 'u-site'),
    )

    expect(waited).toBe(true)
    expect(await keptOf(result)).toEqual(none)
  })

  it('keep nothing when an emptying comes while a conflict is not committed yet', async () => {
    const activity = await closedInspection(place.assetNorth, '2019-05-01', 'Prüfung danach')
    const answer = await answerIn(activity)
    let conflict = ''
    const { waited, result } = await atOnce(
      async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(
          sql`insert into sync_conflicts
                (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id, recorded_at)
              values (${tenant}, ${newId()}, 'activity_answers', ${answer}, 'changed_elsewhere', array['remark'],
                      ${JSON.stringify(full.wanted)}::jsonb, ${JSON.stringify(full.seen)}::jsonb,
                      ${JSON.stringify(full.found)}::jsonb, 'tablet-a', now())
              returning id`,
        )

        conflict = rows[0]?.id ?? ''
      },
      { userId: 'u-site' },
      () => emptyActivities('u-lead', [activity]),
    )

    expect(waited).toBe(true)
    expect(result.status).toBe(201)
    expect(await keptOf(conflict)).toEqual(none)
  })

  it('keep nothing when a device writes one while the pass removes a task', async () => {
    const task = await oldTask()
    const { waited, result } = await atOnce(
      (tx) => tx.execute(sql`delete from tasks where id = ${task}`),
      { pass: true },
      () => conflictAbout('tasks', task, 'u-site'),
    )

    expect(waited).toBe(true)
    expect(await keptOf(result)).toEqual(none)
  })

  it('keep nothing when the pass removes a task while a conflict is not committed yet', async () => {
    const task = await oldTask()
    let conflict = ''
    const { waited } = await atOnce(
      async (tx) => {
        const { rows } = await tx.execute<{ id: string }>(
          sql`insert into sync_conflicts
                (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id, recorded_at)
              values (${tenant}, ${newId()}, 'tasks', ${task}, 'changed_elsewhere', array['remark'],
                      ${JSON.stringify(full.wanted)}::jsonb, ${JSON.stringify(full.seen)}::jsonb,
                      ${JSON.stringify(full.found)}::jsonb, 'tablet-a', now())
              returning id`,
        )

        conflict = rows[0]?.id ?? ''
      },
      { userId: 'u-site' },
      () =>
        database.forTenant({ tenantId: tenant, reason: 'probe' }, async (tx) => {
          await tx.execute(sql`select set_config('app.deadline_run', 'on', true)`)
          await tx.execute(sql`select set_config('app.all_areas', 'on', true)`)
          await tx.execute(sql`delete from tasks where id = ${task}`)
        }),
    )

    expect(waited).toBe(true)
    expect(await keptOf(conflict)).toEqual(none)
  })
})

describe('the years', () => {
  it('are those of the law in the database, as the domain names them', async () => {
    const other = newId<'tenant'>()
    const years = await database.forTenant(
      { tenantId: other as TenantId, reason: 'probe' },
      async (tx) =>
        Object.fromEntries(
          await Promise.all(
            recordRetentionKinds.map(async (kind) => [
              kind,
              Number(
                (
                  await tx.execute<{ years: number }>(
                    sql`select public.record_retention_years(${kind}) as years`,
                  )
                ).rows[0]?.years,
              ),
            ]),
          ),
        ),
    )

    expect(years).toEqual(recordRetentionYears)
  })

  it('are lengthened by the operator and never shortened', async () => {
    const shortened = await http()
      .put('/settings/record-retention')
      .set(testIdentityHeader, by('u-lead'))
      .send({ activity: 2, defect: null, task: null, reading_person: null, booking_person: null })

    expect(shortened.status).toBe(400)
    expect(
      await refusalOf(
        'u-lead',
        sql`insert into record_retention_settings (tenant_id, activity_years) values (${tenant}, 2)`,
      ),
    ).toBe('23514')

    const lengthened = await http()
      .put('/settings/record-retention')
      .set(testIdentityHeader, by('u-lead'))
      .send({ activity: 10, defect: null, task: 2, reading_person: null, booking_person: null })

    expect(lengthened.status).toBe(200)
    expect(lengthened.body).toEqual({
      activity: 10,
      defect: null,
      task: 2,
      reading_person: null,
      booking_person: null,
      access_reveal: null,
    })

    // An activity ended in 2019 is now kept to the end of 2029.
    const id = await closedInspection(place.assetNorth, '2019-05-01', 'Länger aufbewahrt')

    expect((await emptyActivities('u-lead', [id])).status).toBe(409)

    await http().put('/settings/record-retention').set(testIdentityHeader, by('u-lead')).send({
      activity: null,
      defect: null,
      task: null,
      reading_person: null,
      booking_person: null,
    })
  })
})

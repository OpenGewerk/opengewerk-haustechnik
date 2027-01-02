import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { PDFDocument } from '@cantoo/pdf-lib'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  addDays,
  catalogueOf,
  type DutyEvidenceEntry,
  type DutyId,
  type EmptiedEvidencePage,
  type EvidenceId,
  type IsoDate,
  type RetentionProposals,
  type RoleKey,
  shippedRoles,
  type StatedRetention,
  type TenantId,
} from '@opengewerk/haustechnik-domain'
import { Database, FileStore, newId, takeUnfiledFiles } from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'
import type { Pool } from 'pg'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { openEveryArea } from '../database/every-area.js'
import {
  applicationDatabaseUrl,
  connect,
  migrationsFolder,
  resetToMigrated,
  testIdentityHeader,
  waitingForALock,
} from '../database/test-database.js'
import { leastState, nextEvidenceNumber } from '../database/test-evidence.js'
import { runDeadlinesOf } from '../deadlines/engine.js'
import { evidenceSource } from '../deadlines/sources.js'
import { askedAlone } from '../deadlines/test-sources.js'
import { stateFingerprint } from '../evidence/fingerprint.js'
import { writeEvidence } from '../evidence/write.js'
import { goneFrom } from '../prints/evidence-bundle.js'
import { dayInGermany } from '../today.js'
import { ApiModule } from './api.module.js'
import { as, testIdentities } from './test-identity.js'

/**
 * The retention of an evidence and its end (#340, section 2.6 of the concept,
 * ADR 0004, addendum of 17.10.2026): the end by each form of the rule, as the
 * database counts it; the longer retention of the operator, never shorter;
 * the confirmation of whoever leads, which the database checks itself; the
 * empty shell with number, duty, day and result; and every other way to
 * change or remove an evidence refused as before.
 */

const tenant = newId<'tenant'>() as TenantId

const people: Readonly<Record<string, RoleKey>> = {
  'u-lead': 'management',
  'u-duties': 'technical_management',
  'u-site': 'site_management',
}

const catalogue = catalogueOf(probeCatalogueBundle)
const today = dayInGermany()

let admin: Pool
let database: Database
let app: INestApplication
/** Every page the renderer was asked for, the last one last. */
const printed: string[] = []
/** What happens while a page is made. */
let whilePrinting: (html: string) => Promise<void> = () => Promise.resolve()
const folder = mkdtempSync(join(tmpdir(), 'retention-'))

/** One duty for each form of the rule, each at an asset of its own. */
const duty = { years: '', next: '', inUse: '', own: '', book: '', bookLater: '', standing: '' }
const asset = { inUse: '', book: '', bookLater: '', standing: '' }
/** The evidence: a first one whose retention ends, and a later one whose does not. */
const proof = {
  years1: '',
  years2: '',
  next1: '',
  nextVoided: '',
  next2: '',
  inUse1: '',
  book1: '',
  bookLater1: '',
  standing1: '',
  standing2: '',
  own1: '',
  own2: '',
}

const retainedYears = (years: number): StatedRetention => ({
  kind: 'years',
  years,
  rule: 'probe_retention',
  on: '2020-01-01' as IsoDate,
})
const untilNext: StatedRetention = { kind: 'until_next_inspection', on: '2020-01-01' as IsoDate }
const whileInUse: StatedRetention = {
  kind: 'while_in_use',
  on: '2020-01-01' as IsoDate,
  yearsAfter: null,
  rule: null,
}
/** Kept as long as the building stands, whatever becomes of the asset (#724). */
const whileBuildingStands: StatedRetention = {
  kind: 'while_building_stands',
  on: '2020-01-01' as IsoDate,
}
/** Kept while the asset is used and five years after, as the book of an asset (#437). */
const fiveYearsAfter: StatedRetention = {
  kind: 'while_in_use',
  on: '2018-05-02' as IsoDate,
  yearsAfter: 5,
  rule: 'probe_book_retention',
}

async function onePage(): Promise<Uint8Array> {
  const made = await PDFDocument.create()

  made.addPage([200, 300])

  return made.save()
}

function http() {
  return request(app.getHttpServer())
}

function by(userId: string): string {
  return as(tenant, userId, people[userId] as RoleKey)
}

/** How many pages the document has: one of the list, and one for each evidence that follows. */
async function pagesOf(path: string, userId = 'u-duties'): Promise<number> {
  const answer = await http()
    .get(path)
    .set(testIdentityHeader, by(userId))
    .buffer(true)
    .parse((response, done) => {
      const parts: Buffer[] = []

      response.on('data', (part: Buffer) => parts.push(part))
      response.on('end', () => done(null, Buffer.concat(parts)))
    })
    .expect(200)

  return (await PDFDocument.load(answer.body as Buffer, { password: '' })).getPageCount()
}

/** An evidence of a duty on a day, with the retention its state names, put in past the application. */
async function evidenceOf(
  dutyId: string,
  performedOn: string,
  retention: StatedRetention | null,
): Promise<string> {
  const number = nextEvidenceNumber()
  const state = { ...leastState(number, performedOn as IsoDate, 'without_defects'), retention }
  const { rows } = await admin.query<{ id: string }>(
    `insert into evidence (tenant_id, property_id, area_id, duty_id, performed_on, result, number, origin,
                           examiner, examiner_organisation, written_by, state, fingerprint)
     select tenant_id, property_id, area_id, id, $2, 'without_defects', $3, 'report',
            'Erika Muster', 'Prüfstelle Süd', 'u-duties', $4, $5
       from duties where id = $1
     returning id`,
    [dutyId, performedOn, number, JSON.stringify(state), stateFingerprint(state)],
  )

  return rows[0]?.id ?? ''
}

async function proposed(): Promise<{ id: string; endedOn: string; retention: string }[]> {
  const answer = (
    await http()
      .get('/settings/evidence-retention/proposals')
      .set(testIdentityHeader, by('u-lead'))
      .expect(200)
  ).body as RetentionProposals

  return answer.proposals.map((each) => ({
    id: String(each.evidenceId),
    endedOn: each.endedOn,
    retention: each.retention,
  }))
}

/** What the application role is told when it writes this in a transaction of a person. */
async function refusalOf(userId: string, statement: ReturnType<typeof sql>): Promise<unknown> {
  try {
    await database.forTenant({ tenantId: tenant, userId }, (tx) => tx.execute(statement))
  } catch (error) {
    return (
      (error as { cause?: { code?: string }; code?: string }).cause?.code ??
      (error as { code?: string }).code
    )
  }

  return 'written'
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
      userId === 'u-lead' ? 'Sabine Krämer' : 'Jörg Albrecht',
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
      ApiModule.create(database, testIdentities, {
        catalogue,
        files: new FileStore(folder),
        renderer: async ({ html }) => {
          printed.push(html)
          await whilePrinting(html)

          return onePage()
        },
      }),
    ],
  }).compile()

  app = built.createNestApplication()
  await app.init()

  const made = async (path: string, body: object): Promise<string> => {
    const answer = await http().post(path).set(testIdentityHeader, by('u-duties')).send(body)

    if (answer.status !== 201) {
      throw new Error(`${path}: ${JSON.stringify(answer.body)}`)
    }

    return answer.body.id
  }
  const property = await made('/properties', {
    name: 'Werkhof Nord',
    street: 'Probeweg 1',
    postalCode: '68535',
    city: 'Edingen-Neckarhausen',
    federalState: 'DE-BW',
  })
  const building = await made(`/properties/${property}/buildings`, {
    name: 'Halle 1',
    kinds: ['school'],
  })
  const elevatorAt = (name: string) =>
    made(`/buildings/${building}/assets`, { kind: 'probe.elevator', name })
  const dutyAt = async (assetId: string) =>
    (
      await admin.query<{ id: string }>(
        `insert into duties (tenant_id, property_id, area_id, asset_id, label, basis, source_note,
                             counting, interval_months, confirmed_by)
         select tenant_id, property_id, area_id, id, 'Sichtkontrolle', 'own_decision', 'Hausordnung',
                'from_performance', 12, 'u-duties'
           from assets where id = $1
         returning id`,
        [assetId],
      )
    ).rows[0]?.id ?? ''

  duty.years = await dutyAt(await elevatorAt('Aufzug A'))
  duty.next = await dutyAt(await elevatorAt('Aufzug B'))
  asset.inUse = await elevatorAt('Aufzug C')
  duty.inUse = await dutyAt(asset.inUse)
  duty.own = await dutyAt(await elevatorAt('Aufzug D'))
  asset.book = await elevatorAt('Aufzug E')
  duty.book = await dutyAt(asset.book)
  asset.bookLater = await elevatorAt('Aufzug F')
  duty.bookLater = await dutyAt(asset.bookLater)
  asset.standing = await elevatorAt('Aufzug G')
  duty.standing = await dutyAt(asset.standing)

  proof.years1 = await evidenceOf(duty.years, '2020-03-14', retainedYears(2))
  proof.years2 = await evidenceOf(duty.years, '2020-01-10', retainedYears(10))
  proof.next1 = await evidenceOf(duty.next, '2021-05-03', untilNext)
  // A later one declared invalid ends nothing: the next inspection is the one that counts.
  proof.nextVoided = await evidenceOf(duty.next, '2021-09-01', untilNext)
  await admin.query(
    `insert into evidence_voidings (tenant_id, property_id, area_id, evidence_id, reason, voided_by)
     select tenant_id, property_id, area_id, id, 'Falsche Anlage.', 'u-lead' from evidence where id = $1`,
    [proof.nextVoided],
  )
  proof.next2 = await evidenceOf(duty.next, '2022-06-01', untilNext)
  proof.inUse1 = await evidenceOf(duty.inUse, '2022-09-09', whileInUse)
  proof.book1 = await evidenceOf(duty.book, '2018-05-02', fiveYearsAfter)
  proof.bookLater1 = await evidenceOf(duty.bookLater, '2018-05-02', fiveYearsAfter)
  proof.standing1 = await evidenceOf(duty.standing, '2019-02-11', whileBuildingStands)
  proof.standing2 = await evidenceOf(duty.standing, '2022-02-11', whileBuildingStands)
  proof.own1 = await evidenceOf(duty.own, '2021-04-01', null)
  proof.own2 = await evidenceOf(duty.own, '2023-04-01', null)
})

afterAll(async () => {
  await app.close()
  await database.close()
  await admin.end()
  rmSync(folder, { recursive: true, force: true })
})

describe('the retention of an evidence (#340)', () => {
  it('ends by each form of its rule, and before that nothing is proposed', async () => {
    // Years from the day; until the next inspection of the duty; an own duty
    // like that; the second of each has not ended, nor has the asset in use.
    expect(await proposed()).toEqual([
      { id: proof.years1, endedOn: '2022-03-14', retention: '2 Jahre' },
      { id: proof.next1, endedOn: '2022-06-01', retention: 'Bis zur nächsten Prüfung' },
      { id: proof.nextVoided, endedOn: '2022-06-01', retention: 'Bis zur nächsten Prüfung' },
      {
        id: proof.own1,
        endedOn: '2023-04-01',
        retention: 'Bis zur nächsten Prüfung, eigene Pflicht',
      },
    ])

    // As long as the asset is used: until the day it is removed. Out of
    // service is not removed; it can come back.
    await admin.query(
      `insert into asset_lifecycle (tenant_id, property_id, area_id, asset_id, state, valid_from)
       select tenant_id, property_id, area_id, id, 'out_of_service', $2 from assets where id = $1`,
      [asset.inUse, addDays(today, -10)],
    )
    expect((await proposed()).map((each) => each.id)).not.toContain(proof.inUse1)

    await admin.query(
      `insert into asset_lifecycle (tenant_id, property_id, area_id, asset_id, state, valid_from)
       select tenant_id, property_id, area_id, id, 'removed', $2 from assets where id = $1`,
      [asset.inUse, addDays(today, -1)],
    )
    expect(await proposed()).toContainEqual({
      id: proof.inUse1,
      endedOn: addDays(today, -1),
      retention: 'Solange die Anlage verwendet wird',
    })
  })

  it('lasts the years after the use of its asset its state names, and a removal taken back ends nothing (#437)', async () => {
    const removed = async (assetId: string, on: string) =>
      (
        await admin.query<{ id: string }>(
          `insert into asset_lifecycle (tenant_id, property_id, area_id, asset_id, state, valid_from)
           select tenant_id, property_id, area_id, id, 'removed', $2 from assets where id = $1
           returning id`,
          [assetId, on],
        )
      ).rows[0]?.id ?? ''
    const takenBack = (entryId: string) =>
      admin.query('update asset_lifecycle set deleted_at = now() where id = $1', [entryId])

    // Removed in 2019 and kept five years after: ended in 2024. Removed
    // yesterday: it stays another five years.
    const earlier = await removed(asset.book, '2019-03-01')
    const later = await removed(asset.bookLater, addDays(today, -1))

    expect(await proposed()).toContainEqual({
      id: proof.book1,
      endedOn: '2024-03-01',
      retention: 'Solange die Anlage verwendet wird und 5 Jahre danach',
    })
    expect((await proposed()).map((each) => each.id)).not.toContain(proof.bookLater1)

    // The removal taken back, the asset is in use again, and nothing ends.
    await takenBack(earlier)
    await takenBack(later)
    expect((await proposed()).map((each) => each.id)).not.toContain(proof.book1)
  })

  it('has no end while the building stands, not by the next inspection and not by the removal of its asset (#724)', async () => {
    const standing = [proof.standing1, proof.standing2]
    const ids = async () => (await proposed()).map((each) => each.id)

    for (const id of standing) {
      expect(await ids()).not.toContain(id)
    }

    await admin.query(
      `insert into asset_lifecycle (tenant_id, property_id, area_id, asset_id, state, valid_from)
       select tenant_id, property_id, area_id, id, 'removed', $2 from assets where id = $1`,
      [asset.standing, addDays(today, -1)],
    )

    for (const id of standing) {
      expect(await ids()).not.toContain(id)
    }

    // The database holds it as well, past every proposal.
    const { rows } = await admin.query<{ ends: string | null }>(
      'select evidence_retention_ends(id)::text as ends from evidence where id = any($1)',
      [standing],
    )

    expect(rows).toEqual([{ ends: null }, { ends: null }])
  })

  it('stops the rollback that would let such an evidence end with the next inspection (#724)', async () => {
    const down = readFileSync(
      join(migrationsFolder, 'down', '0142_retention_while_building_stands.sql'),
      'utf8',
    )
    const connection = await admin.connect()

    try {
      await connection.query('begin')
      await expect(connection.query(down)).rejects.toThrow('solange das Gebäude steht')
    } finally {
      await connection.query('rollback')
      connection.release()
    }
  })

  it('is told the engine for one evidence alone as among all of them', async () => {
    const { all, alone, unknown } = await askedAlone(
      database,
      tenant,
      evidenceSource({ today: () => today }),
    )

    expect(all.map(({ sourceId }) => sourceId)).toEqual(
      expect.arrayContaining([proof.years1, proof.next1]),
    )
    expect(alone).toEqual(all.map((deadline) => [deadline]))
    expect(unknown).toEqual([])
  })

  it('lasts longer with the setting of the operator, and never shorter', async () => {
    const set = (minimumYears: unknown) =>
      http()
        .put('/settings/evidence-retention')
        .set(testIdentityHeader, by('u-lead'))
        .send({ minimumYears })

    try {
      await set(30).expect(200)
      expect(await proposed()).toEqual([])

      // A year less than every rule: the rule counts, nothing ends sooner.
      await set(1).expect(200)
      expect((await proposed()).map((each) => each.id).sort()).toEqual(
        [proof.years1, proof.next1, proof.nextVoided, proof.own1, proof.inUse1].sort(),
      )
      expect((await proposed()).find((each) => each.id === proof.years1)).toEqual({
        id: proof.years1,
        endedOn: '2022-03-14',
        retention: '2 Jahre, mindestens 1 Jahr',
      })

      await set(0).expect(400)
      await set(51).expect(400)
      await set('drei').expect(400)
    } finally {
      await set(null).expect(200)
    }
  })

  it('is confirmed by whoever leads the operator alone, and the database checks it itself', async () => {
    const confirmation = (confirmedBy: string, evidenceId: string) =>
      sql`insert into evidence_emptyings (tenant_id, property_id, area_id, evidence_id, confirmed_by)
          select tenant_id, property_id, area_id, id, ${confirmedBy} from evidence where id = ${evidenceId}`

    // Somebody who does not lead, past every route.
    expect(await refusalOf('u-duties', confirmation('u-duties', proof.years1))).toBe('HT008')
    // Whoever leads, in the name of somebody else.
    expect(await refusalOf('u-lead', confirmation('u-duties', proof.years1))).toBe('HT008')
    // Whoever leads, before the end.
    expect(await refusalOf('u-lead', confirmation('u-lead', proof.years2))).toBe('HT008')

    // Through the route, all or nothing: one that has not ended stops the rest.
    const refused = await http()
      .post('/settings/evidence-retention/emptyings')
      .set(testIdentityHeader, by('u-lead'))
      .send({ evidenceIds: [proof.own1, proof.years2] })
      .expect(409)

    expect(refused.body.message).toBe('Die Aufbewahrung dieses Nachweises ist nicht abgelaufen.')
    expect(
      (await admin.query('select emptied_at from evidence where id = $1', [proof.own1])).rows[0],
    ).toEqual({ emptied_at: null })
  })

  it('is confirmed by nobody who could make themselves lead (review of #410)', () => {
    // Only the role that leads hands out roles, and no route makes a role: a
    // tenant gets its roles when it comes into being. So leading is nothing
    // somebody who does not lead could give themselves.
    expect(
      shippedRoles
        .filter((role) => role.rights.includes('membership.write'))
        .map((role) => role.key),
    ).toEqual(shippedRoles.filter((role) => role.leads).map((role) => role.key))
  })

  it('keeps an evidence as written on every other way, also as its owner', async () => {
    const shell = sql`update evidence
                         set state = '{"version": 0}'::jsonb, emptied_at = now(), examiner = null,
                             examiner_organisation = null, written_by = null
                       where id = ${proof.years1}`

    expect(await refusalOf('u-lead', shell)).toBe('HT003')
    expect(
      await refusalOf(
        'u-lead',
        sql`update evidence set examiner = null where id = ${proof.years1}`,
      ),
    ).toBe('HT003')
    expect(
      await refusalOf('u-lead', sql`delete from evidence where id = ${proof.years1}`),
    ).not.toBe('written')
    await expect(
      admin.query('update evidence set examiner = null where id = $1', [proof.years1]),
    ).rejects.toMatchObject({ code: 'HT003' })
    await expect(
      admin.query('delete from evidence where id = $1', [proof.years1]),
    ).rejects.toMatchObject({ code: 'HT003' })

    // And with the check of the confirmation switched off by the owner, the
    // lock of the evidence still asks the end itself.
    const owner = await admin.connect()

    try {
      await owner.query('begin')
      await owner.query(
        'alter table evidence_emptyings disable trigger evidence_emptying_confirmed',
      )
      await expect(
        owner.query(
          `insert into evidence_emptyings (tenant_id, property_id, area_id, evidence_id, confirmed_by, ended_on)
           select tenant_id, property_id, area_id, id, 'u-lead', '2020-01-01' from evidence where id = $1`,
          [proof.years2],
        ),
      ).rejects.toMatchObject({ code: 'HT003' })
    } finally {
      await owner.query('rollback')
      owner.release()
    }
  })

  it('leaves the empty shell, without its print, its reasons and a line in the change log', async () => {
    // A print of the first, a declaration of invalidity of the other, and the deadlines of the end.
    const sha256 = 'a'.repeat(64)

    await admin.query(
      `insert into files (tenant_id, sha256, size_bytes, media_type) values ($1, $2, 2048, 'application/pdf')`,
      [tenant, sha256],
    )
    await admin.query(
      `insert into prints (tenant_id, property_id, area_id, evidence_id, sha256)
       select tenant_id, property_id, area_id, id, $2 from evidence where id = $1`,
      [proof.years1, sha256],
    )
    await admin.query(
      `insert into evidence_voidings (tenant_id, property_id, area_id, evidence_id, reason, voided_by)
       select tenant_id, property_id, area_id, id, 'Der Bericht gehört zu Aufzug A, Prüfer Erika Muster.', 'u-lead'
         from evidence where id = $1`,
      [proof.next1],
    )
    await runDeadlinesOf({ database, catalogue, now: () => new Date() }, tenant, new Date())

    const deadlineOf = async (evidenceId: string) =>
      (
        await admin.query<{ kind: string; status: string; closed_by: string | null }>(
          'select kind, status, closed_by from deadlines where evidence_id = $1',
          [evidenceId],
        )
      ).rows
    const loggedOf = async (table: string, id: string) =>
      Number(
        (
          await admin.query<{ entries: string }>(
            'select count(*) as entries from audit_entries where table_name = $1 and record_id = $2',
            [table, id],
          )
        ).rows[0]?.entries,
      )

    expect(await deadlineOf(proof.years1)).toEqual([
      { kind: 'evidence.retention_ends', status: 'open', closed_by: null },
    ])
    // None for one whose end is still to come.
    expect(await deadlineOf(proof.years2)).toEqual([])

    const logged = await loggedOf('evidence', proof.years1)

    expect(
      (
        await http()
          .post('/settings/evidence-retention/emptyings')
          .set(testIdentityHeader, by('u-lead'))
          .send({ evidenceIds: [proof.years1, proof.next1] })
          .expect(201)
      ).body,
    ).toEqual({ emptied: 2 })

    const { rows } = await admin.query(
      `select state, fingerprint, emptied_at is not null as emptied, number, performed_on::text, result,
              examiner, examiner_organisation, written_by, result_reason
         from evidence where id = $1`,
      [proof.years1],
    )

    expect(rows[0]).toEqual({
      state: { version: 0 },
      fingerprint: stateFingerprint({ version: 0 } as never),
      emptied: true,
      number: expect.stringMatching(/^NW-TEST-\d{5}$/),
      performed_on: '2020-03-14',
      result: 'without_defects',
      examiner: null,
      examiner_organisation: null,
      written_by: null,
      result_reason: null,
    })
    expect(
      (
        await admin.query('select count(*)::int as n from prints where evidence_id = $1', [
          proof.years1,
        ])
      ).rows[0],
    ).toEqual({ n: 0 })
    expect(
      (
        await admin.query(
          'select reason, voided_by from evidence_voidings where evidence_id = $1',
          [proof.next1],
        )
      ).rows[0],
    ).toEqual({ reason: 'Gelöscht nach Ablauf der Aufbewahrung.', voided_by: 'u-lead' })
    expect(await deadlineOf(proof.years1)).toEqual([
      { kind: 'evidence.retention_ends', status: 'done', closed_by: 'u-lead' },
    ])
    // What went is not copied into the change log; the confirmation stands in it.
    expect(await loggedOf('evidence', proof.years1)).toBe(logged)
    expect(
      (
        await admin.query<{ id: string }>(
          'select id from evidence_emptyings where evidence_id = $1',
          [proof.years1],
        )
      ).rows.length,
    ).toBe(1)

    // In a transaction that confirms one, the log still writes what else
    // happens there, such as a declaration of invalidity of another (review of #410).
    const other = await database.forTenant({ tenantId: tenant, userId: 'u-lead' }, async (tx) => {
      await tx.execute(
        sql`insert into evidence_emptyings (tenant_id, property_id, area_id, evidence_id, confirmed_by)
            select tenant_id, property_id, area_id, id, 'u-lead' from evidence where id = ${proof.own1}`,
      )

      const { rows: voided } = await tx.execute<{ id: string }>(
        sql`insert into evidence_voidings (tenant_id, property_id, area_id, evidence_id, reason, voided_by)
            select tenant_id, property_id, area_id, id, 'Falsche Anlage.', 'u-lead'
              from evidence where id = ${proof.years2}
            returning id`,
      )

      return voided[0]?.id ?? ''
    })

    expect(await loggedOf('evidence_voidings', other)).toBeGreaterThan(0)

    // Once, and nothing more is proposed of it.
    expect((await proposed()).map((each) => each.id)).not.toContain(proof.years1)
    expect(
      (
        await http()
          .post('/settings/evidence-retention/emptyings')
          .set(testIdentityHeader, by('u-lead'))
          .send({ evidenceIds: [proof.years1] })
          .expect(409)
      ).body.message,
    ).toBe('Dieser Nachweis ist schon gelöscht.')
  })

  describe('behind a list that names it (#740, #744)', () => {
    const register = '/duties/evidence-register/pdf?attach=1'
    const emptiedMark = 'Nach Ablauf der Aufbewahrung geleert'

    const bookOf = async (dutyId: string) => {
      const { rows } = await admin.query<{ asset_id: string }>(
        'select asset_id from duties where id = $1',
        [dutyId],
      )

      return `/assets/${rows[0]?.asset_id ?? ''}/book/pdf?attach=1`
    }

    const numberOf = async (id: string) =>
      (await admin.query<{ number: string }>('select number from evidence where id = $1', [id]))
        .rows[0]?.number ?? ''

    it('is left out where it is emptied once it was read, and is not said to be out of sight', async () => {
      // Read before the later one, whose print is made for the first time.
      const read = await evidenceOf(duty.years, '2019-04-02', retainedYears(2))
      const later = await numberOf(proof.years2)
      let emptied = 0

      whilePrinting = async (html) => {
        if (emptied === 0 && html.includes(later)) {
          expect(printed.some((page) => page.includes('02.04.2019'))).toBe(true)
          emptied = (
            await http()
              .post('/settings/evidence-retention/emptyings')
              .set(testIdentityHeader, by('u-lead'))
              .send({ evidenceIds: [read] })
          ).status
        }
      }

      try {
        expect(await pagesOf(await bookOf(duty.years))).toBe(2)
      } finally {
        whilePrinting = () => Promise.resolve()
      }

      expect(emptied).toBe(201)
      expect(printed.at(-1)).toContain('Die Nachweise folgen ab Seite 2.')
      expect(printed.at(-1)).not.toContain('nicht mehr sichtbar')
    })

    it('is not counted among those out of sight where it was emptied before', async () => {
      const south = (
        await http().post('/areas').set(testIdentityHeader, by('u-lead')).send({ name: 'Süd' })
      ).body.id as string
      const sees = async (areaIds: readonly string[]) => {
        await http()
          .put('/areas/members/u-site')
          .set(testIdentityHeader, by('u-lead'))
          .send({ all: areaIds.length === 0, areaIds })
          .expect(200)
      }
      // Never printed, so that both documents take their time at one.
      await evidenceOf(duty.years, '2019-05-02', retainedYears(30))
      await sees([])

      const { rows } = await admin.query<{ gone: number }>(
        `select count(*)::int as gone
           from (select distinct on (duty_id) emptied_at from evidence
                  order by duty_id, performed_on desc) as last
          where emptied_at is null`,
      )

      for (const [path, gone] of [
        [register, rows[0]?.gone],
        // The one of just now and the later one; two more are emptied.
        [await bookOf(duty.years), 2],
      ] as const) {
        let moved = false

        whilePrinting = async () => {
          if (!moved) {
            moved = true
            await sees([south])
          }
        }

        try {
          expect(await pagesOf(path, 'u-site')).toBe(1)
        } finally {
          whilePrinting = () => Promise.resolve()
          await sees([])
        }

        expect(moved).toBe(true)
        expect(printed.at(-1)).toContain(goneFrom({ gone: gone ?? 0 }))
      }
    })

    it('is marked in the register as in the book, and neither says it went out of sight', async () => {
      for (const path of [register, await bookOf(duty.years)]) {
        await http().get(path).set(testIdentityHeader, by('u-duties')).expect(200)
        // Others follow the list.
        expect(printed.at(-1)).toContain('Die Nachweise folgen ab Seite 2.')
        expect(printed.at(-1)).not.toContain('nicht mehr sichtbar')
        expect(printed.at(-1)).toContain(emptiedMark)
      }

      const table = await http()
        .get('/duties/evidence-register/table?format=csv')
        .set(testIdentityHeader, by('u-duties'))
        .expect(200)
      const marked = table.text.split('\n').filter((row) => row.includes(emptiedMark))

      expect(marked).toHaveLength(1)
      expect(marked[0]).toContain(await numberOf(proof.years1))
    })
  })

  it('takes the files of its prints, its signed PDF and its certificate along, unless something else names them (#522, #552)', async () => {
    const printed = 'b'.repeat(64)
    const shared = 'c'.repeat(64)
    const signed = 'd'.repeat(64)
    const certificate = 'e'.repeat(64)
    const alsoNamed = 'f'.repeat(64)

    for (const sha256 of [printed, shared, signed, certificate, alsoNamed]) {
      await admin.query(
        `insert into files (tenant_id, sha256, size_bytes, media_type) values ($1, $2, 2048, 'application/pdf')`,
        [tenant, sha256],
      )
    }

    // The same bytes in another tenant, which an emptying here leaves alone.
    const neighbour = newId<'tenant'>() as TenantId

    await admin.query('insert into tenants (id, name) values ($1, $2)', [neighbour, 'Nachbar'])
    await admin.query(
      `insert into files (tenant_id, sha256, size_bytes, media_type) values ($1, $2, 2048, 'application/pdf')`,
      [neighbour, printed],
    )

    /** An evidence of a report whose state names the file of its certificate. */
    const reported = async (performedOn: string, years: number, files: readonly string[]) => {
      const number = nextEvidenceNumber()
      const state = {
        ...leastState(number, performedOn as IsoDate, 'without_defects'),
        retention: retainedYears(years),
        files: files.map((sha256) => ({
          sha256,
          name: 'bericht.pdf',
          mediaType: 'application/pdf',
        })),
      }
      const { rows } = await admin.query<{ id: string }>(
        `insert into evidence (tenant_id, property_id, area_id, duty_id, performed_on, result, number, origin,
                               examiner, examiner_organisation, written_by, state, fingerprint)
         select tenant_id, property_id, area_id, id, $2, 'without_defects', $3, 'report',
                'Erika Muster', 'Prüfstelle Süd', 'u-duties', $4, $5
           from duties where id = $1
         returning id`,
        [duty.years, performedOn, number, JSON.stringify(state), stateFingerprint(state)],
      )

      return rows[0]?.id ?? ''
    }
    /** The certificate of a report, as a document at the asset of the duty. */
    const filed = async (sha256: string) => {
      const { rows } = await admin.query<{ id: string }>(
        `insert into attachments (tenant_id, property_id, area_id, asset_id, title, kind)
         select tenant_id, property_id, area_id, asset_id, 'Prüfbericht', 'test_certificate'
           from duties where id = $1
         returning id`,
        [duty.years],
      )
      const id = rows[0]?.id ?? ''

      await admin.query(
        `insert into attachment_versions (tenant_id, attachment_id, sha256, file_name, media_type, size_bytes)
         values ($1, $2, $3, 'bericht.pdf', 'application/pdf', 2048)`,
        [tenant, id, sha256],
      )

      return id
    }

    const ended = await reported('2019-02-01', 2, [certificate, alsoNamed])
    // A later report names one of the files as well, and its retention has not ended.
    await reported('2025-02-01', 10, [alsoNamed])

    const goes = await filed(certificate)
    const stays = await filed(alsoNamed)

    await admin.query(
      `insert into prints (tenant_id, property_id, area_id, evidence_id, sha256)
       select tenant_id, property_id, area_id, id, $2 from evidence where id = $1`,
      [ended, printed],
    )

    // Two PDFs with a higher signature, and a document names the bytes of one of them too.
    for (const sha256 of [signed, shared]) {
      await admin.query(
        `insert into evidence_signed_prints (tenant_id, property_id, area_id, evidence_id, sha256, signer, issuer,
                                             valid_from, valid_to, filed_by)
         select tenant_id, property_id, area_id, id, $2, 'Dr. Anna Becker', 'Dr. Anna Becker',
                '2018-01-01T00:00:00Z', '2028-01-01T00:00:00Z', 'u-lead'
           from evidence where id = $1`,
        [ended, sha256],
      )
    }

    await filed(shared)

    await http()
      .post('/settings/evidence-retention/emptyings')
      .set(testIdentityHeader, by('u-lead'))
      .send({ evidenceIds: [ended] })
      .expect(201)

    // What this tenant still has a row for; the bytes of the rest go with the sweep of the store.
    const { rows: held } = await admin.query<{ sha256: string }>(
      'select sha256 from files where tenant_id = $1 and sha256 = any($2::text[]) order by sha256',
      [tenant, [printed, shared, signed, certificate, alsoNamed]],
    )

    expect(held.map((row) => row.sha256)).toEqual([shared, alsoNamed])

    const { rows: elsewhere } = await admin.query<{ held: number }>(
      'select count(*)::int as held from files where tenant_id = $1 and sha256 = $2',
      [neighbour, printed],
    )

    expect(elsewhere).toEqual([{ held: 1 }])

    const { rows: documents } = await admin.query<{
      id: string
      title: string
      gone: boolean
      versions: number
    }>(
      `select a.id, a.title, a.deleted_at is not null as gone,
              (select count(*)::int from attachment_versions v where v.attachment_id = a.id) as versions
         from attachments a where a.id = any($1::uuid[])
        order by a.id = $2 desc`,
      [[goes, stays], goes],
    )

    expect(documents).toEqual([
      { id: goes, title: 'Gelöscht nach Ablauf der Aufbewahrung', gone: true, versions: 0 },
      { id: stays, title: 'Prüfbericht', gone: false, versions: 1 },
    ])
  })

  it('keeps its files from the run that takes what nobody filed, and a file nothing names goes after thirty days (#759)', async () => {
    const hashes = {
      old: '1'.repeat(64),
      young: '2'.repeat(64),
      ofReport: '3'.repeat(64),
      ofAnswer: '4'.repeat(64),
      ofDocument: '5'.repeat(64),
      preview: '6'.repeat(64),
      ofPrint: '7'.repeat(64),
      ofConflict: '8'.repeat(64),
      previewOfConflict: 'ab'.repeat(32),
      ofForgotten: 'ae'.repeat(32),
      ofDecided: 'ac'.repeat(32),
      ofConflictAnswer: 'af'.repeat(32),
      storedAgain: 'ad'.repeat(32),
    }

    for (const [name, sha256] of Object.entries(hashes)) {
      await admin.query(
        `insert into files (tenant_id, sha256, size_bytes, media_type, created_at)
         values ($1, $2, 2048, 'image/png', now() - $3 * interval '1 day')`,
        [tenant, sha256, name === 'young' ? 29 : 31],
      )
    }

    const number = nextEvidenceNumber()
    const state = {
      ...leastState(number, '2025-03-01' as IsoDate, 'without_defects'),
      files: [{ sha256: hashes.ofReport, name: 'bericht.png', mediaType: 'image/png' }],
      answers: [{ photo: { sha256: hashes.ofAnswer } }],
    }
    const { rows } = await admin.query<{ id: string }>(
      `insert into evidence (tenant_id, property_id, area_id, duty_id, performed_on, result, number, origin,
                             examiner, examiner_organisation, written_by, state, fingerprint)
       select tenant_id, property_id, area_id, id, '2025-03-01', 'without_defects', $2, 'report',
              'Erika Muster', 'Prüfstelle Süd', 'u-duties', $3, $4
         from duties where id = $1
       returning id`,
      [duty.years, number, JSON.stringify(state), stateFingerprint(state)],
    )

    await admin.query(
      `insert into prints (tenant_id, property_id, area_id, evidence_id, sha256)
       select tenant_id, property_id, area_id, id, $2 from evidence where id = $1`,
      [rows[0]?.id, hashes.ofPrint],
    )
    await admin.query(
      `with filed as (
         insert into attachments (tenant_id, property_id, area_id, asset_id, title, kind)
         select tenant_id, property_id, area_id, asset_id, 'Foto', 'concept' from duties where id = $1
         returning tenant_id, id)
       insert into attachment_versions (tenant_id, attachment_id, sha256, preview_sha256, file_name, media_type, size_bytes)
       select tenant_id, id, $2, $3, 'foto.png', 'image/png', 2048 from filed`,
      [duty.years, hashes.ofDocument, hashes.preview],
    )

    // What a device wanted to file, as long as nobody has decided on it.
    // Half a year after it came, nobody will.
    for (const [sha256, previewSha256, resolvedAt, days] of [
      [hashes.ofConflict, hashes.previewOfConflict, null, 179],
      [hashes.ofForgotten, null, null, 181],
      [hashes.ofDecided, null, '2026-10-01T08:00:00Z', 1],
    ]) {
      await admin.query(
        `insert into sync_conflicts
           (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id,
            recorded_at, resolved_at, created_at)
         values ($1, $2, 'attachment_versions', $3, 'record_missing', array['attachmentId'], $4, '{}', '{}',
                 'tablet-a', now(), $5, now() - make_interval(days => $6))`,
        [tenant, newId(), newId(), JSON.stringify({ sha256, previewSha256 }), resolvedAt, days],
      )
    }

    // The answers of an inspection travel as a text of JSON, and the photo of one
    // stands in there and nowhere else (#776).
    await admin.query(
      `insert into sync_conflicts
         (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id, recorded_at)
       values ($1, $2, 'activities', $3, 'changed_elsewhere', array['answers'], $4, '{}', '{}',
               'tablet-a', now())`,
      [
        tenant,
        newId(),
        newId(),
        JSON.stringify({
          answers: JSON.stringify([{ photo: { sha256: hashes.ofConflictAnswer } }]),
        }),
      ],
    )

    // First stored long ago, and by somebody again the day before yesterday.
    await admin.query(
      `insert into file_uploads (tenant_id, sha256, user_id, created_at, updated_at)
       values ($1, $2, 'u-duties', now() - interval '31 days', now() - interval '2 days')`,
      [tenant, hashes.storedAgain],
    )

    // The run looks in every area. Without that it meets no row that names a
    // file, and takes each old one for a file nobody filed (#776).
    const looked = await database.forTenant({ tenantId: tenant, reason: 'unfiled' }, async (tx) => {
      await openEveryArea(tx)

      const { rows: found } = await tx.execute<{ sha256: string }>(
        sql`select unfiled as sha256 from unfiled_files(now() - interval '30 days', '', 100) as unfiled`,
      )

      return found.map((row) => row.sha256)
    })

    expect(looked).not.toContain(hashes.ofDocument)
    expect(looked).not.toContain(hashes.preview)
    expect(looked).not.toContain(hashes.ofPrint)
    expect(looked).toContain(hashes.old)
    await takeUnfiledFiles(database, undefined, undefined, openEveryArea)

    const { rows: held } = await admin.query<{ sha256: string }>(
      'select sha256 from files where tenant_id = $1 and sha256 = any($2::text[]) order by sha256',
      [tenant, Object.values(hashes)],
    )

    expect(held.map((row) => row.sha256)).toEqual([
      hashes.young,
      hashes.ofReport,
      hashes.ofAnswer,
      hashes.ofDocument,
      hashes.preview,
      hashes.ofPrint,
      hashes.ofConflict,
      hashes.previewOfConflict,
      hashes.storedAgain,
      hashes.ofConflictAnswer,
    ])
  })

  it('is refused to a correction while an emptying of it is under way, once the emptying is done (#668)', async () => {
    const proof = await evidenceOf(duty.years, '2019-04-02', retainedYears(2))
    let emptied = () => {}
    let letGo = () => {}
    const begun = new Promise<void>((resolve) => {
      emptied = resolve
    })
    const done = new Promise<void>((resolve) => {
      letGo = resolve
    })
    // The emptying of whoever leads, in a transaction that stays open until
    // the correction has started to write.
    const emptying = database.forTenant({ tenantId: tenant, userId: 'u-lead' }, async (tx) => {
      await tx.execute(
        sql`insert into evidence_emptyings (tenant_id, property_id, area_id, evidence_id, confirmed_by)
            select tenant_id, property_id, area_id, id, 'u-lead' from evidence where id = ${proof}`,
      )
      emptied()
      await done
    })
    let answered = false

    await begun

    const correction = http()
      .post(`/evidence/${proof}/correction`)
      .set(testIdentityHeader, by('u-lead'))
      .send({
        reason: 'Tag falsch.',
        performedOn: '2019-04-03',
        result: 'without_defects',
        examiner: 'Erika Muster',
        examinerOrganisation: 'Prüfstelle Süd',
      })
      .then((response) => {
        answered = true

        return response
      })

    try {
      await waitingForALock(admin)
      expect(answered).toBe(false)
    } finally {
      letGo()
      await emptying
    }

    const refused = await correction

    expect(refused.status).toBe(409)
    expect(refused.body.message).toBe(
      'Dieser Nachweis ist nach Ablauf seiner Aufbewahrung gelöscht.',
    )
    expect(
      (
        await admin.query(
          'select count(*)::int as n from evidence where replaces_evidence_id = $1',
          [proof],
        )
      ).rows,
    ).toEqual([{ n: 0 }])
  })

  it('says what stays of it, and hands out and takes nothing more', async () => {
    const page = (
      await http()
        .get(`/evidence/${proof.years1}`)
        .set(testIdentityHeader, by('u-lead'))
        .expect(200)
    ).body as EmptiedEvidencePage

    expect(page).toMatchObject({
      id: proof.years1,
      dutyId: duty.years,
      performedOn: '2020-03-14',
      result: 'without_defects',
      emptied: { confirmedBy: 'Sabine Krämer', retention: '2 Jahre', endedOn: '2022-03-14' },
      voided: null,
    })
    expect(page).not.toHaveProperty('state')

    const listed = (
      await http()
        .get(`/duties/${duty.years}/evidence`)
        .set(testIdentityHeader, by('u-lead'))
        .expect(200)
    ).body as DutyEvidenceEntry[]

    expect(listed.find((entry) => entry.id === proof.years1)).toMatchObject({ emptied: true })
    expect(listed.find((entry) => entry.id === proof.years2)).not.toHaveProperty('emptied')

    await http()
      .get(`/evidence/${proof.years1}/files/0`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(409)
    await http()
      .get(`/evidence/${proof.years1}/pdf`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(404)
    await http()
      .post(`/evidence/${proof.years1}/voiding`)
      .set(testIdentityHeader, by('u-lead'))
      .send({ reason: 'Falscher Bericht.' })
      .expect(409)
    await http()
      .post(`/evidence/${proof.years1}/correction`)
      .set(testIdentityHeader, by('u-lead'))
      .send({ reason: 'Tag falsch.', performedOn: '2020-03-15', result: 'without_defects' })
      .expect(409)
    // Also a correction that read the evidence before it was emptied, as the
    // route does before its transaction, is refused when it writes (#668).
    await expect(
      database.forTenant({ tenantId: tenant, userId: 'u-lead' }, (tx) =>
        writeEvidence(
          tx,
          {
            tenantId: tenant,
            writtenBy: 'u-lead',
            at: new Date(),
            catalogue,
            nameOf: (userId) => userId,
          },
          {
            dutyId: duty.years as DutyId,
            activityId: null,
            origin: 'report',
            performedOn: '2020-03-15' as IsoDate,
            result: 'without_defects',
            resultReason: null,
            performedBy: null,
            examiner: { name: 'Erika Muster', organisation: 'Prüfstelle Süd' },
            signatures: [],
            files: [],
            defects: [],
            replaces: { evidenceId: proof.years1 as EvidenceId, reason: 'Tag falsch.' },
          },
        ),
      ),
    ).rejects.toThrow(
      'Dieser Nachweis ist nach Ablauf der Aufbewahrung gelöscht und wird nicht berichtigt.',
    )
    // And the shell stays as it is, for every role.
    await expect(
      admin.query('delete from evidence where id = $1', [proof.years1]),
    ).rejects.toMatchObject({ code: 'HT003' })
    await expect(
      admin.query('delete from evidence_emptyings where evidence_id = $1', [proof.years1]),
    ).rejects.toMatchObject({ code: 'HT009' })
  })
})

/**
 * A print is made outside a transaction, so its evidence may be emptied before
 * the print is kept (#743). The emptying took the prints there were, and one
 * written after it would stay, with everything it shows.
 */
describe('a print of an evidence that is emptied while it is made (#743)', () => {
  const keptOf = async (id: string) =>
    (
      await admin.query<{ prints: number; signed: number; files: number }>(
        `select (select count(*)::int from prints where evidence_id = $1) as prints,
                (select count(*)::int from evidence_signed_prints where evidence_id = $1) as signed,
                (select count(*)::int from files where tenant_id = $2) as files`,
        [id, tenant],
      )
    ).rows[0]

  /** Has the evidence emptied once while the next page is made, and says what the route answered. */
  async function emptiedWhilePrinting(id: string, work: () => Promise<void>): Promise<number> {
    let status = 0

    whilePrinting = async () => {
      if (status === 0) {
        status = (
          await http()
            .post('/settings/evidence-retention/emptyings')
            .set(testIdentityHeader, by('u-lead'))
            .send({ evidenceIds: [id] })
        ).status
      }
    }

    try {
      await work()
    } finally {
      whilePrinting = () => Promise.resolve()
    }

    return status
  }

  it('is not kept, and the PDF answers as at any evidence emptied', async () => {
    const id = await evidenceOf(duty.years, '2019-06-02', retainedYears(2))
    const before = await keptOf(id)

    expect(before).toMatchObject({ prints: 0, signed: 0 })
    expect(
      await emptiedWhilePrinting(id, async () => {
        await http().get(`/evidence/${id}/pdf`).set(testIdentityHeader, by('u-duties')).expect(404)
      }),
    ).toBe(201)
    expect(await keptOf(id)).toEqual(before)
  })

  it('is left out of the book it was made for, and nothing of it stays', async () => {
    const id = await evidenceOf(duty.own, '2019-07-02', retainedYears(2))

    // Kept for longer: it follows the list all the same.
    await evidenceOf(duty.own, '2019-07-03', retainedYears(30))

    const before = await keptOf(id)
    const { rows } = await admin.query<{ asset_id: string }>(
      'select asset_id from duties where id = $1',
      [duty.own],
    )

    // Every other evidence of the asset has its print, so the next page made is of this one.
    const { rows: others } = await admin.query<{ id: string }>(
      `select id from evidence
        where duty_id in (select id from duties where asset_id = $1)
          and id <> $2 and emptied_at is null`,
      [rows[0]?.asset_id, id],
    )

    for (const { id: other } of others) {
      await http().get(`/evidence/${other}/pdf`).set(testIdentityHeader, by('u-duties')).expect(200)
    }

    const files = (await keptOf(id))?.files

    expect(
      await emptiedWhilePrinting(id, async () => {
        // The list and the others, and no page of this one.
        expect(await pagesOf(`/assets/${rows[0]?.asset_id ?? ''}/book/pdf?attach=1`)).toBe(
          1 + others.length,
        )
      }),
    ).toBe(201)
    expect(others.length).toBeGreaterThan(0)
    expect(await keptOf(id)).toEqual({ ...before, files })
  })

  it('is refused by the database itself, for a print and for one signed', async () => {
    const id = await evidenceOf(duty.years, '2019-08-02', retainedYears(2))
    const sha256 = '9'.repeat(64)

    await admin.query(
      `insert into files (tenant_id, sha256, size_bytes, media_type) values ($1, $2, 2048, 'application/pdf')`,
      [tenant, sha256],
    )

    const print = sql`insert into prints (tenant_id, property_id, area_id, evidence_id, sha256)
                      select tenant_id, property_id, area_id, id, ${sha256} from evidence where id = ${id}`
    const signed = sql`insert into evidence_signed_prints
                         (tenant_id, property_id, area_id, evidence_id, sha256, signer, issuer, signed_at,
                          valid_from, valid_to, filed_by)
                       select tenant_id, property_id, area_id, id, ${sha256}, 'Erika Muster', 'Probe', now(),
                              now(), now(), 'u-duties'
                         from evidence where id = ${id}`

    // An emptying under way, not committed yet: what comes beside it waits.
    let emptied = () => {}
    let letGo = () => {}
    const begun = new Promise<void>((resolve) => {
      emptied = resolve
    })
    const done = new Promise<void>((resolve) => {
      letGo = resolve
    })
    const emptying = database.forTenant({ tenantId: tenant, userId: 'u-lead' }, async (tx) => {
      await tx.execute(
        sql`insert into evidence_emptyings (tenant_id, property_id, area_id, evidence_id, confirmed_by)
            select tenant_id, property_id, area_id, id, 'u-lead' from evidence where id = ${id}`,
      )
      emptied()
      await done
    })

    await begun

    const beside = refusalOf('u-duties', print)

    try {
      await waitingForALock(admin)
    } finally {
      letGo()
      await emptying
    }

    expect(await beside).toBe('HT010')
    expect(await refusalOf('u-duties', print)).toBe('HT010')
    expect(await refusalOf('u-duties', signed)).toBe('HT010')
    expect(await keptOf(id)).toMatchObject({ prints: 0, signed: 0 })
  })
})

/**
 * The conflicts of the sync about the activity of an evidence emptied and
 * what the emptying removed of it (GHSA-98cv-mr3p-h5p6): they keep nothing of
 * them, those from before and those that come after.
 */
describe('the conflicts of the sync about an evidence emptied', () => {
  it('keep nothing of its activity and its answers', async () => {
    const { rows: started } = await admin.query<{ id: string }>(
      `insert into activities (tenant_id, property_id, area_id, asset_id, kind, title, status,
                               closing_reason, responsible_user_id, ended_on)
       select tenant_id, property_id, area_id, asset_id, 'inspection', 'Prüfung Konflikte', 'not_performed',
              'Anlage außer Betrieb, Herr Maier informiert.', 'u-duties', '2020-03-14'
         from duties where id = $1
       returning id`,
      [duty.years],
    )
    const activity = started[0]?.id ?? ''
    const { rows: given } = await admin.query<{ id: string }>(
      `insert into activity_answers (tenant_id, property_id, area_id, activity_id, field_key, result, remark)
       select tenant_id, property_id, area_id, id, 'door', 'not_ok', 'Tür bei Frau Huber schleift'
         from activities where id = $1
       returning id`,
      [activity],
    )
    const answer = given[0]?.id ?? ''
    const number = nextEvidenceNumber()
    const state = {
      ...leastState(number, '2020-03-14' as IsoDate, 'without_defects'),
      retention: retainedYears(1),
    }
    const { rows: written } = await admin.query<{ id: string }>(
      `insert into evidence (tenant_id, property_id, area_id, duty_id, activity_id, performed_on, result, number,
                             origin, examiner, examiner_organisation, written_by, state, fingerprint)
       select tenant_id, property_id, area_id, id, $2, '2020-03-14', 'without_defects', $3, 'report',
              'Erika Muster', 'Prüfstelle Süd', 'u-duties', $4, $5
         from duties where id = $1
       returning id`,
      [duty.years, activity, number, JSON.stringify(state), stateFingerprint(state)],
    )
    const conflictAbout = async (entity: string, recordId: string) =>
      (
        await admin.query<{ id: string }>(
          `insert into sync_conflicts
             (tenant_id, operation_id, entity, record_id, reason, fields, wanted, seen, found, device_id, recorded_at)
           values ($1, $2, $3, $4, 'changed_elsewhere', array['remark'], '{"remark": "Tür bei Frau Huber klemmt"}',
                   '{"remark": "Tür bei Frau Huber schleift"}', '{"remark": "Tür ersetzt"}', 'tablet-a', now())
           returning id`,
          [tenant, newId(), entity, recordId],
        )
      ).rows[0]?.id ?? ''
    const keptOf = async (conflictId: string) =>
      (
        await admin.query('select fields, wanted, seen, found from sync_conflicts where id = $1', [
          conflictId,
        ])
      ).rows[0]
    const ofActivity = await conflictAbout('activities', activity)
    const ofAnswer = await conflictAbout('activity_answers', answer)

    await http()
      .post('/settings/evidence-retention/emptyings')
      .set(testIdentityHeader, by('u-lead'))
      .send({ evidenceIds: [written[0]?.id] })
      .expect(201)

    const none = { fields: [], wanted: {}, seen: {}, found: {} }

    expect(await keptOf(ofActivity)).toEqual(none)
    expect(await keptOf(ofAnswer)).toEqual(none)
    expect(
      (await admin.query('select count(*)::int as n from activity_answers where id = $1', [answer]))
        .rows[0],
    ).toEqual({ n: 0 })
    expect(await keptOf(await conflictAbout('activity_answers', answer))).toEqual(none)
  })
})

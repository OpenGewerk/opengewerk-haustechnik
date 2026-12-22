import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ExecutionContext, INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  type ActivityId,
  addDays,
  catalogueOf,
  type RoleKey,
  shippedRoles,
  type TenantId,
} from '@opengewerk/haustechnik-domain'
import {
  type Actor,
  Database,
  FileStore,
  newId,
  SecretKey,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { eq } from 'drizzle-orm'
import type { Pool, PoolClient } from 'pg'
import { lastValueFrom, of } from 'rxjs'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { pageFingerprint, pageOf } from '../activities/signing.js'
import { activities } from '../database/schema/index.js'
import {
  applicationDatabaseUrl,
  connect,
  resetToMigrated,
  standingInLine,
  testIdentityHeader,
} from '../database/test-database.js'
import { TenantFirstInterceptor, tenantFirst } from '../database/tenant-first.js'
import { runDeadlinesOf } from '../deadlines/engine.js'
import { forgetPushDevicesOf } from '../notifications/push.js'
import { removePastUnavailabilities } from '../planning/removal.js'
import { removeAfterRetention } from '../retention/removal.js'
import { dayInGermany } from '../today.js'
import { ApiModule } from './api.module.js'
import { as, onDevice, testIdentities } from './test-identity.js'

/**
 * Whatever changes something of an operator holds the operator first (#736),
 * its counter of the sync and its chain of the change log, and every row
 * after that. Two changes at the same moment then go one after the other,
 * and none of them is ended because the two wait for each other.
 *
 * The locks are held here until both stand in line, so chance decides
 * nothing: each pair met in a circle in one of its two orders before.
 */

const tenant = newId<'tenant'>() as TenantId

const people: Readonly<Record<string, RoleKey>> = {
  'u-lead': 'management',
  'u-duties': 'technical_management',
  'u-site': 'site_management',
  'u-tech': 'technician',
  // Whose last day was yesterday.
  'u-gone': 'technician',
}

const catalogue = catalogueOf(probeCatalogueBundle)
const today = dayInGermany()
const fileSha = 'd'.repeat(64)

let admin: Pool
let database: Database
let app: INestApplication
let template = ''
let home = ''
let south = ''
let count = 0

const http = () => request(app.getHttpServer())
const by = (userId: keyof typeof people & string) => as(tenant, userId, people[userId] as RoleKey)

type Answered = Pick<request.Response, 'status' | 'body'>
type Asked = () => Promise<Answered>
type Method = 'post' | 'put' | 'patch' | 'delete'

/** A request somebody sends, once it is asked for. */
const asks =
  (userId: keyof typeof people & string, method: Method, path: string, body?: object): Asked =>
  () =>
    http()
      [method](path)
      .set(testIdentityHeader, by(userId))
      .send(body)
      .then((answer) => answer)

/** What a request made, by its id; a refusal fails the test. */
async function made(path: string, body: object, userId = 'u-duties'): Promise<string> {
  const answer = await asks(userId, 'post', path, body)()

  if (answer.status >= 300) {
    throw new Error(`${path}: ${JSON.stringify(answer.body)}`)
  }

  return (answer.body as { id: string }).id
}

async function one<Row>(query: string, values: unknown[] = []): Promise<Row> {
  return (await admin.query(query, values)).rows[0] as Row
}

/** Holds the operator from here on, as a change under way does. */
async function hold(holder: PoolClient): Promise<void> {
  await holder.query('begin')
  await holder.query(
    "select set_config('app.tenant_id', $1, true), public.file_naming_lock($1::uuid)",
    [tenant],
  )
}

/** Holds the operator while something else begins, and lets go. */
async function whileHeld<Result>(begin: () => Promise<Result>): Promise<Result> {
  const holder = await admin.connect()

  try {
    await hold(holder)

    const begun = await begin()

    await holder.query('commit')

    return begun
  } finally {
    await holder.query('rollback')
    holder.release()
  }
}

/** Two of them at the same moment, the first in line before the second. */
async function together<First, Second>(
  first: () => Promise<First>,
  second: () => Promise<Second>,
): Promise<readonly [First, Second]> {
  const { both } = await whileHeld(async () => {
    const one = first()

    await standingInLine(admin, 1)

    const other = second()

    await standingInLine(admin, 2)

    return { both: Promise.all([one, other]) }
  })

  return both
}

/** Whether a row is held against a change while something waits for the operator. */
async function heldMeanwhile(
  begin: () => Promise<unknown>,
  row: string,
  id: string,
  strength = 'no key update',
): Promise<boolean> {
  const { held, done } = await whileHeld(async () => {
    const done = begin()

    await standingInLine(admin, 1)

    const { rowCount } = await admin.query(`${row} for ${strength} skip locked`, [id])

    return { held: rowCount === 0, done }
  })

  await done

  return held
}

/** A property with a building, a room and two assets in it. */
async function place() {
  count += 1

  const property = await made('/properties', {
    areaId: home,
    name: `Schule ${String(count)}`,
    street: 'Probeweg 1',
    postalCode: '68535',
    city: 'Edingen-Neckarhausen',
    federalState: 'DE-BW',
  })
  const building = await made(`/properties/${property}/buildings`, {
    name: 'Haus A',
    kinds: ['school'],
  })
  const annex = await made(`/properties/${property}/buildings`, {
    name: 'Haus B',
    kinds: ['school'],
  })
  const floor = await made(`/buildings/${building}/floors`, { name: 'Erdgeschoss', level: 0 })
  const room = await made(`/floors/${floor}/rooms`, { number: '0.01', name: 'Technik' })
  const asset = await made(`/buildings/${building}/assets`, {
    kind: 'probe.elevator',
    name: 'Aufzug',
  })
  const other = await made(`/buildings/${annex}/assets`, {
    kind: 'probe.elevator',
    name: 'Aufzug B',
  })

  return { property, building, annex, room, asset, other }
}

/** A duty of the operator's own at an asset, every month. */
async function dutyAt(asset: string): Promise<string> {
  return (
    await one<{ id: string }>(
      `insert into duties (tenant_id, property_id, area_id, asset_id, label, basis, source_note,
                           counting, interval_months, confirmed_by)
       select tenant_id, property_id, area_id, id, 'Türen im Fluchtweg prüfen', 'own_decision',
              'Hausordnung', 'from_performance', 1, 'u-duties'
         from assets where id = $1
       returning id`,
      [asset],
    )
  ).id
}

/** An open activity for a duty at an asset, performed by the technician. */
async function activityAt(asset: string, responsible = 'u-site'): Promise<string> {
  return (
    await one<{ id: string }>(
      `with activity as (
         insert into activities (tenant_id, property_id, area_id, asset_id, kind, title, due_on,
                                 performer, performer_user_id, responsible_user_id)
         select tenant_id, property_id, area_id, asset_id, 'inspection', 'Türen prüfen', $2,
                'own_staff', 'u-tech', $3
           from duties where id = $1
         returning id, tenant_id, property_id, area_id
       ), line as (
         insert into activity_duties (tenant_id, property_id, area_id, activity_id, duty_id)
         select tenant_id, property_id, area_id, id, $1 from activity
       )
       select id from activity`,
      [await dutyAt(asset), addDays(today, 10), responsible],
    )
  ).id
}

const defectAt = (asset: string) =>
  made('/defects', { assetId: asset, description: 'Tür klemmt.', foundOn: today }, 'u-site')

/** A work order that sets a defect right, led by the technician. */
const orderFor = (defect: string) =>
  made(
    '/work-orders',
    {
      title: 'Tür gängig machen',
      kind: 'defect_remedy',
      urgency: 'urgent',
      dueOn: addDays(today, 10),
      responsibleUserId: 'u-tech',
      participantUserIds: [],
      origin: 'defect',
      defectId: defect,
    },
    'u-site',
  )

let recorded = Date.now()

/** An operation as a device queues it, each recorded after the one before. */
function operation(
  entity: string,
  kind: 'create' | 'update',
  recordId: string,
  values: Readonly<Record<string, unknown>>,
  seen: Readonly<Record<string, unknown>> = {},
) {
  recorded += 1000

  return {
    id: newId<'operation'>(),
    entity,
    recordId,
    kind,
    baseVersion: null,
    patches: Object.entries(values).map(([field, to]) => ({
      field,
      from: seen[field] ?? null,
      to,
    })),
    recordedAt: new Date(recorded).toISOString(),
  }
}

/** A transmission of the device of the technician. */
const sends = (...operations: readonly ReturnType<typeof operation>[]): Asked =>
  asks('u-tech', 'post', '/sync', { deviceId: 'phone', operations })

/** What became of each operation of a transmission, and nothing for any other change. */
const outcomesOf = (answer: Answered): string[] =>
  ((answer.body as { receipts?: { outcome: string }[] }).receipts ?? []).map(
    ({ outcome }) => outcome,
  )

const begins = (activity: string) =>
  operation(
    'activities',
    'update',
    activity,
    { status: 'started', performedOn: today },
    { status: 'open' },
  )

/** What a device sends of an activity begun and signed without a network. */
async function beginsAndSigns(activity: string) {
  await admin.query("update activities set status = 'started', performed_on = $2 where id = $1", [
    activity,
    today,
  ])

  const fingerprint = await database.forTenant(
    { tenantId: tenant, userId: 'u-tech' },
    async (tx) => {
      const [row] = await tx
        .select()
        .from(activities)
        .where(eq(activities.id, activity as ActivityId))

      return pageFingerprint(await pageOf(tx, row as NonNullable<typeof row>))
    },
  )

  await admin.query("update activities set status = 'open', performed_on = null where id = $1", [
    activity,
  ])

  return [
    begins(activity),
    operation('activity_signatures', 'create', newId<'activity-signature'>(), {
      activityId: activity,
      role: 'signer',
      signedAt: new Date().toISOString(),
      path: 'M10,10L200,300',
      pageFingerprint: fingerprint,
    }),
  ] as const
}

/** A defect somebody reports on site, in an activity at the other asset of the property. */
async function reportsDefect(at: Awaited<ReturnType<typeof place>>, where: object) {
  const activity = await activityAt(at.other)

  return sends(
    begins(activity),
    operation('defects', 'create', newId<'defect'>(), {
      description: 'Plombe fehlt',
      foundOn: today,
      foundInActivityId: activity,
      propertyId: at.property,
      ...where,
    }),
  )
}

/** The plan of a round every day at a building, with the rounds it made. */
async function roundsAt(at: Awaited<ReturnType<typeof place>>) {
  const plan = await made(
    '/round-plans',
    {
      templateId: template,
      propertyId: at.property,
      buildingId: at.building,
      rhythm: 'daily',
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      leadDays: 0,
      startsOn: today,
      performerUserId: 'u-tech',
    },
    'u-site',
  )
  const { rows } = await admin.query<{ id: string }>(
    'select id from activities where round_plan_id = $1 and deleted_at is null order by due_on, id',
    [plan],
  )

  return { plan, rounds: rows.map((row) => row.id) }
}

const reportOn = (duty: string, performedOn = today) =>
  asks('u-site', 'post', `/duties/${duty}/report`, {
    performedOn,
    result: 'without_defects',
    resultReason: null,
    examiner: 'Karl Prüfer',
    examinerOrganisation: 'Probe-Prüfstelle',
    contractorId: null,
    file: { sha256: fileSha, fileName: 'bericht.pdf', sizeBytes: 2048, previewSha256: null },
    defects: [],
  })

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
      `Person ${userId}`,
      `${userId}@beispiel.example`,
    ])
    await admin.query(
      'insert into memberships (tenant_id, user_id, roles, last_day) values ($1, $2, $3, $4)',
      [tenant, userId, [role], userId === 'u-gone' ? addDays(today, -1) : null],
    )
  }

  database = Database.connect(applicationDatabaseUrl())

  const built = await Test.createTestingModule({
    imports: [
      ApiModule.create(database, testIdentities, {
        catalogue,
        files: new FileStore(mkdtempSync(join(tmpdir(), 'tenant-first-'))),
        renderer: () => Promise.resolve(new TextEncoder().encode('%PDF-1.7')),
        sealing: SecretKey.from('a test secret for the codes, long enough to seal'),
      }),
    ],
  }).compile()

  app = built.createNestApplication()
  await app.init()

  home = (await one<{ id: string }>('select id from areas where tenant_id = $1', [tenant])).id
  south = await made('/areas', { name: 'Süd' }, 'u-lead')
  await admin.query(
    `insert into member_all_areas (tenant_id, user_id)
     select tenant_id, user_id from memberships on conflict do nothing`,
  )

  await admin.query(
    `insert into files (tenant_id, sha256, size_bytes, media_type)
     values ($1, $2, 2048, 'application/pdf')`,
    [tenant, fileSha],
  )
  await admin.query('insert into file_uploads (tenant_id, sha256, user_id) values ($1, $2, $3)', [
    tenant,
    fileSha,
    'u-site',
  ])
  template = (
    await one<{ id: string }>(
      "insert into round_templates (tenant_id, title) values ($1, 'Täglicher Rundgang') returning id",
      [tenant],
    )
  ).id
  await admin.query(
    `insert into round_template_versions (tenant_id, template_id, form_version, definition,
                                          asks_countersignature)
     values ($1, $2, 1, $3, false)`,
    [
      tenant,
      template,
      JSON.stringify({
        title: 'Täglicher Rundgang',
        sections: [
          {
            key: 'k1',
            title: 'Eingang',
            fields: [{ kind: 'check_point', key: 'p1', label: 'Tür schließt', required: true }],
          },
        ],
      }),
    ],
  )
})

afterAll(async () => {
  await app.close()
  await database.close()
  await admin.end()
})

/** What meets, made anew for each order, and what each is answered with. */
interface Pair {
  readonly name: string
  readonly prepare: () => Promise<readonly [Asked, Asked]>
  readonly answers: readonly [number, number]
  /** The answers where the other one was first, unless they are the same. */
  readonly turned?: readonly [number, number]
  /**
   * What becomes of each operation of the device where the office was first.
   * Where the device was, all of them are applied. An answer to a
   * transmission is 201 either way.
   */
  readonly afterTheOffice?: readonly ('applied' | 'conflict')[]
}

/** What somebody changes of a defect in the office. */
const changesDefect = (defect: string) =>
  asks('u-site', 'patch', `/defects/${defect}`, { dueOn: addDays(today, 5) })

const pairs: readonly Pair[] = [
  {
    name: 'a defect changed and its work order signed on a device',
    answers: [200, 201],
    afterTheOffice: ['applied', 'applied'],
    prepare: async () => {
      const defect = await defectAt((await place()).asset)

      return [changesDefect(defect), sends(...(await beginsAndSigns(await orderFor(defect))))]
    },
  },
  {
    name: 'a defect changed and its work order turned back',
    answers: [200, 201],
    prepare: async () => {
      const defect = await defectAt((await place()).asset)
      const order = await orderFor(defect)

      expect((await sends(...(await beginsAndSigns(order)))()).status).toBe(201)

      return [
        changesDefect(defect),
        asks('u-lead', 'post', `/work-orders/${order}/decision`, {
          decision: 'rejected',
          reason: 'Die Tür klemmt noch.',
        }),
      ]
    },
  },
  {
    name: 'a defect changed and its work order closed',
    answers: [200, 201],
    prepare: async () => {
      const defect = await defectAt((await place()).asset)

      return [
        changesDefect(defect),
        asks('u-site', 'post', `/work-orders/${await orderFor(defect)}/close`, {
          closingReason: 'Doppelt erfasst.',
        }),
      ]
    },
  },
  {
    name: 'the plan of a round put to rest and two of its rounds begun',
    answers: [200, 201],
    afterTheOffice: ['conflict', 'conflict'],
    prepare: async () => {
      const { plan, rounds } = await roundsAt(await place())

      return [
        asks('u-site', 'patch', `/round-plans/${plan}`, { resting: true }),
        sends(...rounds.slice(1, 3).map(begins)),
      ]
    },
  },
  {
    name: 'a building closed and two of its rounds begun',
    answers: [201, 201],
    afterTheOffice: ['conflict', 'conflict'],
    prepare: async () => {
      const at = await place()
      const { rounds } = await roundsAt(at)

      return [
        asks('u-site', 'post', `/buildings/${at.building}/closures`, {
          startsOn: addDays(today, 1),
          endsOn: addDays(today, 5),
          reason: 'Sanierung',
        }),
        sends(...rounds.slice(1, 3).map(begins)),
      ]
    },
  },
  {
    name: 'the report of a contractor and its activity begun',
    answers: [201, 201],
    // Somebody has begun it: the report is not taken for it any more.
    turned: [409, 201],
    afterTheOffice: ['conflict'],
    prepare: async () => {
      const at = await place()
      const activity = await activityAt(at.asset)
      const { duty } = await one<{ duty: string }>(
        'select duty_id as duty from activity_duties where activity_id = $1',
        [activity],
      )

      return [reportOn(duty), sends(begins(activity))]
    },
  },
  {
    name: 'an asset removed and a defect reported at it',
    answers: [200, 201],
    afterTheOffice: ['applied', 'conflict'],
    prepare: async () => {
      const at = await place()

      return [
        asks('u-duties', 'delete', `/assets/${at.asset}`),
        await reportsDefect(at, { assetId: at.asset }),
      ]
    },
  },
  {
    name: 'an asset changed and a defect reported at it',
    answers: [200, 201],
    afterTheOffice: ['applied', 'applied'],
    prepare: async () => {
      const at = await place()

      return [
        asks('u-duties', 'patch', `/assets/${at.asset}`, { name: 'Aufzug links' }),
        await reportsDefect(at, { assetId: at.asset }),
      ]
    },
  },
  {
    name: 'an asset exchanged and a defect reported at it',
    answers: [201, 201],
    afterTheOffice: ['applied', 'applied'],
    prepare: async () => {
      const at = await place()

      return [
        asks('u-duties', 'post', `/assets/${at.asset}/exchange`, {
          on: today,
          asset: { kind: 'probe.elevator', name: 'Aufzug neu' },
        }),
        await reportsDefect(at, { assetId: at.asset }),
      ]
    },
  },
  {
    name: 'a room removed and a defect reported in it',
    answers: [200, 201],
    afterTheOffice: ['applied', 'conflict'],
    prepare: async () => {
      const at = await place()

      return [
        asks('u-duties', 'delete', `/rooms/${at.room}`),
        await reportsDefect(at, { roomId: at.room }),
      ]
    },
  },
  {
    name: 'a building removed and a defect reported at it',
    answers: [200, 201],
    afterTheOffice: ['applied', 'conflict'],
    prepare: async () => {
      const at = await place()

      return [
        asks('u-duties', 'delete', `/buildings/${at.building}`),
        await reportsDefect(at, { buildingId: at.building }),
      ]
    },
  },
  {
    name: 'a property removed and a defect reported at it',
    answers: [200, 201],
    afterTheOffice: ['conflict', 'conflict'],
    prepare: async () => {
      const at = await place()

      return [asks('u-duties', 'delete', `/properties/${at.property}`), await reportsDefect(at, {})]
    },
  },
]

describe('two changes of an operator at the same moment (#736)', () => {
  it.each(
    pairs.flatMap((pair) => [
      [pair.name, 'one before the other', pair, false] as const,
      [pair.name, 'the other way round', pair, true] as const,
    ]),
  )('go one after the other: %s, %s', async (_name, _order, pair, turned) => {
    const [one, other] = await pair.prepare()
    const [first, second] = turned ? await together(other, one) : await together(one, other)
    const statuses = turned ? [second.status, first.status] : [first.status, second.status]

    expect(statuses).toEqual((turned ? pair.turned : undefined) ?? pair.answers)
    expect(outcomesOf(turned ? first : second)).toEqual(
      (pair.afterTheOffice ?? []).map((outcome) => (turned ? 'applied' : outcome)),
    )
  })

  it('leave a request that only reads alone', async () => {
    const { asset } = await place()
    const reading = await whileHeld(() =>
      Promise.race([
        http().get(`/assets/${asset}`).set(testIdentityHeader, by('u-site')),
        new Promise<string>((resolve) => setTimeout(() => resolve('it waits'), 5000)),
      ]),
    )

    expect(reading).toMatchObject({ status: 200 })
  })
})

// A route that reads writes two things down: the print it keeps, and which
// device got the code of a way in. Each names its place by a key, and a
// property that goes to another area takes every such key along.
describe('a route that reads and writes something down (#736)', () => {
  const read = (userId: 'u-site' | 'u-tech', path: string) => () =>
    http()
      .get(path)
      .set(testIdentityHeader, onDevice(by(userId), 'phone'))
      .then((answer) => answer)

  const movesTo = (property: string) =>
    asks('u-lead', 'patch', `/properties/${property}`, { areaId: south })

  it('keeps a print of a property that goes to another area at that moment', async () => {
    const { property, asset } = await place()
    const report = await reportOn(await dutyAt(asset))()
    const { id } = report.body as { id: string }

    const [moved, printed] = await together(
      movesTo(property),
      read('u-site', `/evidence/${id}/pdf`),
    )

    expect([moved.status, printed.status]).toEqual([200, 200])
    expect((printed.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-')
    expect(await one('select count(*)::int as n from prints where evidence_id = $1', [id])).toEqual(
      { n: 1 },
    )
  })

  it('hands out no print of a property that goes out of sight at that moment', async () => {
    const sees = async (areaIds: readonly string[]) => {
      const all = areaIds.length === 0

      expect(
        (await asks('u-lead', 'put', '/areas/members/u-site', { all, areaIds })()).status,
      ).toBe(200)
    }
    const { property, asset } = await place()
    const { id } = (await reportOn(await dutyAt(asset))()).body as { id: string }

    await sees([home])

    try {
      const [moved, printed] = await together(
        movesTo(property),
        read('u-site', `/evidence/${id}/pdf`),
      )

      expect(moved.status).toBe(200)
      expect(printed.status).toBe(404)
      expect(printed.body).toMatchObject({
        message: 'Diesen Nachweis gibt es nicht oder nicht in Ihren Bereichen.',
      })
    } finally {
      await sees([])
    }

    expect(await one('select count(*)::int as n from prints where evidence_id = $1', [id])).toEqual(
      { n: 0 },
    )
  })

  it('hands a device the code of a property that goes to another area at that moment', async () => {
    const { property, asset } = await place()
    const access = await made(
      `/properties/${property}/accesses`,
      { designation: 'Tresor', value: '4712' },
      'u-site',
    )

    await activityAt(asset)

    const { change_sequence: since } = await one<{ change_sequence: string }>(
      'select change_sequence - 1 as change_sequence from place_accesses where id = $1',
      [access],
    )
    const [moved, pulled] = await together(
      movesTo(property),
      read('u-tech', `/sync?since=${since}`),
    )

    expect([moved.status, pulled.status]).toEqual([200, 200])
    expect(
      await one('select user_id, device_id from place_access_deliveries where access_id = $1', [
        access,
      ]),
    ).toEqual({ user_id: 'u-tech', device_id: 'phone' })
    // It has the code, and not only the line that says so.
    expect(JSON.stringify(pulled.body)).toContain('"4712"')
  })
})

// Whoever waits for the operator has a connection already, and the pool has
// ten: a change that holds the operator and asks for one more would wait for
// those behind it, and they for the operator.
describe('a change that asks the instance as well (#736)', () => {
  const terms = () => ({
    delegateUserId: 'u-duties',
    areaIds: [home],
    scope: 'all',
    tasks: 'Organisation der Prüfungen im Bereich.',
    powers: 'Weisungsbefugnis gegenüber der Haustechnik im Bereich.',
    startsOn: today,
    endsOn: addDays(today, 365),
  })

  it.each<readonly [string, () => Promise<Asked>]>([
    ['hands duties on', () => Promise.resolve(asks('u-lead', 'post', '/delegations', terms()))],
    [
      'hands them on to somebody else',
      async () => {
        const draft = await made('/delegations', terms(), 'u-lead')

        return asks('u-lead', 'patch', `/delegations/${draft}`, { delegateUserId: 'u-site' })
      },
    ],
    [
      'changes what is handed on, and to nobody else',
      async () => {
        const draft = await made('/delegations', terms(), 'u-lead')

        return asks('u-lead', 'patch', `/delegations/${draft}`, { tasks: 'Prüfungen planen.' })
      },
    ],
    [
      'makes the measures',
      () => Promise.resolve(asks('u-lead', 'post', '/settings/privacy-documents/measures')),
    ],
    [
      'makes the deletion concept',
      () => Promise.resolve(asks('u-lead', 'post', '/settings/privacy-documents/deletion')),
    ],
  ])('%s with nine others behind it', async (_what, prepare) => {
    const first = await prepare()
    const other = changesDefect(await defectAt((await place()).asset))
    const { all } = await whileHeld(async () => {
      const asked = [first()]

      await standingInLine(admin, 1)
      asked.push(...Array.from({ length: 9 }, other))
      await standingInLine(admin, 10)

      return { all: Promise.all(asked) }
    })
    const [answer, ...others] = (await all).map(({ status }) => status)

    expect([200, 201]).toContain(answer)
    expect(others).toEqual(Array.from({ length: 9 }, () => 200))
  })

  it('writes the name of the account into the draft, whoever the change names', async () => {
    const draft = await made('/delegations', terms(), 'u-lead')
    const named = async () =>
      (
        await one<{ name: string }>(
          'select delegate_name as name from duty_delegations where id = $1',
          [draft],
        )
      ).name
    const changes = (what: object) => asks('u-lead', 'patch', `/delegations/${draft}`, what)()

    expect(await named()).toBe('Person u-duties')
    await admin.query("update auth_users set name = 'Jörg Neu' where id = 'u-duties'")
    expect((await changes({ tasks: 'Prüfungen planen.' })).status).toBe(200)
    expect(await named()).toBe('Jörg Neu')
    expect((await changes({ delegateUserId: 'u-site' })).status).toBe(200)
    expect(await named()).toBe('Person u-site')
  })
})

describe('what a request leaves running after its answer (#736)', () => {
  it('holds nobody that only reads', async () => {
    const first = tenantFirst(database)
    const reads = () => first.forTenant({ tenantId: tenant }, (tx) => tx.select().from(activities))
    let answered = (): void => undefined
    const after = new Promise<void>((resolve) => {
      answered = resolve
    })
    let later: Promise<unknown> = Promise.resolve()
    const context = {
      getType: () => 'http',
      getClass: () => Object,
      getHandler: () => Object,
      switchToHttp: () => ({ getRequest: () => ({ method: 'POST' }) }),
    } as unknown as ExecutionContext

    await lastValueFrom(
      new TenantFirstInterceptor([]).intercept(context, {
        handle: () => {
          later = after.then(reads)

          return of('answer')
        },
      }),
    )
    // Begun while the operator is held, so that it would have to wait.
    await whileHeld(() => {
      answered()

      return later
    })
  })
})

describe('a pass of the deadlines beside a change (#736)', () => {
  /** A pass over the operator: by day it makes what is due, at night it only follows the sources. */
  const pass =
    (at: string, over = database) =>
    () => {
      const now = new Date(`${today}T${at}:00Z`)

      return runDeadlinesOf({ database: over, catalogue, now: () => now }, tenant, now)
    }

  it.each([
    ['the pass', false],
    ['somebody', true],
  ])('makes the activity of a duty once where %s comes first', async (_first, turned) => {
    const duty = await dutyAt((await place()).asset)

    // Due since ten days.
    expect((await reportOn(duty, addDays(today, -40))()).status).toBe(201)
    await pass('01:00')()

    const byHand = asks('u-duties', 'post', '/activities', { dutyId: duty })
    const { status } = turned
      ? (await together(byHand, pass('09:00')))[0]
      : (await together(pass('09:00'), byHand))[1]

    // Between following the sources and making what is due, the pass lets go.
    expect(status).toBe(201)
    expect(
      await one(
        `select count(*)::int as made from activity_duties d join activities a on a.id = d.activity_id
          where d.duty_id = $1 and a.status = 'open'`,
        [duty],
      ),
    ).toEqual({ made: 1 })
  })

  it.each([
    ['the pass', false],
    ['the device', true],
  ])(
    'hands back the activities of an ended access while a device begins them, where %s comes first',
    async (_first, turned) => {
      const at = await place()
      const [first, last] = [
        await activityAt(at.asset, 'u-gone'),
        await activityAt(at.other, 'u-gone'),
      ]
      const device = sends(begins(last), begins(first))
      const answer = turned
        ? (await together(device, pass('09:00')))[0]
        : (await together(pass('09:00'), device))[1]

      expect(answer.status).toBe(201)
      expect(outcomesOf(answer)).toEqual(['applied', 'applied'])
      expect(
        (
          await admin.query(
            'select status::text, responsible_user_id from activities where id = any($1)',
            [[first, last]],
          )
        ).rows,
      ).toEqual([
        { status: 'started', responsible_user_id: null },
        { status: 'started', responsible_user_id: null },
      ])
    },
  )

  it('holds the operator before the deadline it claims', async () => {
    const duty = await dutyAt((await place()).asset)

    expect((await reportOn(duty, addDays(today, -40))()).status).toBe(201)
    await pass('01:00')()

    const holder = await admin.connect()
    let transactions = 0

    try {
      // Held from the moment the pass has followed the sources.
      const over = Object.create(database, {
        forTenant: {
          value: async (actor: Actor, work: (tx: TenantTransaction) => Promise<unknown>) => {
            transactions += 1

            if (transactions === 2) {
              await hold(holder)
            }

            return database.forTenant(actor, work)
          },
        },
      }) as Database
      const passing = pass('09:00', over)()

      await standingInLine(admin, 1)

      const { all } = await one<{ all: number }>('select count(*)::int as all from deadlines')
      const free = await admin.query('select id from deadlines for no key update skip locked')

      await holder.query('commit')
      await passing
      expect(free.rowCount).toBe(all)
    } finally {
      await holder.query('rollback')
      holder.release()
    }

    expect(
      await one('select reminded_for is not null as claimed from deadlines where duty_id = $1', [
        duty,
      ]),
    ).toEqual({ claimed: true })
  })

  it('waits for nobody while the retention of nothing has ended', async () => {
    expect(await whileHeld(() => removeAfterRetention(database, tenant))).toEqual({
      task: 0,
      reading_person: 0,
      booking_person: 0,
      access_reveal: 0,
    })
  })

  it('holds the operator before what it removes', async () => {
    const { id } = await one<{ id: string }>(
      `insert into unavailabilities (tenant_id, user_id, starts_on, ends_on)
       values ($1, 'u-tech', $2, $2) returning id`,
      [tenant, addDays(today, -100)],
    )

    expect(
      await heldMeanwhile(
        () => removePastUnavailabilities(database, tenant, today),
        'select id from unavailabilities where id = $1',
        id,
      ),
    ).toBe(false)
    expect(await one('select id from unavailabilities where id = $1', [id])).toBeUndefined()
  })
})

// The foundation holds an access, a role and a device that takes push before
// it writes about them, in its routes and in its background runs, which wait
// for the operator afterwards. A change that held the operator first would
// wait for one of them while that waits for the operator.
describe('what the foundation holds before the operator (#736)', () => {
  const access = 'select user_id from memberships where user_id = $1'

  it('is the access somebody gives areas to, and none of the areas', async () => {
    const gives = (areaIds: readonly string[]) =>
      asks('u-lead', 'put', '/areas/members/u-tech', { all: areaIds.length === 0, areaIds })

    // What a device sends names its person, and does not wait for this.
    expect(await heldMeanwhile(gives([south]), access, 'u-tech', 'key share')).toBe(false)
    expect((await gives([])()).status).toBe(200)
    expect(await heldMeanwhile(gives([south]), access, 'u-tech')).toBe(true)
    // One more: the row that names it is the first this writes.
    expect(
      await heldMeanwhile(
        gives([south, home]),
        'select id from areas where id = $1',
        home,
        'update',
      ),
    ).toBe(false)
    expect((await gives([])()).status).toBe(200)
  })

  it('is the access whose roles somebody changes', async () => {
    const changes = asks('u-lead', 'patch', '/staff/u-site', { roles: ['site_management'] })

    expect(await heldMeanwhile(changes, access, 'u-site')).toBe(true)
    expect((await changes()).status).toBe(200)
  })

  it('is the role somebody changes', async () => {
    const answer = await asks('u-lead', 'post', '/roles', {
      label: 'Hausmeisterei',
      rights: ['asset.read'],
      secondFactor: false,
    })()

    expect(answer.status).toBe(201)

    const { key } = answer.body as { key: string }

    expect(
      await heldMeanwhile(
        asks('u-lead', 'patch', `/roles/${key}`, { label: 'Hausdienst' }),
        'select key from tenant_roles where key = $1',
        key,
      ),
    ).toBe(true)
    expect(await one('select label from tenant_roles where key = $1', [key])).toEqual({
      label: 'Hausdienst',
    })
  })

  /** A device of a person that takes push, as the row a browser left. */
  const takingPush = async (userId: string) =>
    (
      await one<{ id: string }>(
        `insert into push_subscriptions (tenant_id, user_id, entry, label, endpoint, p256dh, auth)
         values ($1, $2, 'site', 'Chrome auf Android', $3, 'BPublic', 'Secret')
         returning id`,
        [tenant, userId, `https://push.example.com/${userId}`],
      )
    ).id
  const device = 'select id from push_subscriptions where id = $1'

  it('is the device that takes push, which its person takes off', async () => {
    const id = await takingPush('u-tech')

    expect(
      await heldMeanwhile(asks('u-tech', 'delete', `/push/subscriptions/${id}`), device, id),
    ).toBe(true)
    expect(await one(device, [id])).toBeUndefined()
  })

  it('is the device that takes push, which goes with the access of its person', async () => {
    const id = await takingPush('u-gone')
    const forgets = () =>
      database.forTenant({ tenantId: tenant, reason: 'membership.data_removal' }, (tx) =>
        forgetPushDevicesOf(tx, 'u-gone'),
      )
    const { held, named, done } = await whileHeld(async () => {
      const done = forgets()

      await standingInLine(admin, 1)

      const free = async (strength: string) =>
        (await admin.query(`${device} for ${strength} skip locked`, [id])).rowCount === 1

      return { held: !(await free('no key update')), named: await free('key share'), done }
    })

    await done
    // Held against a change, and a message to it can still name it.
    expect({ held, named }).toEqual({ held: true, named: true })
    expect(await one(device, [id])).toBeUndefined()
  })
})

import { createHash } from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  addDays,
  catalogueOf,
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
import { runDeadlinesOf } from '../deadlines/engine.js'
import { removeEndedAccounts } from '../memberships/end.js'
import { dayInGermany } from '../today.js'
import { ApiModule } from './api.module.js'
import { as, testIdentities } from './test-identity.js'

/**
 * The own calendar of a person (#659, section 6 of the concept): an address
 * shown once, of which the instance keeps the hash, a calendar of the own
 * rounds, work orders and tasks read in the name of the person, and an empty
 * one once the address or the access has ended.
 */

const small = newId<'tenant'>() as TenantId
const today = dayInGermany()

/** The next day the clocks go forward in Germany, the last Sunday of March, from today on. */
const springForward = ((): string => {
  for (const year of [Number(today.slice(0, 4)), Number(today.slice(0, 4)) + 1]) {
    const last = new Date(Date.UTC(year, 2, 31))

    last.setUTCDate(31 - last.getUTCDay())

    const day = last.toISOString().slice(0, 10)

    if (day >= today) {
      return day
    }
  }

  return today
})()

/** A day as a calendar file writes it. */
function stamp(day: string): string {
  return day.replaceAll('-', '')
}

const people: Readonly<Record<string, RoleKey>> = {
  'u-lead': 'management',
  'u-north': 'technician',
  'u-south': 'technician',
  'u-gone': 'technician',
}

let admin: Pool
let database: Database
let app: INestApplication
let area: { north: string; south: string }
let place: {
  north: { property: string; building: string }
  south: { property: string; building: string }
}

function http() {
  return request(app.getHttpServer())
}

function by(userId: keyof typeof people & string): string {
  return as(small, userId, people[userId] as RoleKey)
}

/** A new address for a person, and the token in it. */
async function made(
  userId: keyof typeof people & string,
  renew = false,
): Promise<{ address: string; token: string }> {
  const answer = await http()
    .post('/calendar/feed')
    .set(testIdentityHeader, by(userId))
    .send({ renew })
    .expect(201)
  const address = (answer.body as { address: string }).address

  return { address, token: /\/calendar\/(.+)\.ics$/.exec(address)?.[1] ?? '' }
}

/** The calendar behind a token as a calendar fetches it: without a session. */
function fetched(token: string) {
  return http().get(`/calendar/${token}.ics`)
}

/** The lines of a calendar, unfolded. */
function linesOf(text: string): string[] {
  return text.replaceAll('\r\n ', '').split('\r\n')
}

/** An activity of an area, given to a person. */
async function activity(
  where: 'north' | 'south',
  kind: 'round' | 'work_order',
  fields: {
    readonly title: string
    readonly dueOn: string
    readonly performer: string
    readonly status?: string
    readonly from?: string
    readonly until?: string
    readonly number?: string
  },
): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into activities (tenant_id, property_id, area_id, building_id, kind, title, status, due_on,
                             performer, performer_user_id, planned_from, planned_until)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 'own_staff', $9, $10, $11) returning id`,
    [
      small,
      place[where].property,
      area[where],
      place[where].building,
      kind,
      fields.title,
      fields.status ?? 'open',
      fields.dueOn,
      fields.performer,
      fields.from ?? null,
      fields.until ?? null,
    ],
  )
  const id = rows[0]?.id ?? ''

  if (kind === 'work_order') {
    await admin.query(
      `insert into work_orders (tenant_id, property_id, area_id, activity_id, number, kind)
       values ($1, $2, $3, $4, $5, 'fault')`,
      [small, place[where].property, area[where], id, fields.number ?? null],
    )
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
      userId === 'u-south' ? 'Erika Süd' : userId,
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
  await admin.query(
    `insert into member_areas (tenant_id, user_id, area_id)
     values ($1, 'u-north', $2), ($1, 'u-gone', $2), ($1, 'u-south', $3)`,
    [small, area.north, area.south],
  )

  const placeIn = async (areaId: string, name: string) => {
    const { rows: properties } = await admin.query<{ id: string }>(
      `insert into properties (tenant_id, area_id, name, street, postal_code, city, federal_state)
       values ($1, $2, $3, 'Hauptstraße 1', '68535', 'Edingen-Neckarhausen', 'DE-BW') returning id`,
      [small, areaId, name],
    )
    const { rows: buildings } = await admin.query<{ id: string }>(
      `insert into buildings (tenant_id, property_id, area_id, name, kinds)
       values ($1, $2, $3, 'Haus A', '{school}') returning id`,
      [small, properties[0]?.id, areaId],
    )

    return { property: properties[0]?.id ?? '', building: buildings[0]?.id ?? '' }
  }

  place = {
    north: await placeIn(area.north, 'Schulzentrum'),
    south: await placeIn(area.south, 'Bürgerhaus'),
  }
  database = Database.connect(applicationDatabaseUrl())

  const module = await Test.createTestingModule({
    imports: [
      ApiModule.create(database, testIdentities, {
        catalogue: catalogueOf(probeCatalogueBundle),
        trustedOrigins: ['https://haustechnik.example'],
        calendars: true,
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

describe('the address of the own calendar (#659)', () => {
  it('shows an address once, keeps only its hash, and a new one ends the one before', async () => {
    const first = await made('u-lead')

    expect(first.address).toMatch(/^https:\/\/haustechnik\.example\/calendar\/.+\.ics$/)

    const { rows } = await admin.query<{ token_hash: string; ended_at: Date | null }>(
      `select token_hash, ended_at from calendar_feeds where user_id = 'u-lead'`,
    )

    expect(rows).toEqual([
      { token_hash: createHash('sha256').update(first.token).digest('hex'), ended_at: null },
    ])
    expect(JSON.stringify(rows)).not.toContain(first.token)

    const own = await http().get('/calendar/feed').set(testIdentityHeader, by('u-lead')).expect(200)

    expect((own.body as { since: string | null }).since).not.toBeNull()
    // Whoever asks sees their own address and no other one.
    expect(
      (
        (await http().get('/calendar/feed').set(testIdentityHeader, by('u-north')).expect(200))
          .body as { since: string | null }
      ).since,
    ).toBeNull()

    // One there is ends only where the request says so, as the screen does after asking.
    await http().post('/calendar/feed').set(testIdentityHeader, by('u-lead')).send({}).expect(409)

    const second = await made('u-lead', true)

    expect(second.token).not.toBe(first.token)
    expect(
      (
        await admin.query(
          `select count(*)::int as open from calendar_feeds where user_id = 'u-lead' and ended_at is null`,
        )
      ).rows[0],
    ).toEqual({ open: 1 })
    // The one before answers, and with nothing.
    expect(linesOf((await fetched(first.token).expect(200)).text)).not.toContain('BEGIN:VEVENT')

    await http().delete('/calendar/feed').set(testIdentityHeader, by('u-lead')).expect(204)
    expect(linesOf((await fetched(second.token).expect(200)).text)).not.toContain('BEGIN:VEVENT')
    // An address nobody made is not there.
    await fetched('a'.repeat(43)).expect(404)
  })

  it('makes one address of two requests at the same time and ends none', async () => {
    try {
      await twoAtOnce()
    } finally {
      await admin.query(`delete from calendar_feeds where user_id = 'u-north'`)
    }
  })

  /** Two first requests of one person at once, three times over. */
  async function twoAtOnce() {
    for (const round of [1, 2, 3]) {
      await admin.query(`delete from calendar_feeds where user_id = 'u-north'`)

      const answers = await Promise.all(
        [1, 2].map(() =>
          http().post('/calendar/feed').set(testIdentityHeader, by('u-north')).send({}),
        ),
      )

      expect({ round, statuses: answers.map((answer) => answer.status).sort() }).toEqual({
        round,
        statuses: [201, 409],
      })
      expect(
        (
          await admin.query<{ ended: boolean }>(
            `select ended_at is not null as ended from calendar_feeds where user_id = 'u-north'`,
          )
        ).rows,
      ).toEqual([{ ended: false }])
    }
  }
})

describe('the own calendar (#659)', () => {
  it('delivers the own rounds, work orders and tasks, and nothing of an area the person does not see', async () => {
    const tomorrow = addDays(today, 1)

    await activity('north', 'round', {
      title: 'Wöchentlicher Rundgang',
      dueOn: tomorrow,
      performer: 'u-north',
    })
    await activity('north', 'work_order', {
      title: 'Notleuchte tauschen',
      dueOn: tomorrow,
      performer: 'u-north',
      from: '09:00',
      until: '10:30',
      number: 'AU-2026-0041',
    })
    await activity('north', 'work_order', {
      title: 'Erledigter Auftrag',
      dueOn: tomorrow,
      performer: 'u-north',
      status: 'done',
    })
    await activity('north', 'work_order', {
      title: 'Auftrag einer anderen Person',
      dueOn: tomorrow,
      performer: 'u-gone',
    })
    // Led by the person, and one they take part in, as the office plans them.
    const led = await activity('north', 'work_order', {
      title: 'Geführter Auftrag',
      dueOn: tomorrow,
      performer: 'u-gone',
    })
    const shared = await activity('north', 'work_order', {
      title: 'Auftrag mit Beteiligung',
      dueOn: tomorrow,
      performer: 'u-gone',
    })

    await admin.query(
      `update activities set performer_user_id = null, responsible_user_id = 'u-north' where id = $1`,
      [led],
    )
    await admin.query(
      `insert into work_order_participants (tenant_id, property_id, area_id, activity_id, user_id)
       values ($1, $2, $3, $4, 'u-north')`,
      [small, place.north.property, area.north, shared],
    )
    // Across the change of time in spring: the end is the clock time planned.
    await activity('north', 'work_order', {
      title: 'Auftrag über die Umstellung',
      dueOn: springForward,
      performer: 'u-north',
      from: '01:30',
      until: '03:30',
      number: 'AU-2027-0002',
    })
    // On the day the clocks go forward, from within the hour that is skipped.
    await activity('north', 'work_order', {
      title: 'Auftrag in der Umstellung',
      dueOn: springForward,
      performer: 'u-north',
      from: '02:30',
      until: '03:00',
      number: 'AU-2027-0001',
    })
    // Given to the person in an area they do not see.
    await activity('south', 'work_order', {
      title: 'Heizung Bürgerhaus',
      dueOn: tomorrow,
      performer: 'u-north',
    })
    await admin.query(
      `insert into tasks (tenant_id, property_id, area_id, title, due_on, assignee_user_id)
       values ($1, $2, $3, 'Schlüssel nachbestellen', $4, 'u-north'),
              ($1, $5, $6, 'Aufgabe im Süden', $4, 'u-north'),
              ($1, $2, $3, 'Erledigte Aufgabe', $4, 'u-north')`,
      [small, place.north.property, area.north, tomorrow, place.south.property, area.south],
    )
    await admin.query(`update tasks set status = 'done' where title = 'Erledigte Aufgabe'`)

    const { token } = await made('u-north')
    const answer = await fetched(token).expect(200)
    const lines = linesOf(answer.text)
    const summaries = lines.filter((line) => line.startsWith('SUMMARY:'))

    expect(answer.headers['content-type']).toContain('text/calendar')
    expect(lines).toContain('X-WR-CALNAME:Termine bei Wohnbau Nord eG')
    expect(summaries.sort()).toEqual(
      [
        'SUMMARY:Auftrag AU-2026-0041: Notleuchte tauschen',
        'SUMMARY:Auftrag AU-2027-0001: Auftrag in der Umstellung',
        'SUMMARY:Auftrag AU-2027-0002: Auftrag über die Umstellung',
        'SUMMARY:Auftrag: Auftrag mit Beteiligung',
        'SUMMARY:Auftrag: Geführter Auftrag',
        'SUMMARY:Aufgabe: Schlüssel nachbestellen',
        'SUMMARY:Rundgang: Wöchentlicher Rundgang',
      ].sort(),
    )
    expect(lines).toContain(`DTSTART;TZID=Europe/Berlin:${tomorrow.replaceAll('-', '')}T090000`)
    expect(lines).toContain(`DTSTART;VALUE=DATE:${tomorrow.replaceAll('-', '')}`)
    expect(lines.filter((line) => line.startsWith('LOCATION:'))).toContain(
      'LOCATION:Schulzentrum\\, Haus A',
    )
    // Nothing of the south, no other person, no answers.
    expect(answer.text).not.toContain('Bürgerhaus')
    expect(answer.text).not.toContain('Süd')
    expect(lines.filter((line) => line.startsWith('DESCRIPTION'))).toEqual([])

    // The hour skipped in spring: the appointment keeps its half hour and never ends before it begins.
    const skipped = lines.indexOf('SUMMARY:Auftrag AU-2027-0001: Auftrag in der Umstellung')
    const stamps = lines
      .slice(0, skipped)
      .filter((line) => line.startsWith('DTSTART;TZID') || line.startsWith('DTEND;TZID'))
      .slice(-2)

    expect(stamps).toEqual([
      `DTSTART;TZID=Europe/Berlin:${stamp(springForward)}T033000`,
      `DTEND;TZID=Europe/Berlin:${stamp(springForward)}T040000`,
    ])

    const across = lines.indexOf('SUMMARY:Auftrag AU-2027-0002: Auftrag über die Umstellung')

    expect(
      lines
        .slice(0, across)
        .filter((line) => line.startsWith('DTSTART;TZID') || line.startsWith('DTEND;TZID'))
        .slice(-2),
    ).toEqual([
      `DTSTART;TZID=Europe/Berlin:${stamp(springForward)}T013000`,
      `DTEND;TZID=Europe/Berlin:${stamp(springForward)}T033000`,
    ])

    // A role that sees work but no tasks: the tasks go, the own work stays.
    await admin.query(
      `insert into tenant_roles (tenant_id, key, label, rights, leads, second_factor)
       values ($1, 'nur-arbeit', 'Nur Arbeit', '{activity.read}', false, false)`,
      [small],
    )

    const summariesAs = async (roles: string) => {
      await admin.query(`update memberships set roles = $1 where user_id = 'u-north'`, [roles])

      try {
        return linesOf((await fetched(token).expect(200)).text).filter((line) =>
          line.startsWith('SUMMARY:'),
        )
      } finally {
        await admin.query(`update memberships set roles = '{technician}' where user_id = 'u-north'`)
      }
    }
    const workOnly = await summariesAs('{nur-arbeit}')

    expect(workOnly.filter((line) => line.startsWith('SUMMARY:Aufgabe'))).toEqual([])
    expect(workOnly).toContain('SUMMARY:Rundgang: Wöchentlicher Rundgang')
    // A role that sees neither: nothing at all.
    expect(await summariesAs('{reporter}')).toEqual([])
  })
})

describe('an ended calendar (#659)', () => {
  it('answers an ended address with an empty calendar, and lets it go ninety days after its end', async () => {
    const { token } = await made('u-south')

    await activity('south', 'round', {
      title: 'Rundgang Bürgerhaus',
      dueOn: addDays(today, 2),
      performer: 'u-south',
    })
    expect(linesOf((await fetched(token).expect(200)).text)).toContain('BEGIN:VEVENT')

    // A blocked access gets an empty calendar while its address stands.
    await admin.query(`update memberships set blocked_at = now() where user_id = 'u-south'`)
    expect(linesOf((await fetched(token).expect(200)).text)).not.toContain('BEGIN:VEVENT')
    await admin.query(`update memberships set blocked_at = null where user_id = 'u-south'`)

    await http().delete('/calendar/feed').set(testIdentityHeader, by('u-south')).expect(204)
    expect(linesOf((await fetched(token).expect(200)).text)).not.toContain('BEGIN:VEVENT')

    const { rows } = await admin.query<{ id: string; days: number }>(
      `insert into calendar_feeds (tenant_id, user_id, token_hash, ended_at)
       values ($1, 'u-south', $2, now() - interval '90 days 1 minute'),
              ($1, 'u-south', $3, now() - interval '89 days')
       returning id, extract(day from now() - ended_at)::int as days`,
      [small, 'b'.repeat(64), 'c'.repeat(64)],
    )

    await runDeadlinesOf(
      { database, catalogue: catalogueOf(probeCatalogueBundle), now: () => new Date() },
      small,
      new Date(),
    )

    const { rows: left } = await admin.query<{ id: string }>(
      'select id from calendar_feeds where id = any($1::uuid[])',
      [rows.map((row) => row.id)],
    )

    expect(left.map((row) => row.id)).toEqual([rows.find((row) => row.days === 89)?.id])
  })

  it('takes every address of a person along with the data of the access', async () => {
    await made('u-gone')
    await admin.query(`update memberships set last_day = $1 where user_id = 'u-gone'`, [
      addDays(today, -200),
    ])

    await removeEndedAccounts(database, small, today)

    expect(
      (await admin.query(`select id from calendar_feeds where user_id = 'u-gone'`)).rows,
    ).toEqual([])
    // Another person keeps theirs.
    expect(
      (await admin.query(`select id from calendar_feeds where user_id = 'u-north'`)).rows,
    ).toHaveLength(1)
  })
})

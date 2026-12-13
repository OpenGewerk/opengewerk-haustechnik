import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { probeCatalogueBundle } from '@opengewerk/haustechnik-catalogue/testing'
import {
  addDays,
  catalogueOf,
  missingRight,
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
import { dayInGermany } from '../today.js'
import { ApiModule } from './api.module.js'
import { as, testIdentities } from './test-identity.js'

/**
 * The planning of the work (#658, section 4.14 of the concept): the board of
 * an area for a week, for whoever gives out work there, and the own week for
 * everybody else; giving out goes through the plan of the activity, a round
 * keeps the rules of its plan, and a person can be not available on days,
 * without a reason, until ninety days after the last of them.
 */

const small = newId<'tenant'>() as TenantId
// A Monday far enough ahead that nothing of today falls into it.
const monday = '2027-03-01'

const people: Readonly<Record<string, RoleKey>> = {
  'u-lead': 'management',
  'u-site': 'site_management',
  'u-tech': 'technician',
  'u-north': 'technician',
  'u-house': 'site_management',
}

let admin: Pool
let database: Database
let app: INestApplication
let area: { north: string; south: string }
let property = ''
let building = ''

function http() {
  return request(app.getHttpServer())
}

function by(userId: keyof typeof people & string): string {
  return as(small, userId, people[userId] as RoleKey)
}

/** An open activity of the property in the north, due on a day, past the application. */
async function activity(
  kind: 'round' | 'work_order',
  dueOn: string,
  performerUserId: string | null,
  fields: { readonly roundPlanId?: string; readonly number?: string } = {},
): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(
    `insert into activities (tenant_id, property_id, area_id, building_id, kind, title, status, due_on,
                             performer, performer_user_id, round_plan_id)
     values ($1, $2, $3, $4, $5, $6, 'open', $7, 'own_staff', $8, $9) returning id`,
    [
      small,
      property,
      area.north,
      building,
      kind,
      kind === 'round' ? 'Rundgang Technikzentrale' : 'Notleuchte tauschen',
      dueOn,
      performerUserId,
      fields.roundPlanId ?? null,
    ],
  )
  const id = rows[0]?.id ?? ''

  if (kind === 'work_order') {
    await admin.query(
      `insert into work_orders (tenant_id, property_id, area_id, activity_id, number, kind)
       values ($1, $2, $3, $4, $5, 'fault')`,
      [small, property, area.north, id, fields.number ?? null],
    )
  }

  return id
}

async function board(header: string, query = `week=${monday}`) {
  return http().get(`/planning?${query}`).set(testIdentityHeader, header)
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
      userId === 'u-tech' ? 'Tobias Wendt' : userId === 'u-north' ? 'Lena Vogt' : userId,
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
    `insert into member_areas (tenant_id, user_id, area_id) values ($1, 'u-house', $2), ($1, 'u-north', $3)`,
    [small, area.south, area.north],
  )

  const { rows: places } = await admin.query<{ id: string }>(
    `insert into properties (tenant_id, area_id, name, street, postal_code, city, federal_state)
     values ($1, $2, 'Schulzentrum', 'Hauptstraße 1', '68535', 'Edingen-Neckarhausen', 'DE-BW') returning id`,
    [small, area.north],
  )

  property = places[0]?.id ?? ''

  const { rows: houses } = await admin.query<{ id: string }>(
    `insert into buildings (tenant_id, property_id, area_id, name, kinds)
     values ($1, $2, $3, 'Schulhaus', '{school}') returning id`,
    [small, property, area.north],
  )

  building = houses[0]?.id ?? ''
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

describe('the board of the planning (#658)', () => {
  it('shows the board of an area to whoever gives out work, and the own week to everybody else', async () => {
    const order = await activity('work_order', monday, 'u-tech', { number: 'AU-2027-0001' })
    const round = await activity('round', addDays(monday, 2), 'u-north')
    const open = await activity('work_order', addDays(monday, 1), null)
    // Given to somebody who performs in no area of the board: open to give out again.
    const stray = await activity('work_order', addDays(monday, 4), 'u-house')
    // Begun and then left by nobody, as when the access of its person ended: handed on at the activity.
    const begun = await activity('work_order', addDays(monday, 3), null)

    await admin.query(`update activities set status = 'started' where id = $1`, [begun])

    await admin.query('update activities set responsible_user_id = $1 where id = $2', [
      'u-site',
      open,
    ])

    // Whoever gives out work there: the people of the area, what they do, what is open.
    const shown = (await board(by('u-site'), `week=${addDays(monday, 3)}&areaId=${area.north}`))
      .body as {
      own: boolean
      days: string[]
      people: { userId: string; name: string }[]
      items: { activityId: string; number: string | null; performerUserId: string }[]
      unassigned: { activityId: string; status: string }[]
    }

    expect(shown.own).toBe(false)
    expect(shown.days).toEqual([0, 1, 2, 3, 4].map((offset) => addDays(monday, offset)))
    expect(shown.people.map((person) => person.name)).toEqual(
      expect.arrayContaining(['Tobias Wendt', 'Lena Vogt']),
    )
    expect(shown.items.map((item) => item.activityId).sort()).toEqual([order, round].sort())
    expect(shown.items.find((item) => item.activityId === order)?.number).toBe('AU-2027-0001')
    expect(shown.unassigned.map((item) => item.activityId).sort()).toEqual(
      [open, stray, begun].sort(),
    )
    expect(shown.unassigned.find((item) => item.activityId === begun)?.status).toBe('started')

    // Whoever gives out no work: the own week, nothing of the others.
    const own = (await board(by('u-north'))).body as {
      own: boolean
      people: { userId: string }[]
      items: { activityId: string }[]
      unassigned: unknown[]
    }

    expect(own).toMatchObject({ own: true, unassigned: [] })
    expect(own.people.map((person) => person.userId)).toEqual(['u-north'])
    expect(own.items.map((item) => item.activityId)).toEqual([round])

    // An area out of sight is no board.
    expect((await board(by('u-house'), `week=${monday}&areaId=${area.north}`)).status).toBe(404)

    for (const wrong of ['week=morgen', 'areaId=nope']) {
      expect((await board(by('u-site'), wrong)).status).toBe(400)
    }
  })

  it('carries no sum, no load and no ranking per person', async () => {
    const shown = (await board(by('u-site'), `week=${monday}&areaId=${area.north}`)).body as Record<
      string,
      unknown
    > & { people: Record<string, unknown>[] }

    expect(Object.keys(shown).sort()).toEqual(
      ['areaId', 'areas', 'days', 'items', 'own', 'people', 'unassigned', 'unavailable'].sort(),
    )

    for (const person of shown.people) {
      expect(Object.keys(person).sort()).toEqual(['name', 'userId'])
    }
  })
})

describe('giving out on the board (#658)', () => {
  it('gives out a work order with a time of day through the plan of its activity, and a round none', async () => {
    const order = await activity('work_order', addDays(monday, 7), null)
    const round = await activity('round', addDays(monday, 7), null)
    const plan = (id: string, fields: object) =>
      http()
        .put(`/activities/${id}/plan`)
        .set(testIdentityHeader, by('u-site'))
        .send({
          performer: 'own_staff',
          performerUserId: 'u-tech',
          dueOn: addDays(monday, 8),
          ...fields,
        })

    await plan(order, { plannedFrom: '09:00', plannedUntil: '10:30' }).expect(200)

    const { rows } = await admin.query<{
      planned_from: string
      planned_until: string
      due_on: string
    }>('select planned_from, planned_until, due_on::text from activities where id = $1', [order])

    expect(rows[0]).toEqual({
      planned_from: '09:00',
      planned_until: '10:30',
      due_on: addDays(monday, 8),
    })

    // Left out, the time stays; an end before the start and a round with a time are refused.
    await plan(order, {}).expect(200)
    expect(
      (await admin.query('select planned_from from activities where id = $1', [order])).rows[0],
    ).toEqual({ planned_from: '09:00' })
    await plan(order, { plannedFrom: '11:00', plannedUntil: '10:00' }).expect(400)
    await plan(round, { plannedFrom: '09:00', plannedUntil: '10:00' }).expect(400)
    // One half alone is refused, also an emptied one: both come together.
    await plan(order, { plannedFrom: '' }).expect(400)
    await plan(order, { plannedUntil: '11:00' }).expect(400)
    await admin.query(`update activities set planned_from = null where id = $1`, [order]).then(
      () => {
        throw new Error('half a time was kept')
      },
      (error: unknown) => {
        expect(String(error)).toContain('activities_planned_time_shaped')
      },
    )
    await plan(order, { plannedFrom: null, plannedUntil: null }).expect(200)
    expect(
      (
        await admin.query('select planned_from, planned_until from activities where id = $1', [
          order,
        ])
      ).rows[0],
    ).toEqual({ planned_from: null, planned_until: null })
  })

  it('leaves who answers for an activity as it is where the plan does not name it', async () => {
    const order = await activity('work_order', addDays(monday, 9), null)

    await admin.query('update activities set responsible_user_id = $1 where id = $2', [
      'u-site',
      order,
    ])
    await http()
      .put(`/activities/${order}/plan`)
      .set(testIdentityHeader, by('u-site'))
      .send({ performer: 'own_staff', performerUserId: 'u-tech', dueOn: addDays(monday, 9) })
      .expect(200)

    expect(
      (await admin.query('select responsible_user_id from activities where id = $1', [order]))
        .rows[0],
    ).toEqual({ responsible_user_id: 'u-site' })

    // Named as nobody, it is emptied.
    await http()
      .put(`/activities/${order}/plan`)
      .set(testIdentityHeader, by('u-site'))
      .send({
        responsibleUserId: null,
        performer: 'own_staff',
        performerUserId: 'u-tech',
        dueOn: addDays(monday, 9),
      })
      .expect(200)
    expect(
      (await admin.query('select responsible_user_id from activities where id = $1', [order]))
        .rows[0],
    ).toEqual({ responsible_user_id: null })
  })

  it('keeps a round off a day its building is closed, as its plan does', async () => {
    const { rows: templates } = await admin.query<{ id: string }>(
      `insert into round_templates (tenant_id, title) values ($1, 'Technikzentrale') returning id`,
      [small],
    )
    const { rows: plans } = await admin.query<{ id: string }>(
      `insert into round_plans (tenant_id, property_id, area_id, building_id, template_id, rhythm, weekdays,
                                starts_on, performer_user_id)
       values ($1, $2, $3, $4, $5, 'weekly', '{1}', $6, 'u-tech') returning id`,
      [small, property, area.north, building, templates[0]?.id, monday],
    )
    const round = await activity('round', addDays(monday, 14), 'u-tech', {
      roundPlanId: plans[0]?.id ?? '',
    })

    await admin.query(
      `insert into building_closures (tenant_id, building_id, property_id, area_id, starts_on, ends_on)
       values ($1, $2, $3, $4, $5, $5)`,
      [small, building, property, area.north, addDays(monday, 15)],
    )

    const moved = (dueOn: string) =>
      http()
        .put(`/activities/${round}/plan`)
        .set(testIdentityHeader, by('u-site'))
        .send({ performer: 'own_staff', performerUserId: 'u-tech', dueOn })

    expect((await moved(addDays(monday, 15)).expect(400)).body.message).toContain('geschlossen')
    await moved(addDays(monday, 16)).expect(200)
  })
})

describe('a person not available (#658)', () => {
  it('is entered and removed by whoever gives out work to the person, and shows on the board', async () => {
    const entered = (header: string, body: object) =>
      http().post('/planning/unavailable').set(testIdentityHeader, header).send(body)
    const days = { startsOn: addDays(monday, 21), endsOn: addDays(monday, 22) }
    const made = (await entered(by('u-site'), { userId: 'u-north', ...days }).expect(201)).body as {
      id: string
    }

    const { rows } = await admin.query('select created_by from unavailabilities where id = $1', [
      made.id,
    ])

    expect(rows[0]).toEqual({ created_by: 'u-site' })
    expect(
      (
        (await board(by('u-site'), `week=${addDays(monday, 21)}&areaId=${area.north}`)).body as {
          unavailable: { id: string }[]
        }
      ).unavailable.map((entry) => entry.id),
    ).toEqual([made.id])
    // The person sees it in the own week.
    expect(
      (
        (await board(by('u-north'), `week=${addDays(monday, 21)}`)).body as {
          unavailable: { id: string }[]
        }
      ).unavailable.map((entry) => entry.id),
    ).toEqual([made.id])

    // Without the right to give out work, and for somebody not in the own areas: no.
    expect(
      (await entered(by('u-north'), { userId: 'u-north', ...days }).expect(403)).body.message,
    ).toBe(missingRight('activity.write'))
    await entered(by('u-house'), { userId: 'u-north', ...days }).expect(400)
    await entered(by('u-site'), {
      userId: 'u-north',
      startsOn: days.endsOn,
      endsOn: days.startsOn,
    }).expect(400)

    // The information about a person names the own days, and the entries made for others without them.
    const accessOf = async (userId: string) =>
      (
        (
          await http()
            .get(`/settings/subject-access/people/${userId}?format=json`)
            .set(testIdentityHeader, by('u-lead'))
            .expect(200)
        ).body as { parts: { key: string; rows: Record<string, unknown>[] }[] }
      ).parts.find((part) => part.key === 'unavailable')?.rows ?? []

    // A second entry for the same person, made by the Leitung: not in the information of u-site.
    const later = { startsOn: addDays(monday, 28), endsOn: addDays(monday, 28) }
    const second = (await entered(by('u-lead'), { userId: 'u-north', ...later }).expect(201))
      .body as {
      id: string
    }

    expect(await accessOf('u-north')).toEqual([
      { what: 'nicht verfügbar', startsOn: days.startsOn, endsOn: days.endsOn },
      { what: 'nicht verfügbar', startsOn: later.startsOn, endsOn: later.endsOn },
    ])
    expect(await accessOf('u-site')).toEqual([
      { what: 'für eine andere Person eingetragen', startsOn: days.startsOn, endsOn: days.endsOn },
    ])
    await http()
      .delete(`/planning/unavailable/${second.id}`)
      .set(testIdentityHeader, by('u-lead'))
      .expect(204)

    await http()
      .delete(`/planning/unavailable/${made.id}`)
      .set(testIdentityHeader, by('u-house'))
      .expect(404)
    await http()
      .delete(`/planning/unavailable/${made.id}`)
      .set(testIdentityHeader, by('u-site'))
      .expect(204)
  })

  it('comes with the board for a day of the weekend too', async () => {
    const saturday = addDays(monday, 5)
    const { rows } = await admin.query<{ id: string }>(
      `insert into unavailabilities (tenant_id, user_id, starts_on, ends_on)
       values ($1, 'u-north', $2, $2) returning id`,
      [small, saturday],
    )
    const shown = (await board(by('u-site'), `week=${monday}&areaId=${area.north}`)).body as {
      unavailable: { id: string }[]
    }

    expect(shown.unavailable.map((entry) => entry.id)).toContain(rows[0]?.id)
    await admin.query('delete from unavailabilities where id = $1', [rows[0]?.id])
  })

  it('goes on the ninetieth day after its last day', async () => {
    const today = dayInGermany()
    const { rows } = await admin.query<{ id: string; ends_on: string }>(
      `insert into unavailabilities (tenant_id, user_id, starts_on, ends_on)
       values ($1, 'u-north', $2, $2), ($1, 'u-north', $3, $3), ($1, 'u-north', $4, $4)
       returning id, ends_on::text`,
      [small, addDays(today, -91), addDays(today, -90), addDays(today, -89)],
    )

    await runDeadlinesOf(
      { database, catalogue: catalogueOf(probeCatalogueBundle), now: () => new Date() },
      small,
      new Date(),
    )

    const { rows: left } = await admin.query<{ id: string }>(
      'select id from unavailabilities where id = any($1::uuid[])',
      [rows.map((row) => row.id)],
    )

    expect(left.map((row) => row.id)).toEqual([
      rows.find((row) => row.ends_on === addDays(today, -89))?.id,
    ])
  })
})

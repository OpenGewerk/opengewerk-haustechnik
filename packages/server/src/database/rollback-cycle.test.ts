import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { migrationRole, newId } from '@opengewerk/platform-server'
import { Pool } from 'pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'

import { migrationsFolder, readMigrationIndex } from './migrations.js'
import { connect, ownerDatabaseUrl, resetSchema } from './test-database.js'

/**
 * Every migration run, taken back and run again, with the roles of an
 * installation (#778): the update runs as the owner of the tables, the
 * rollback as the superuser, the way `docs/entwicklung.md` has it. A rollback
 * that makes a type anew leaves it with the superuser, and one that leaves a
 * value in an enum leaves it in the way: either way the next update stops.
 * The test of the whole way down and back sees neither, for at its end no
 * type is left.
 *
 * The files go through a connection of each role and not through the runner:
 * what it adds is its record, and starting it twice for every migration would
 * take minutes.
 */

const migrations = readMigrationIndex(migrationsFolder).map(({ tag }) => tag)

let superuser: Pool
let owner: Pool

beforeEach(async () => {
  superuser ??= await connect()
  await resetSchema(superuser)
  owner ??= new Pool({ connectionString: ownerDatabaseUrl(), max: 1 })
})

afterAll(async () => {
  await owner.end()
  await superuser.end()
})

/** Sends a file in one transaction, as the runner and `psql -1` do. */
async function send(through: Pool, ...path: string[]): Promise<void> {
  const client = await through.connect()

  try {
    await client.query('begin')

    for (const statement of readFileSync(join(migrationsFolder, ...path), 'utf8').split(
      '--> statement-breakpoint',
    )) {
      await client.query(statement)
    }

    await client.query('commit')
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally {
    client.release()
  }
}

const update = (tag: string) => send(owner, `${tag}.sql`)
const takeBack = (tag: string) => send(superuser, 'down', `${tag}.sql`)

/** What in `public` belongs to somebody other than the role that migrates. */
async function ownedByOthers(): Promise<string[]> {
  const { rows } = await superuser.query<{ name: string }>(
    `select name from (
       select oid, relname as name, relowner as owner from pg_class
        where relnamespace = 'public'::regnamespace
       union all
       select oid, typname, typowner from pg_type where typnamespace = 'public'::regnamespace
       union all
       select oid, proname || '()', proowner from pg_proc
        where pronamespace = 'public'::regnamespace
     ) made
      where owner <> $1::regrole
        and not exists (select 1 from pg_depend d
                         where d.objid in (made.oid, (select typelem from pg_type where oid = made.oid))
                           and d.deptype = 'e')
      order by name`,
    [migrationRole],
  )

  return rows.map((row) => row.name)
}

/** The values of every enum in `public`, in their order. */
async function enumValues(): Promise<Map<string, string[]>> {
  const { rows } = await superuser.query<{ type: string; values: string[] }>(
    `select t.typname as type, array_agg(e.enumlabel::text order by e.enumsortorder) as values
       from pg_type t join pg_enum e on e.enumtypid = t.oid
      where t.typnamespace = 'public'::regnamespace
      group by t.typname`,
  )

  return new Map(rows.map(({ type, values }) => [type, values]))
}

/** The constraints of every table in `public`, with their definition. */
async function constraints(): Promise<string[]> {
  const { rows } = await superuser.query<{ made: string }>(
    `select conrelid::regclass || ': ' || conname || ' ' || pg_get_constraintdef(oid) as made
       from pg_constraint
      where connamespace = 'public'::regnamespace
      order by 1`,
  )

  return rows.map((row) => row.made)
}

/** A tenant with one account, for the rows of a test. */
async function tenantWithJonas(): Promise<string> {
  const tenant = newId<'tenant'>()

  await superuser.query('insert into tenants (id, name) values ($1, $2)', [
    tenant,
    'Stadtwerke Nord',
  ])
  await superuser.query(
    "insert into auth_users (id, name, email) values ('jonas', 'Jonas', 'jonas@example.de')",
  )
  await superuser.query(
    "insert into memberships (tenant_id, user_id, roles) values ($1, 'jonas', '{lead}')",
    [tenant],
  )

  return tenant
}

describe('a migration taken back', () => {
  it('leaves nothing with the superuser and runs again with the next update', async () => {
    for (const tag of migrations) {
      const before = await enumValues()
      const held = await constraints()

      await update(tag)
      await takeBack(tag)

      // With its name, so that a failure says which rollback it is.
      expect([tag, ...(await ownedByOthers())]).toEqual([tag])

      // Every value there was before stands where it stood: a rollback that
      // forgets one deletes the rows that carry it. One that the migration
      // added with IF NOT EXISTS may stay beside them.
      const after = await enumValues()

      for (const [type, values] of before) {
        const left = after.get(type)?.filter((value) => values.includes(value))

        expect([tag, type, left]).toEqual([tag, type, values])
      }

      // A type made anew takes the constraints that name it along, and the
      // rollback has to put them back.
      expect([tag, ...(await constraints())]).toEqual([tag, ...held])

      await update(tag).catch((cause: unknown) => {
        throw new Error(`${tag} does not run again after its rollback`, { cause })
      })
    }
  }, 120_000)

  it('takes along the push messages of an occasion it added, and leaves the rest', async () => {
    const first = migrations.findIndex((tag) => tag.startsWith('0062_'))

    for (const tag of migrations) {
      await update(tag)
    }

    const tenant = await tenantWithJonas()

    await superuser.query(
      `with phone as (
         insert into push_subscriptions (tenant_id, user_id, entry, label, endpoint, p256dh, auth)
           values ($1, 'jonas', 'site', 'Telefon', 'https://push.example.com/jonas', 'p', 'a')
           returning id)
       insert into push_outbox (tenant_id, kind, cause, subscription_id, title, body, url, expires_at)
         select $1, kind::push_kind, kind, phone.id, 'Titel', 'Text', '/', now() + interval '1 day'
           from phone, unnest(array['task_due', 'fault_received', 'fault_answered', 'meter_outlier',
                                    'infected_file', 'test']) kind`,
      [tenant],
    )

    for (const tag of migrations.slice(first).reverse()) {
      await takeBack(tag)
    }

    const { rows } = await superuser.query('select kind::text from push_outbox order by kind')

    expect(rows).toEqual([{ kind: 'task_due' }, { kind: 'test' }])

    for (const tag of migrations.slice(first)) {
      await update(tag)
    }
  }, 120_000)

  it('stops while a duty falls due once, and keeps the recurring ones', async () => {
    const last = migrations.findIndex((tag) => tag.startsWith('0083_'))
    const tag = migrations[last]!

    for (const earlier of migrations.slice(0, last + 1)) {
      await update(earlier)
    }

    const tenant = await tenantWithJonas()
    const property = newId<'property'>()

    await superuser.query(
      `with area as (insert into areas (tenant_id, name) values ($1, 'Nord') returning id)
       insert into properties (id, tenant_id, area_id, name, street, postal_code, city, federal_state)
         select $2, $1, id, 'Campus Nord', 'Nordstraße 12', '68535', 'Edingen-Neckarhausen', 'DE-BW'
           from area`,
      [tenant, property],
    )
    await superuser.query(
      `insert into duties (tenant_id, property_id, area_id, area_from_property_id, label, basis,
                           source_note, counting, interval_months, due_on, confirmed_by)
         select p.tenant_id, p.id, p.area_id, p.id, counting, 'own_decision', 'Hausordnung',
                counting::duty_counting, months, due_on, 'jonas'
           from properties p, (values ('from_performance', 12, null::date), ('betrsichv', 24, null),
                                      ('once', null, '2027-06-30')) duty (counting, months, due_on)
          where p.id = $1`,
      [property],
    )

    const counted = async () => {
      const { rows } = await superuser.query<{ counting: string }>(
        'select counting::text from duties order by duties.counting',
      )

      return rows.map((row) => row.counting)
    }

    await expect(takeBack(tag)).rejects.toThrow('duties_interval_one_unit')
    expect(await counted()).toEqual(['from_performance', 'betrsichv', 'once'])

    await superuser.query("delete from duties where counting = 'once'")
    await takeBack(tag)

    expect(await counted()).toEqual(['from_performance', 'betrsichv'])
  }, 60_000)
})

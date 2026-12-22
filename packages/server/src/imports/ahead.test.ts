import type { TenantId } from '@opengewerk/haustechnik-domain'
import {
  type Actor,
  Database,
  holdTenantWrites,
  newId,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import type { Pool, PoolClient } from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { properties } from '../database/schema/index.js'
import { applicationDatabaseUrl, connect, resetToMigrated } from '../database/test-database.js'
import { standingInLine } from '../database/test-line.js'
import { takenOver } from './ahead.js'

/**
 * The plan of an import is made before the import holds its tenant (#739),
 * and made again only where something of the tenant changed in between.
 */

const tenant = newId<'tenant'>() as TenantId
const person = { tenantId: tenant, userId: 'u-lead' }

let admin: Pool
let database: Database
/** The database as a request that changes something has it: it holds the tenant first. */
let holdsFirst: Database

beforeAll(async () => {
  admin = await connect()
  await resetToMigrated()
  await admin.query('insert into tenants (id, name) values ($1, $2)', [tenant, 'Probe'])
  await admin.query(
    "insert into auth_users (id, name, email) values ('u-lead', 'P', 'p@x.example')",
  )
  await admin.query(
    `insert into tenant_roles (tenant_id, key, label, rights, leads, second_factor)
     values ($1, 'management', 'Leitung', '{}', true, false)`,
    [tenant],
  )
  await admin.query(
    "insert into memberships (tenant_id, user_id, roles) values ($1, 'u-lead', '{management}')",
    [tenant],
  )
  database = Database.connect(applicationDatabaseUrl())
  holdsFirst = Object.create(database, {
    forTenant: {
      value: <Result>(actor: Actor, work: (tx: TenantTransaction) => Promise<Result>) =>
        database.forTenant(actor, async (tx) => {
          await holdTenantWrites(tx)

          return work(tx)
        }),
    },
  }) as Database
})

afterAll(async () => {
  await database.close()
  await admin.end()
})

const namesOf = async (tx: TenantTransaction) =>
  (await tx.select({ name: properties.name }).from(properties)).map(({ name }) => name).sort()

const property = (by: Pool | PoolClient, name: string) =>
  by.query(
    `insert into properties (tenant_id, area_id, name, street, postal_code, city, federal_state)
     select tenant_id, id, $2, 'Schulweg 3', '69123', 'Heidelberg', 'DE-BW'
       from areas where tenant_id = $1 limit 1`,
    [tenant, name],
  )

/** Holds the tenant while something begins, does something in between, and lets go. */
async function whileHeld<Result>(
  begin: (holder: PoolClient) => Promise<{ readonly begun: Promise<Result> }>,
): Promise<Result> {
  const holder = await admin.connect()

  try {
    await holder.query('begin')
    await holder.query(
      "select set_config('app.tenant_id', $1, true), public.file_naming_lock($1::uuid)",
      [tenant],
    )

    const { begun } = await begin(holder)

    await holder.query('commit')

    return await begun
  } finally {
    await holder.query('rollback')
    holder.release()
  }
}

describe('the plan of an import', () => {
  /** An import that plans with the names of the properties, and hands back the plan it wrote by. */
  function importing() {
    let plans = 0
    const run = () =>
      takenOver(
        holdsFirst,
        person,
        async (tx) => {
          plans += 1

          return namesOf(tx)
        },
        (_tx, plan) => Promise.resolve(plan),
      )

    return { run, plans: () => plans }
  }

  it('stands where nothing changed while the import waited', async () => {
    await property(admin, 'Schule')

    const { run, plans } = importing()
    const plan = await whileHeld(async () => {
      const begun = run()

      await standingInLine(admin, 1)
      // Made already, by somebody who waits.
      expect(plans()).toBe(1)

      return { begun }
    })

    expect(plan).toEqual(['Schule'])
    expect(plans()).toBe(1)
  })

  it('is made again where somebody changed something meanwhile', async () => {
    const { run, plans } = importing()
    const plan = await whileHeld(async (holder) => {
      const begun = run()

      await standingInLine(admin, 1)
      await property(holder, 'Turnhalle')

      return { begun }
    })

    expect(plan).toEqual(['Schule', 'Turnhalle'])
    expect(plans()).toBe(2)
  })

  it('is made again where a day went by while the import waited', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T22:59:00.000Z') })

    try {
      const { run, plans } = importing()

      await whileHeld(async () => {
        const begun = run()

        await standingInLine(admin, 1)
        expect(plans()).toBe(1)
        // Midnight in Germany, not in the time zone of the server.
        vi.setSystemTime(new Date('2026-12-22T23:01:00.000Z'))

        return { begun }
      })

      expect(plans()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for nobody where it is refused', async () => {
    const refused = await whileHeld(async () => ({
      begun: Promise.resolve(
        await takenOver(
          holdsFirst,
          person,
          () => Promise.reject(new Error('A problem in the table')),
          () => Promise.resolve('taken over'),
        ).catch((error: unknown) => (error as Error).message),
      ),
    }))

    expect(refused).toBe('A problem in the table')
  })
})

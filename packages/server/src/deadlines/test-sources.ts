import { randomUUID } from 'node:crypto'

import type { TenantId } from '@opengewerk/haustechnik-domain'
import type { Database, ExpectedDeadline, SourceQuery } from '@opengewerk/platform-server'

import { inEveryArea } from '../database/every-area.js'
import type { DeadlineValues } from './sources.js'

/**
 * Everything a source names, and what it says when the engine asks for each
 * of them alone, which it does before every reminder. One answer each, so
 * that what one of them leaves out or adds is not made up for by another,
 * and the answer about an id nobody has, which is empty however few there are.
 */
export async function askedAlone(
  database: Database,
  tenantId: TenantId,
  source: SourceQuery<DeadlineValues>,
): Promise<{
  readonly all: readonly ExpectedDeadline<DeadlineValues>[]
  readonly alone: readonly (readonly ExpectedDeadline<DeadlineValues>[])[]
  readonly unknown: readonly ExpectedDeadline<DeadlineValues>[]
}> {
  return inEveryArea(database, { tenantId, reason: 'deadline' }, async (tx) => {
    const all = await source(tx)
    const alone: (readonly ExpectedDeadline<DeadlineValues>[])[] = []

    for (const { sourceId } of all) {
      alone.push(await source(tx, sourceId))
    }

    return { all, alone, unknown: await source(tx, randomUUID()) }
  })
}

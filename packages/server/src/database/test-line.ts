import type { Pool } from 'pg'

import { waitingForTheirTurn } from './turns.js'

/** How many wait: for a lock in the database, and for the turn of their tenant in this process (#739). */
async function inLine(pool: Pool): Promise<number> {
  const { rows } = await pool.query<{ waiting: number }>(
    `select count(*)::int as waiting from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`,
  )

  return (rows[0]?.waiting ?? 0) + waitingForTheirTurn()
}

/**
 * Comes back once this many wait, or once `enough` says that nothing more
 * comes. The foundation has the same for a wait in the database alone. By a
 * clock of its own, which a test that stops the day leaves running.
 */
export async function standingInLine(
  pool: Pool,
  requests: number,
  enough: () => boolean = () => false,
): Promise<void> {
  const deadline = performance.now() + 10_000

  while (!enough() && (await inLine(pool)) < requests) {
    if (performance.now() > deadline) {
      throw new Error(`Fewer than ${String(requests)} came to wait.`)
    }

    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

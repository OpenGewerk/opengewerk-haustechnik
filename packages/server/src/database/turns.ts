import { AsyncLocalStorage } from 'node:async_hooks'

import { ServiceUnavailableException } from '@nestjs/common'
import { poolLimits } from '@opengewerk/platform-server'

// The changes of a tenant go one after the other: each takes the locks of the
// tenant first and holds them to its end (#736, `tenantFirst`). Whoever waited
// for them in the database held a connection while doing so, and the pool of
// the process has ten: an import that runs for a while and ten devices that
// transmit meanwhile left none for anybody else, not even for a request that
// only reads (#739). So they wait here, in the order they came, and take a
// connection once it is their turn.
//
// The locks in the database stay. The runs of the background take no turn:
// whoever is first here still waits for the pass of the deadlines there, with
// one connection for all of those behind.
//
// Nobody asks for a turn while having one, which would wait for itself:
// refused at once (`turnInsideATurn`). Whoever has the turn may wait for a
// lock in the database, and whoever holds one never waits here.

/**
 * What somebody reads whose turn did not come: nothing of what they asked for
 * is done. Whoever asks for a turn once more in the same request says
 * something else (`tenantFirst`).
 */
export const turnDidNotCome =
  'Gerade wird viel gespeichert. Geändert ist nichts, bitte gleich noch einmal versuchen.'

/** The same, where a part of it may be done: a request can change in more than one transaction. */
export const laterTurnDidNotCome =
  'Gerade wird viel gespeichert. Ein Teil ist vielleicht schon geändert, bitte neu laden und nachsehen.'

/** The same for whoever asked for no change at all. */
export const turnToReadDidNotCome =
  'Gerade wird viel gespeichert. Bitte gleich noch einmal versuchen.'

/** What somebody reads who wrote a change inside of a change. */
export const turnInsideATurn =
  'A change asked for a turn of the tenant while having one, and would wait for itself. ' +
  'Do both in one transaction, or one after the other.'

/** As long as a statement waited for the locks of the tenant before it was broken off. */
export const longestWait = poolLimits.statement_timeout

/** What ends once everybody who asked for a turn of this tenant so far has had it. */
const lines = new Map<string, Promise<void>>()

/** The turn the running code has, for as long as it has it. */
const turns = new AsyncLocalStorage<{ over: boolean }>()

/** How long somebody waits, and what they read then, asked for when it has come to that. */
export interface Patience {
  readonly longest?: number
  readonly saying?: () => string
}

let waiting = 0

/** How many wait for their turn, of every tenant. For a test that has to know they do. */
export function waitingForTheirTurn(): number {
  return waiting
}

async function until(turn: Promise<void>, patience: Patience): Promise<void> {
  let timer: NodeJS.Timeout | undefined

  waiting += 1

  try {
    await Promise.race([
      turn,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new ServiceUnavailableException(patience.saying?.() ?? turnDidNotCome))
        }, patience.longest ?? longestWait)
      }),
    ])
  } finally {
    clearTimeout(timer)
    waiting -= 1
  }
}

/** Stands in the line of a tenant: what there is to wait for, and how to leave it. */
function standIn(tenantId: string): {
  readonly before: Promise<void> | undefined
  readonly leave: () => void
} {
  const before = lines.get(tenantId)
  let leave = (): void => undefined
  const over = new Promise<void>((resolve) => {
    leave = resolve
  })
  // Whoever gives up leaves the line, and those behind still wait for those before.
  const line = before === undefined ? over : before.then(() => over)

  lines.set(tenantId, line)
  void line.then(() => {
    if (lines.get(tenantId) === line) {
      lines.delete(tenantId)
    }
  })

  return { before, leave }
}

/**
 * The turn of a tenant for whoever has a connection already and learns only
 * now whose it is: how to end it, or null where somebody else has it. Then
 * the connection goes back first, and the turn is waited for without.
 */
export function turnAtOnce(tenantId: string): (() => void) | null {
  return lines.has(tenantId) ? null : standIn(tenantId).leave
}

/** Runs the work once everybody who asked for this tenant before is done, whatever came of it. */
export async function inTurn<Result>(
  tenantId: string,
  work: () => Promise<Result>,
  patience: Patience = {},
): Promise<Result> {
  if (turns.getStore()?.over === false) {
    throw new Error(turnInsideATurn)
  }

  const turn = { over: false }
  const { before, leave } = standIn(tenantId)

  try {
    if (before !== undefined) {
      await until(before, patience)
    }

    return await turns.run(turn, work)
  } finally {
    turn.over = true
    leave()
  }
}

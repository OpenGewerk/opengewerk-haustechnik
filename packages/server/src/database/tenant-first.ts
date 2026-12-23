import { AsyncLocalStorage } from 'node:async_hooks'

import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common'
import {
  type Actor,
  type Database,
  holdTenantWrites,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { finalize, Observable } from 'rxjs'

import {
  inTurn,
  laterTurnDidNotCome,
  longestWait,
  turnAtOnce,
  turnDidNotCome,
  turnToReadDidNotCome,
} from './turns.js'

// One order for everything a request changes (#736): the locks of the tenant
// first, its counter of the sync and its chain of the change log, then every
// row.
//
// Every logged write takes those two locks and keeps them to the end of its
// transaction. A transmission of a device held them from its first change on
// and came to the rows of the next one afterwards, while the office held such
// a row, a defect, an asset, a round, and waited for the locks. PostgreSQL
// ended one of the two, and somebody was asked to try again. Which rows meet
// that way grows with every record that travels; taken first, the two locks
// let one change of a tenant go after the other, and no two of them meet.
// Whoever writes held them already, from the first write to the end; now it
// holds them from its beginning on.
//
// They wait for each other before they have a connection (#739, `inTurn`).
// Inside a transaction nobody asks for a second one: ten who did at once
// waited for each other until the pool gave up, and everybody else with them.
// So the names of accounts and what the instance says are read before or
// after, and the tests refuse it (`refuseSecondConnections`).
//
// A route that reads and writes something down on the way, the print it keeps
// or who got a code, says so before it writes (`holdToWrite`).

/**
 * The request that changes something and waits for its turn, while it
 * runs. What it leaves running after its answer, a message to somebody, is a
 * background run like any other and keeps their order.
 */
const changing = new AsyncLocalStorage<{
  answered: boolean
  /** Whether one of its transactions is through, and what it changed stays. */
  through: boolean
  readonly rowsFirst: boolean
}>()

/** Says of a transaction that only read so far that it writes after all. */
class WritesAfterAll extends Error {}

/** Whether the running transaction of a route began as one that only reads. */
const reading = new AsyncLocalStorage<boolean>()

/** What a developer reads who enters two tenants in one transaction. */
export const secondTenant =
  'A transaction entered a second tenant. It holds the turn of the first until it is over, ' +
  'and taking another one in between could have two of them wait for each other.'

/** Says of a transaction that came to a tenant whose turn somebody else has. */
class NotItsTurn extends Error {
  constructor(readonly tenantId: string) {
    super()
  }
}

/**
 * The database of the routes: a transaction of a request that changes
 * something waits for its turn (`inTurn`) and holds the tenant before
 * anything else, but for those that take their rows first.
 */
export function tenantFirst(database: Database, longest: number = longestWait): Database {
  const patience = {
    longest,
    saying: () => {
      const request = changing.getStore()

      return request?.answered !== false
        ? turnToReadDidNotCome
        : request.through
          ? laterTurnDidNotCome
          : turnDidNotCome
    },
  }
  const through = async <Result>(transaction: Promise<Result>): Promise<Result> => {
    const result = await transaction
    const request = changing.getStore()

    if (request !== undefined) {
      request.through = true
    }

    return result
  }

  const forTenant = async <Result>(
    actor: Actor,
    work: (tx: TenantTransaction) => Promise<Result>,
  ): Promise<Result> => {
    const held = () =>
      inTurn(
        actor.tenantId,
        () =>
          reading.run(false, () =>
            database.forTenant(actor, async (tx) => {
              if (changing.getStore()?.rowsFirst !== true) {
                await holdTenantWrites(tx)
              }

              return work(tx)
            }),
          ),
        patience,
      )

    if (changing.getStore()?.answered === false) {
      return through(held())
    }

    try {
      return await reading.run(true, () => database.forTenant(actor, work))
    } catch (error) {
      if (error instanceof WritesAfterAll) {
        return held()
      }

      throw error
    }
  }

  // Somebody who takes an invitation up is of no tenant yet: whose turn it is
  // shows in the middle, with a connection in hand. A free one is taken there.
  // Where somebody else has it, all of it is undone, the connection goes back,
  // and the work runs again from the beginning in its turn.
  const forInstanceAndTenant: Database['forInstanceAndTenant'] = async (reason, work, userId) => {
    if (changing.getStore()?.answered !== false) {
      return database.forInstanceAndTenant(reason, work, userId)
    }

    const run = async (its: string | null) => {
      let entered = its
      let leave = (): void => undefined

      try {
        return await database.forInstanceAndTenant(
          reason,
          (straddling) =>
            work({
              ...straddling,
              enter: async (tenantId, person) => {
                if (tenantId !== entered) {
                  if (entered !== null) {
                    throw new Error(secondTenant)
                  }

                  const taken = turnAtOnce(tenantId)

                  if (taken === null) {
                    throw new NotItsTurn(tenantId)
                  }

                  leave = taken
                  entered = tenantId
                }

                await straddling.enter(tenantId, person)
              },
            }),
          userId,
        )
      } finally {
        leave()
      }
    }

    try {
      return await through(run(null))
    } catch (error) {
      if (error instanceof NotItsTurn) {
        return through(inTurn(error.tenantId, () => run(error.tenantId), patience))
      }

      throw error
    }
  }

  const forInstance: Database['forInstance'] = (work, userId, reason) =>
    through(database.forInstance(work, userId, reason))

  return Object.create(database, {
    forTenant: { value: forTenant },
    forInstance: { value: forInstance },
    forInstanceAndTenant: { value: forInstanceAndTenant },
  }) as Database
}

/**
 * Holds the tenant for a route that reads and comes to write something down,
 * before it does. Its transaction ends here with nothing written and its work
 * runs again from the beginning, once it is its turn: waiting right here, it
 * would keep the connection it has (#739). So what the work did before has to
 * be reading.
 */
export async function holdToWrite(tx: TenantTransaction): Promise<void> {
  if (reading.getStore() === true) {
    throw new WritesAfterAll()
  }

  await holdTenantWrites(tx)
}

/** The methods that change nothing (RFC 9110, section 9.2.1). */
const reads: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Says of a request that it changes something, for `tenantFirst`. A request
 * that only reads takes none of the locks.
 *
 * `rowsFirst` names the controllers and handlers that keep the other order,
 * their rows before the locks of the tenant: those of the accounts, the
 * roles, the mail and the push. They wait for their turn like everybody
 * else (#739), and take the locks with the first row they write. The
 * background runs of the foundation hold
 * the same rows, an access, a role, a device that takes push, a message on
 * its way, before they write about them, and would meet a change that held
 * the tenant first.
 */
export class TenantFirstInterceptor implements NestInterceptor {
  private readonly rowsFirst: ReadonlySet<unknown>

  constructor(rowsFirst: readonly unknown[]) {
    this.rowsFirst = new Set(rowsFirst)
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (
      context.getType() !== 'http' ||
      reads.has(context.switchToHttp().getRequest<{ readonly method: string }>().method)
    ) {
      return next.handle()
    }

    return new Observable((subscriber) => {
      const request = {
        answered: false,
        through: false,
        rowsFirst:
          this.rowsFirst.has(context.getClass()) || this.rowsFirst.has(context.getHandler()),
      }

      return changing.run(request, () =>
        next
          .handle()
          .pipe(
            finalize(() => {
              request.answered = true
            }),
          )
          .subscribe(subscriber),
      )
    })
  }
}

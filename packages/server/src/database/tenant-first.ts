import { AsyncLocalStorage } from 'node:async_hooks'

import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common'
import {
  type Actor,
  type Database,
  holdTenantWrites,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { finalize, Observable } from 'rxjs'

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
// Whoever holds the tenant asks for no second connection: nine others may
// wait for the tenant with one each, and the pool has ten. So the names of
// accounts and what the instance says are read before or after.
//
// A route that reads and writes something down on the way, the print it keeps
// or who got a code, holds the tenant itself before it writes.

/**
 * The request that changes something and holds the tenant first, while it
 * runs. What it leaves running after its answer, a message to somebody, is a
 * background run like any other and keeps their order.
 */
const changing = new AsyncLocalStorage<{ answered: boolean }>()

/** The database of the routes: a transaction of a request that changes something holds the tenant before anything else. */
export function tenantFirst(database: Database): Database {
  const forTenant = <Result>(
    actor: Actor,
    work: (tx: TenantTransaction) => Promise<Result>,
  ): Promise<Result> =>
    changing.getStore()?.answered !== false
      ? database.forTenant(actor, work)
      : database.forTenant(actor, async (tx) => {
          await holdTenantWrites(tx)

          return work(tx)
        })

  return Object.create(database, { forTenant: { value: forTenant } }) as Database
}

/** The methods that change nothing (RFC 9110, section 9.2.1). */
const reads: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Says of a request that it changes something, for `tenantFirst`. A request
 * that only reads takes none of the locks.
 *
 * `rowsFirst` names the controllers and handlers that keep the other order,
 * their rows before the locks of the tenant: those of the accounts, the
 * roles, the mail and the push. The background runs of the foundation hold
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
      reads.has(context.switchToHttp().getRequest<{ readonly method: string }>().method) ||
      this.rowsFirst.has(context.getClass()) ||
      this.rowsFirst.has(context.getHandler())
    ) {
      return next.handle()
    }

    return new Observable((subscriber) => {
      const request = { answered: false }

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

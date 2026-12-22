import { AsyncLocalStorage } from 'node:async_hooks'

import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common'
import {
  type Actor,
  type Database,
  holdTenantWrites,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { Observable } from 'rxjs'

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
// A route that reads and writes something down on the way, the print it keeps
// or who got a code, holds the tenant itself before it writes.

/** Set while a request runs that changes something and holds the tenant first. */
const changing = new AsyncLocalStorage<true>()

/** The database of the routes: a transaction of a request that changes something holds the tenant before anything else. */
export function tenantFirst(database: Database): Database {
  const forTenant = <Result>(
    actor: Actor,
    work: (tx: TenantTransaction) => Promise<Result>,
  ): Promise<Result> =>
    changing.getStore() === undefined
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
 * that only reads waits for nobody.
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

    return new Observable((subscriber) =>
      changing.run(true, () => next.handle().subscribe(subscriber)),
    )
  }
}

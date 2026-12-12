import type { TenantTransaction } from '@opengewerk/platform-server'
import { sql } from 'drizzle-orm'

/**
 * Takes the locks every write of the tenant takes, its counter of the sync and
 * its chain of the change log, before any line of a store (#653). A booking
 * that came from a device takes them with its first write and only then holds
 * its line, so a booking of the office that held a line first and then wrote
 * would wait for a device that waits for it. Taken first, they keep one order.
 * The foundation names the function after the files it was made for. Taken a
 * second time in the same transaction, it waits for nothing.
 */
export async function holdTheTenant(tx: TenantTransaction, tenantId: string): Promise<void> {
  await tx.execute(sql`select public.file_naming_lock(${tenantId}::uuid)`)
}

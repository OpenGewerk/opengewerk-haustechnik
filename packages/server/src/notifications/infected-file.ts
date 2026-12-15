import { berlinClock, type IsoDate, type TenantId } from '@opengewerk/haustechnik-domain'
import {
  type Database,
  type InfectedFileHandler,
  type RequestIdentity,
} from '@opengewerk/platform-server'
import { and, eq, lt } from 'drizzle-orm'

import { infectedFileMarks } from '../database/schema/index.js'

import { infectedFileRecipients } from './notify.js'
import { notify, notifyPush } from './occasions.js'

/** How the account of a sender from outside is named, by the address it came from. */
const outsidePrefix = 'outside:'

/**
 * Who sent a photo from outside, as the scanner and the message take it: the
 * operator of the label, and the address in place of an account (#723).
 */
export function outsideSender(tenantId: string, address: string): RequestIdentity {
  return { tenantId, userId: `${outsidePrefix}${address}` } as unknown as RequestIdentity
}

/**
 * Whom a photo from outside holds its place on the scanner for: every sender
 * from outside together, under a key that is no operator's, and the address
 * as the account. So a photo from outside never takes the one place an
 * operator's own people have on the scanner, and all of them together hold
 * at most one of the places of the instance (#723).
 */
export function outsideScanHolder(address: string): RequestIdentity {
  return {
    tenantId: outsidePrefix,
    userId: `${outsidePrefix}${address}`,
  } as unknown as RequestIdentity
}

/** Whether a person was told of a refused file by push on a day. */
async function toldByPush(
  database: Database,
  tenantId: TenantId,
  userId: string,
  day: IsoDate,
): Promise<boolean> {
  const [mark] = await database.forTenant({ tenantId, reason: 'notification' }, (tx) =>
    tx
      .select({ id: infectedFileMarks.id })
      .from(infectedFileMarks)
      .where(and(eq(infectedFileMarks.userId, userId), eq(infectedFileMarks.day, day)))
      .limit(1),
  )

  return mark !== undefined
}

/** Marks a person told by push on a day. */
async function markToldByPush(
  database: Database,
  tenantId: TenantId,
  userId: string,
  day: IsoDate,
): Promise<void> {
  await database.forTenant({ tenantId, reason: 'notification' }, (tx) =>
    tx.insert(infectedFileMarks).values({ tenantId, userId, day }).onConflictDoNothing(),
  )
}

/**
 * Lets the marks of the days before today go, for the pass over an operator
 * every minute: a mark says nothing once its day is over.
 */
export async function forgetEarlierMarks(
  database: Database,
  tenantId: TenantId,
  today: IsoDate,
): Promise<void> {
  await database.forTenant({ tenantId, reason: 'notification' }, (tx) =>
    tx.delete(infectedFileMarks).where(lt(infectedFileMarks.day, today)),
  )
}

/**
 * Tells of a file the virus scanner refused (#723, decided 15.12.2026): by
 * mail and by push to everybody of the operator who manages the accesses,
 * once per person and day. The messages name nobody (section 3.15 of the
 * description of the processing); the server log keeps every finding, with
 * the account that sent it, and the messages name the first of a day,
 * so that a device that sends the same file again and again rings nobody's
 * telephone more than once.
 *
 * A task, as the craftsmen's application writes, has no place here: a task of
 * this application belongs to a property and an area, and a refused file has
 * neither.
 */
export function infectedFileTeller(origin: string, database: Database): InfectedFileHandler {
  return async (identity, file) => {
    const tenantId = identity.tenantId as TenantId
    const outside = identity.userId.startsWith(outsidePrefix)
    const now = new Date()
    const day = berlinClock(now).day
    const facts = {
      signature: file.signature,
      mediaType: file.mediaType,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
    }

    console.warn(
      `Der Virenscanner hat eine Datei abgewiesen: ${facts.signature}, Betreiber ${tenantId}, ` +
        `${outside ? 'von außen' : `Konto ${identity.userId}`}, Prüfsumme ${facts.sha256}.`,
    )

    // Each person and each way on its own: a mail or a push that cannot be
    // written keeps nobody else from being told, and stands in the log.
    for (const userId of await infectedFileRecipients(database, tenantId)) {
      const notification = { kind: 'infected_file', userId, day, file: facts } as const

      // The mail is written once per cause, a person and a day, by itself.
      try {
        await notify(database, tenantId, notification, { origin })
      } catch (error) {
        console.error('Die Meldung eines Funds ließ sich nicht als Mail schreiben.', error)
      }

      // The push has a mark of its own, whatever devices come and go and
      // whether the mail was written. Set only once the messages are, so that
      // a push that could not be written is tried again with the next finding;
      // two findings at once write each device's message once all the same.
      try {
        if (!(await toldByPush(database, tenantId, userId, day))) {
          // Told only where a message was written: with no device signed in,
          // or the occasion switched off, a device of later that day rings.
          if ((await notifyPush(database, tenantId, notification, { now })).length > 0) {
            await markToldByPush(database, tenantId, userId, day)
          }
        }
      } catch (error) {
        console.error('Die Meldung eines Funds ließ sich nicht als Push schreiben.', error)
      }
    }
  }
}

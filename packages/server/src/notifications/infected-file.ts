import { berlinClock, type TenantId } from '@opengewerk/haustechnik-domain'
import {
  type Database,
  type InfectedFileHandler,
  type RequestIdentity,
} from '@opengewerk/platform-server'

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

      // The mail is the mark of the day: written once per person and day,
      // whatever devices come and go. A push goes only with a new mail, or
      // where the mail could not be written, so that a device signed in again
      // the same day does not ring for a second finding.
      let firstOfTheDay = true

      try {
        firstOfTheDay = (await notify(database, tenantId, notification, { origin })).length > 0
      } catch (error) {
        console.error('Die Meldung eines Funds ließ sich nicht als Mail schreiben.', error)
      }

      if (firstOfTheDay) {
        try {
          await notifyPush(database, tenantId, notification, { now })
        } catch (error) {
          console.error('Die Meldung eines Funds ließ sich nicht als Push schreiben.', error)
        }
      }
    }
  }
}

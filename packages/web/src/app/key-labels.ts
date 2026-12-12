import type { RecordState } from '@opengewerk/haustechnik-domain'
import { text } from '@opengewerk/platform-web/sync'

import type { SyncClient } from '../sync/client.js'

/**
 * A copy of a key on this device by the code of its label (#656), for the
 * scan: on its own, so that the entry on site does not carry the handing out
 * itself, which is fetched when its screen opens (its budget in `scripts/budget.js`).
 */
export function keyCopyOfCode(client: Pick<SyncClient, 'list'>, code: string): RecordState | null {
  const label = client
    .list('key_copy_labels')
    .find((each) => text(each, 'code') === code && each['blockedAt'] == null)

  if (label === undefined) {
    return null
  }

  return client.list('key_copies').find((copy) => copy['id'] === label['copyId']) ?? null
}

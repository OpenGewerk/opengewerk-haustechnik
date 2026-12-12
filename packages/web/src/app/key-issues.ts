import { keyCopyName, keyIssueLimits, type RecordState } from '@opengewerk/haustechnik-domain'
import { refusalFor, text } from '@opengewerk/platform-web/sync'

import type { SyncClient } from '../sync/client.js'

/**
 * Handing out a copy of a key on site (#656), as the board "Schlüssel vor Ort
 * ausgeben" draws it: the copy found by the scan of its label, to whom, by
 * when, and the signature of who takes it, written to the outbox, so that it
 * travels with the next exchange also without a network. The server checks
 * the copy and the person again and freezes the receipt.
 */

/** A copy on this device by the code of its label, or null where it holds none that opens. */
export function keyCopyOfCode(client: Pick<SyncClient, 'list'>, code: string): RecordState | null {
  const label = client
    .list('key_copy_labels')
    .find((each) => text(each, 'code') === code && each['blockedAt'] == null)

  if (label === undefined) {
    return null
  }

  return client.list('key_copies').find((copy) => copy['id'] === label['copyId']) ?? null
}

/** What the device knows of a copy: its key, its name, whether it is lost or out. */
export function keyCopyOnDevice(
  client: Pick<SyncClient, 'list'>,
  copyId: string,
): {
  readonly copy: RecordState
  readonly key: RecordState | null
  readonly name: string
  readonly lost: boolean
  readonly out: boolean
} | null {
  const copy = client.list('key_copies').find((each) => each['id'] === copyId)

  if (copy === undefined) {
    return null
  }

  const key = client.list('keys').find((each) => each['id'] === copy['keyId']) ?? null
  const ended = new Set(client.list('key_returns').map((each) => String(each['issueId'])))
  const out = client
    .list('key_issues')
    .some((issue) => issue['copyId'] === copyId && !ended.has(String(issue['id'])))

  return {
    copy,
    key,
    name: keyCopyName(key === null ? '?' : text(key, 'number'), Number(copy['number'])),
    lost: copy['lostAt'] != null,
    out,
  }
}

/** Writes a handing out to the outbox; null once it is queued, else the sentence why not. */
export async function takeKeyIssue(
  client: SyncClient,
  issue: {
    readonly copyId: string
    readonly recipientKind: 'staff' | 'contractor'
    readonly recipientUserId: string | null
    readonly contractorId: string | null
    readonly personName: string
    readonly dueOn: string | null
    readonly path: string
  },
): Promise<string | null> {
  const made = await client.create('key_issues', {
    copyId: issue.copyId,
    recipientKind: issue.recipientKind,
    recipientUserId: issue.recipientKind === 'staff' ? issue.recipientUserId : null,
    contractorId: issue.recipientKind === 'contractor' ? issue.contractorId : null,
    personName: issue.personName.trim(),
    dueOn: issue.dueOn,
    path: issue.path,
    signedAt: new Date().toISOString(),
    deviceInfo: globalThis.navigator.userAgent.slice(0, keyIssueLimits.deviceInfo),
  })

  return made.outcome === 'refused' ? refusalFor(made) : null
}

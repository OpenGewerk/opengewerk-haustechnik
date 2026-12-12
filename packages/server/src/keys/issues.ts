import {
  byNameIn,
  type ContractorId,
  type KeyCopyId,
  keyCopyName,
  type KeyIssueId,
  keyIssueProblems,
  type KeyIssueState,
  keyLocksWords,
  type KeyRoomName,
  roomTitle,
} from '@opengewerk/haustechnik-domain'
import { isUuid, stillWorks, type TenantTransaction } from '@opengewerk/platform-server'
import { memberships } from '@opengewerk/platform-server/schema'
import { and, eq, isNull, sql } from 'drizzle-orm'

import {
  contractors,
  keyCopies,
  keyIssues,
  keyRooms,
  keyReturns,
  keys,
  lockingSystems,
  memberLimitAssetKinds,
  memberLimitProperties,
  properties,
  rooms,
} from '../database/schema/index.js'

// Handing out a copy of a key (#656, section 4.13 of the concept): what the
// office route and the sync of a device share. The rules of the form are the
// ones of `domain`; here is what only the server knows, whether the copy can
// go out and to whom, and the receipt frozen once the row is written, from
// which the PDF is made and never from the records of today.

/** Why a handing out is refused, in a sentence, and what it is about. */
export class KeyIssueRefusal extends Error {
  constructor(
    message: string,
    readonly about: 'copy' | 'recipient',
  ) {
    super(message)
  }
}

/** What a handing out names, as it arrives from a form or a device. */
export interface KeyIssueAsked {
  readonly copyId: string
  readonly recipientKind: unknown
  readonly recipientUserId: unknown
  readonly contractorId: unknown
}

/**
 * Whether the copy can go out and to whom: a copy there for the person
 * asking, not lost and not out already, to a person of the operator who has
 * an access or to a firm of the list. The database holds the first again
 * under the lock of the copy (`key_issue_placed`); this says it in words.
 */
export async function refuseKeyIssue(tx: TenantTransaction, asked: KeyIssueAsked): Promise<void> {
  const [copy] = await tx
    .select({ id: keyCopies.id, lostAt: keyCopies.lostAt })
    .from(keyCopies)
    .where(and(eq(keyCopies.id, asked.copyId as KeyCopyId), isNull(keyCopies.deletedAt)))

  if (copy === undefined) {
    throw new KeyIssueRefusal('Dieses Exemplar gibt es nicht oder nicht mehr.', 'copy')
  }

  if (copy.lostAt !== null) {
    throw new KeyIssueRefusal('Ein verlorenes Exemplar wird nicht mehr ausgegeben.', 'copy')
  }

  if ((await openIssueOf(tx, copy.id)) !== undefined) {
    throw new KeyIssueRefusal(
      'Dieses Exemplar ist schon ausgegeben. Erst zurücknehmen, dann wieder ausgeben.',
      'copy',
    )
  }

  if (asked.recipientKind === 'staff') {
    if ((await keyPeople(tx, String(asked.recipientUserId))).length === 0) {
      throw new KeyIssueRefusal('Diese Person hat keinen Zugang bei diesem Betreiber.', 'recipient')
    }
  }

  if (asked.recipientKind === 'contractor') {
    // A firm named by no identifier at all is none, before it is asked for.
    if (!isUuid(asked.contractorId)) {
      throw new KeyIssueRefusal('Diese Fremdfirma gibt es nicht oder nicht mehr.', 'recipient')
    }

    const [firm] = await tx
      .select({ id: contractors.id })
      .from(contractors)
      .where(
        and(
          eq(contractors.id, String(asked.contractorId) as ContractorId),
          isNull(contractors.deletedAt),
        ),
      )

    if (firm === undefined) {
      throw new KeyIssueRefusal('Diese Fremdfirma gibt es nicht oder nicht mehr.', 'recipient')
    }
  }
}

/**
 * The people of the operator a copy can go to: whoever still works here, not
 * blocked and before their last day, and not with an access from outside,
 * whose limits name properties or kinds of asset (an auditor). The list of
 * the office and the check of every handing out read the same.
 */
export async function keyPeople(tx: TenantTransaction, only?: string): Promise<string[]> {
  const rows = await tx
    .select({
      userId: memberships.userId,
      blockedAt: memberships.blockedAt,
      lastDay: memberships.lastDay,
    })
    .from(memberships)
    .where(
      and(
        only === undefined ? undefined : eq(memberships.userId, only),
        sql`not exists (select 1 from ${memberLimitProperties}
                         where ${memberLimitProperties.tenantId} = ${memberships.tenantId}
                           and ${memberLimitProperties.userId} = ${memberships.userId})`,
        sql`not exists (select 1 from ${memberLimitAssetKinds}
                         where ${memberLimitAssetKinds.tenantId} = ${memberships.tenantId}
                           and ${memberLimitAssetKinds.userId} = ${memberships.userId})`,
      ),
    )

  return rows.filter((member) => stillWorks(member)).map((member) => member.userId)
}

/** The handing out of a copy that has not ended, if there is one. */
export async function openIssueOf(tx: TenantTransaction, copyId: KeyCopyId) {
  const [open] = await tx
    .select({ id: keyIssues.id, returned: keyReturns.id })
    .from(keyIssues)
    .leftJoin(keyReturns, eq(keyReturns.issueId, keyIssues.id))
    .where(and(eq(keyIssues.copyId, copyId), isNull(keyIssues.deletedAt), isNull(keyReturns.id)))

  return open
}

/** The rules of the form of `domain`, on the day the person signed. */
export function keyIssueFormProblems(
  values: Readonly<Record<string, unknown>>,
  signedOn: string,
): Readonly<Record<string, string>> {
  return keyIssueProblems(values, signedOn)
}

/** The rooms a key locks, by name, as the person who handed it out saw them. */
async function locksOf(
  tx: TenantTransaction,
  key: { id: string; locksEveryRoom: boolean },
): Promise<string> {
  const rows = await tx
    .select({ roomId: keyRooms.roomId, number: rooms.number, name: rooms.name })
    .from(keyRooms)
    .leftJoin(rooms, and(eq(rooms.id, keyRooms.roomId), isNull(rooms.deletedAt)))
    .where(eq(keyRooms.keyId, key.id as never))
  const seen: KeyRoomName[] = rows
    .filter((row) => row.number !== null || row.name !== null)
    .map((row) => ({ id: row.roomId, name: roomTitle(row) }))
    .sort((left, right) => byNameIn(left.name, right.name))

  return keyLocksWords({
    locksEveryRoom: key.locksEveryRoom,
    rooms: seen,
    hiddenRooms: rows.length - seen.length,
  })
}

/**
 * Freezes the receipt of a handing out just written: the system, the key and
 * the copy, what it locks, to whom and by when, and who handed it out, by the
 * name of the account; a person of the operator it went to likewise. Written once; the database refuses a second time.
 */
export async function freezeKeyIssue(
  tx: TenantTransaction,
  issueId: KeyIssueId,
  nameOf: (userId: string) => string,
): Promise<KeyIssueState> {
  const [found] = await tx
    .select({
      issue: keyIssues,
      copy: keyCopies.number,
      key: keys,
      system: lockingSystems.name,
      property: properties.name,
      firm: contractors.name,
    })
    .from(keyIssues)
    .innerJoin(keyCopies, eq(keyCopies.id, keyIssues.copyId))
    .innerJoin(keys, eq(keys.id, keyIssues.keyId))
    .innerJoin(lockingSystems, eq(lockingSystems.id, keys.lockingSystemId))
    .innerJoin(properties, eq(properties.id, keyIssues.propertyId))
    .leftJoin(contractors, eq(contractors.id, keyIssues.contractorId))
    .where(eq(keyIssues.id, issueId))

  if (found === undefined) {
    throw new Error('The handing out to freeze was not written')
  }

  const { issue } = found
  const state: KeyIssueState = {
    version: 1,
    property: found.property,
    system: found.system,
    key: { number: found.key.number, name: found.key.name },
    copy: keyCopyName(found.key.number, found.copy),
    locks: await locksOf(tx, found.key),
    // A person of the operator by the name of their account, not by what a
    // form said: the receipt names who holds the access it was checked for.
    recipient:
      issue.recipientKind === 'contractor'
        ? [issue.personName, found.firm].filter(Boolean).join(', ')
        : nameOf(issue.recipientUserId ?? ''),
    dueOn: issue.dueOn,
    issuedBy: nameOf(issue.issuedBy),
    signedAt: issue.signedAt.toISOString(),
  }

  await tx.update(keyIssues).set({ state }).where(eq(keyIssues.id, issue.id))

  return state
}

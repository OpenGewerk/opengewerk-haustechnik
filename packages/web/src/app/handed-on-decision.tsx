import {
  activityKindLabel,
  type ActivityKind,
  type SyncConflict,
} from '@opengewerk/haustechnik-domain'
import { Button, useEntry } from '@opengewerk/platform-web'
import { DecisionFrame, maybeText, useRecords, useSync } from '@opengewerk/platform-web/sync'
import { useState } from 'react'

/**
 * A round this device holds no more, most often because the office gave it to
 * another person while the device was away (#559): what the device still held
 * of it, answers, a change or the signature, the server did not take. Since
 * the foundation of OpenGewerk 0.11.0 the server answers that the record is
 * missing to the device, before it could name the person of the round, so the
 * card says what is likely, not what is certain (#662): a lost area or an
 * activity emptied after its retention give the same answer. There is nothing
 * to choose, as the card of the foundation would offer it; this one says what
 * happened, once for the round with everything that came back of it, and is
 * taken note of.
 */

export const handedOnWords = {
  kind: 'Vorgang',
  title: 'Rundgang',
  reason:
    'Dieses Gerät hält den Vorgang nicht mehr, etwa weil das Büro den Rundgang einer anderen Person gegeben hat. Was hier noch nicht übertragen war, hat der Server nicht angenommen.',
  noted: 'Zur Kenntnis genommen',
  notDecided: 'Die Entscheidung ließ sich nicht übertragen. Ohne Verbindung geht das nicht.',
} as const

/** What of a round comes back missing: the round itself, and what hangs on it. */
const partsOfARound = ['activity_answers', 'activity_signatures'] as const

/**
 * Whether the server refused a change because the round has another person
 * now, as it said before 0.11.0, or because the device holds the round no
 * more: the round itself missing, or what hangs on it missing its round.
 */
export function isHandedOnConflict(conflict: SyncConflict): boolean {
  if (conflict.reason === 'changed_elsewhere') {
    return conflict.fields.length === 1 && conflict.fields[0] === 'performerUserId'
  }

  if (conflict.reason !== 'record_missing') {
    return false
  }

  return conflict.entity === 'activities'
    ? conflict.fields.length === 0
    : (partsOfARound as readonly string[]).includes(conflict.entity) &&
        conflict.fields.length === 1 &&
        conflict.fields[0] === 'activityId'
}

/** The round a conflict of that kind is about. */
export function roundOf(conflict: SyncConflict): string | null {
  return conflict.entity === 'activities'
    ? conflict.recordId
    : maybeText(conflict.wanted, 'activityId')
}

export function HandedOnDecision({ conflicts }: { readonly conflicts: readonly SyncConflict[] }) {
  const client = useSync()
  const wide = useEntry() === 'site'
  const roundId = conflicts[0] === undefined ? null : roundOf(conflicts[0])
  const round = useRecords('activities').find((each) => each['id'] === roundId)
  const [working, setWorking] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)

  async function noted() {
    setWorking(true)
    setTrouble(null)

    try {
      for (const conflict of conflicts) {
        await client.resolveConflict(conflict.id)
      }
    } catch {
      setTrouble(handedOnWords.notDecided)
    } finally {
      setWorking(false)
    }
  }

  return (
    <DecisionFrame
      kind={
        round === undefined ? handedOnWords.kind : activityKindLabel[round['kind'] as ActivityKind]
      }
      title={maybeText(round ?? null, 'title') ?? handedOnWords.title}
      reason={handedOnWords.reason}
    >
      {trouble ? (
        <p role="alert" className="font-semibold text-conflict">
          {trouble}
        </p>
      ) : null}

      <div className={wide ? 'flex flex-col gap-2' : 'flex flex-wrap gap-2'}>
        <Button
          tone="dark"
          wide={wide}
          height={56}
          disabled={working}
          onClick={() => {
            void noted()
          }}
        >
          {handedOnWords.noted}
        </Button>
      </div>
    </DecisionFrame>
  )
}

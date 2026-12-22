import {
  activityKindLabel,
  type ActivityKind,
  type SyncConflict,
} from '@opengewerk/haustechnik-domain'
import { Button, useEntry } from '@opengewerk/platform-web'
import { DecisionFrame, maybeText, useRecords, useSync } from '@opengewerk/platform-web/sync'
import { useState } from 'react'

/**
 * An activity this device holds no more, a round the office gave to another
 * person while the device was away (#559) or one the office removed: what the
 * device still held of it, answers, a change or the signature, the server did
 * not take. Since the foundation of OpenGewerk 0.11.0 the server answers that
 * the record is missing to the device in either case, and on purpose does not
 * say which, nor whether an area went or the activity was emptied after its
 * retention (#662). So the card says what may have happened, and names the
 * kind and title of the activity only where the device still holds it. There
 * is nothing to choose, as the card of the foundation would offer it; this
 * one says what happened, once for the activity with everything that came
 * back of it, and is taken note of.
 */

export const handedOnWords = {
  kind: 'Vorgang',
  title: 'Nicht mehr auf diesem Gerät',
  reason:
    'Dieses Gerät hält diesen Vorgang nicht mehr, etwa weil das Büro ihn einer anderen Person gegeben oder entfernt hat. Was hier noch nicht übertragen war, hat der Server nicht angenommen.',
  unnamed:
    'Dieses Gerät hält einen oder mehrere Vorgänge nicht mehr, etwa weil das Büro sie einer anderen Person gegeben oder entfernt hat. Was hier noch nicht übertragen war, hat der Server nicht angenommen.',
  handedOn:
    'Das Büro hat diesen Rundgang einer anderen Person gegeben, bevor das Gerät übertragen hat. Was hier noch nicht übertragen war, hat der Server nicht angenommen.',
  noted: 'Zur Kenntnis genommen',
  notDecided: 'Die Entscheidung ließ sich nicht übertragen. Ohne Verbindung geht das nicht.',
} as const

/** What of an activity comes back missing and names it: what hangs on it, beside the activity itself. */
const partsOfARound = ['activity_answers', 'activity_signatures'] as const

/**
 * Whether the server said the round has another person now. It still does
 * where the device holds the round all the same, as for whoever answers for
 * it or sees every area, and then the card says so for certain.
 */
function saysHandedOn(conflict: SyncConflict): boolean {
  return (
    conflict.reason === 'changed_elsewhere' &&
    conflict.fields.length === 1 &&
    conflict.fields[0] === 'performerUserId'
  )
}

/**
 * Whether the server refused a change because the round has another person
 * now, or because the device holds the activity no more: the activity itself
 * missing, or what hangs on it missing the activity it names. One that names
 * none, as a removal of an answer already sent, is no part of an activity the
 * card could name, and stays with the card of the foundation. The result of a
 * duty is the exception (#731): its change never names the activity, an
 * inspection handed on comes back with one for each duty, and the foundation
 * would only say that the record is gone. A result sent before and changed
 * since comes back without the field it lacks, as the activity itself does.
 */
export function isHandedOnConflict(conflict: SyncConflict): boolean {
  if (conflict.reason === 'changed_elsewhere') {
    return saysHandedOn(conflict)
  }

  if (conflict.reason !== 'record_missing') {
    return false
  }

  if (conflict.entity === 'activity_duties') {
    return conflict.fields.every((field) => field === 'activityId')
  }

  return conflict.entity === 'activities'
    ? conflict.fields.length === 0
    : (partsOfARound as readonly string[]).includes(conflict.entity) &&
        conflict.fields.length === 1 &&
        conflict.fields[0] === 'activityId' &&
        roundOf(conflict) !== null
}

/** The activity a conflict of that kind is about; none where it does not say, as the result of a duty. */
export function roundOf(conflict: SyncConflict): string | null {
  return conflict.entity === 'activities'
    ? conflict.recordId
    : maybeText(conflict.wanted, 'activityId')
}

/**
 * Whether two conflicts of that kind stand on one card: those of one activity,
 * and of those that name none only what the card can say of both.
 */
export function onOneCard(one: SyncConflict, other: SyncConflict): boolean {
  return (
    roundOf(one) === roundOf(other) &&
    (roundOf(one) !== null || saysHandedOn(one) === saysHandedOn(other))
  )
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
      reason={
        conflicts.some(saysHandedOn)
          ? handedOnWords.handedOn
          : // Results name no activity, and those of several stand on one card.
            roundId === null
            ? handedOnWords.unnamed
            : handedOnWords.reason
      }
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

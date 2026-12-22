import type { SyncConflict } from '@opengewerk/haustechnik-domain'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { round } from '../site/test-form.js'
import { afterEachSiteTest, mountSite, schoolServer } from '../site/test-site.js'
import { handedOnWords } from './handed-on-decision.js'
import { signatureDecisionWords } from './signature-decision.js'

/**
 * A round the office gave to another person while the device was away
 * (#559): what the device still held of it comes back refused, and the
 * screen of the conflicts says so once for the round.
 */

afterEach(afterEachSiteTest)

const at = new Date('2026-10-22T07:30:00Z')

function conflict(part: Partial<Omit<SyncConflict, 'id'>> & { readonly id: string }): SyncConflict {
  return {
    tenantId: 't-nord',
    operationId: `op-${part.id}`,
    entity: 'activity_answers',
    recordId: 'aa-1',
    reason: 'changed_elsewhere',
    fields: ['performerUserId'],
    wanted: {},
    seen: {},
    found: {},
    deviceId: 'phone',
    recordedAt: at,
    resolvedAt: null,
    createdAt: at,
    updatedAt: at,
    ...part,
  } as SyncConflict
}

const anAnswer = conflict({
  id: 'k-answer',
  wanted: { activityId: 'ac-round', fieldKey: 'seal_intact', result: 'not_ok' },
})
const theSignature = conflict({
  id: 'k-signature',
  entity: 'activity_signatures',
  recordId: 'as-1',
  wanted: { activityId: 'ac-round', role: 'signer' },
})
const ofAnotherRound = conflict({
  id: 'k-other',
  recordId: 'aa-2',
  wanted: { activityId: 'ac-other', fieldKey: 'no_leak', result: 'ok' },
})

describe('a round given to another person while the device was away (#559)', () => {
  it('is one card for each round with what the server did not take of it, which is taken note of', async () => {
    const closed: string[] = []
    let waiting = [anAnswer, theSignature, ofAnotherRound]
    // The device holds the round still, as whoever answers for it does: the
    // server says for certain that it has another person now.
    const school = schoolServer()

    school.put('activities', round)
    const server = Object.assign(school, {
      conflicts: () => Promise.resolve(waiting),
      resolve: (id: string) => {
        closed.push(id)
        waiting = waiting.filter((each) => each.id !== id)

        return Promise.resolve()
      },
    })

    await mountSite('/konflikte', { server })

    await waitFor(() => {
      expect(screen.getAllByText(handedOnWords.handedOn)).toHaveLength(2)
    })
    expect(screen.queryByText(handedOnWords.reason)).toBeNull()
    expect(screen.getByText(round.title)).toBeTruthy()
    // Nothing to choose, as there is no version of a field to keep.
    expect(screen.queryByText('performerUserId')).toBeNull()

    const [first] = screen.getAllByRole('button', { name: handedOnWords.noted })

    fireEvent.click(first as HTMLElement)

    await waitFor(() => {
      expect(closed).toEqual(['k-answer', 'k-signature'])
    })
  })

  it('is the same card when the device holds the round no more, since the foundation 0.11.0 (#662)', async () => {
    const missing = (part: Partial<Omit<SyncConflict, 'id'>> & { readonly id: string }) =>
      conflict({ reason: 'record_missing', fields: ['activityId'], ...part })
    const waiting = [
      missing({ id: 'k-answer', wanted: { activityId: 'ac-round', fieldKey: 'seal_intact' } }),
      missing({
        id: 'k-signature',
        entity: 'activity_signatures',
        recordId: 'as-1',
        wanted: { activityId: 'ac-round', role: 'signer' },
      }),
      missing({
        id: 'k-round',
        entity: 'activities',
        recordId: 'ac-round',
        fields: [],
        wanted: { remark: 'Tür klemmt' },
      }),
      // The signature of an inspection the device holds no more: the same
      // card, which names no round where it does not know the kind.
      missing({
        id: 'k-inspection',
        entity: 'activity_signatures',
        recordId: 'as-2',
        wanted: { activityId: 'ac-gone', role: 'signer' },
      }),
      // The results of its duties, which never name the inspection (#731): one
      // card for them, not one for each duty. The second was sent before and
      // changed since, which the server lists without a field and a value.
      missing({
        id: 'k-result',
        entity: 'activity_duties',
        recordId: 'ad-1',
        wanted: { result: 'without_defects' },
      }),
      missing({
        id: 'k-result-2',
        entity: 'activity_duties',
        recordId: 'ad-2',
        fields: [],
        wanted: {},
      }),
      // An answer removed of a round another person has now, which names no
      // round either: not on the card of the results, which nobody gave away
      // for certain.
      conflict({ id: 'k-given', recordId: 'aa-5' }),
      // A defect missing its record is no activity: the card of the foundation.
      missing({ id: 'k-defect', entity: 'defects', recordId: 'df-1', fields: [], wanted: {} }),
      // Nor an answer already sent and removed, which names no activity.
      missing({ id: 'k-removed', recordId: 'aa-4', wanted: {} }),
      // Nor is an answer missing for another field than its round.
      missing({
        id: 'k-field',
        recordId: 'aa-3',
        fields: ['remark'],
        wanted: { activityId: 'ac-x' },
      }),
    ]
    const server = Object.assign(schoolServer(), {
      conflicts: () => Promise.resolve(waiting),
    })

    await mountSite('/konflikte', { server })

    // One card for the round, with all three that came back of it, one for the
    // inspection and one for the results, under the words for an activity the
    // device holds no more. That of the results may stand for several.
    await waitFor(() => {
      expect(screen.getAllByText(handedOnWords.reason)).toHaveLength(2)
    })
    expect(screen.getAllByText(handedOnWords.unnamed)).toHaveLength(1)
    expect(screen.getAllByText(handedOnWords.handedOn)).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: handedOnWords.noted })).toHaveLength(4)
    // Neither activity is on the device any more: no kind and no title it
    // does not know.
    expect(screen.getAllByText(handedOnWords.title)).toHaveLength(4)
    // The card of the foundation is left for the defect, and for no result.
    expect(screen.getAllByText('Nicht mehr sichtbar')).toHaveLength(1)
    expect(screen.queryByText(signatureDecisionWords.gone)).toBeNull()
  })
})

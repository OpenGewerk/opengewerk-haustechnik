import type { SyncConflict } from '@opengewerk/haustechnik-domain'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { afterEachSiteTest, mountSite, schoolServer } from '../site/test-site.js'
import { signatureDecisionWords } from './signature-decision.js'

/**
 * A signature the server did not take (#108): the card says why, by the
 * answer of the server.
 */

afterEach(afterEachSiteTest)

const at = new Date('2026-10-22T07:30:00Z')

function signature(id: string, part: Partial<SyncConflict>): SyncConflict {
  return {
    id,
    tenantId: 't-nord',
    operationId: `op-${id}`,
    entity: 'activity_signatures',
    recordId: `as-${id}`,
    reason: 'changed_elsewhere',
    fields: [],
    wanted: { activityId: `ac-${id}`, role: 'signer' },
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

describe('a signature the server did not take (#108)', () => {
  it.each([
    ['an order another person finishes now (#665)', { fields: ['activityId'] }, 'person'],
    [
      'an activity that is a part of a collective activity now (#666)',
      { fields: ['collectiveId'] },
      'collective',
    ],
    ['a signature out of its turn', { fields: ['role'] }, 'twice'],
    ['a page that changed', { fields: ['pageFingerprint'] }, 'changed'],
    [
      'an activity emptied after its retention',
      { reason: 'record_missing', fields: [], wanted: {} },
      'gone',
    ],
  ] as const)('says why for %s', async (_case, part, words) => {
    const server = Object.assign(schoolServer(), {
      conflicts: () => Promise.resolve([signature('one', part as Partial<SyncConflict>)]),
    })

    await mountSite('/konflikte', { server })

    await waitFor(() => {
      expect(screen.getByText(signatureDecisionWords[words])).toBeTruthy()
    })
  })
})

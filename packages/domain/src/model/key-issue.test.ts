import { describe, expect, it } from 'vitest'

import {
  keyIssueOverdue,
  keyIssueProblems,
  keyIssueSignedProblem,
  keyReceiptKeptUntil,
  keyReturnProblems,
} from './key-issue.js'

/**
 * The rules of a copy of a key handed out and taken back (#656): to whom,
 * the name in block letters, the day to bring it back, the drawing; a return
 * with a signature or a loss with a reason; and the three years a receipt
 * stays from the end of the year it ended.
 */

const drawing = 'M10,10L20,20'
const firm = {
  recipientKind: 'contractor',
  contractorId: 'f-1',
  personName: 'Marco Petri',
  dueOn: null,
  path: drawing,
}

describe('a copy handed out', () => {
  it('goes to a person of the operator or a firm, and to the one it names', () => {
    expect(keyIssueProblems(firm, '2026-12-12')).toEqual({})
    expect(keyIssueProblems({ ...firm, recipientKind: 'neighbour' }, '2026-12-12')).toHaveProperty(
      'recipientKind',
    )
    expect(keyIssueProblems({ ...firm, contractorId: undefined }, '2026-12-12')).toEqual({
      contractorId: 'Welche Fremdfirma bekommt das Exemplar?',
    })
    expect(
      keyIssueProblems({ ...firm, recipientKind: 'staff', contractorId: undefined }, '2026-12-12'),
    ).toEqual({ recipientUserId: 'Welche Person bekommt das Exemplar?' })
  })

  it('names who takes it and carries the drawing', () => {
    expect(keyIssueProblems({ ...firm, personName: '  ' }, '2026-12-12')).toHaveProperty(
      'personName',
    )
    expect(keyIssueProblems({ ...firm, path: null }, '2026-12-12')).toHaveProperty('path')
    expect(keyIssueProblems({ ...firm, path: 'irgendwas' }, '2026-12-12')).toHaveProperty('path')
  })

  it('comes back on a day not before the day it went out, if it has one', () => {
    expect(keyIssueProblems({ ...firm, dueOn: '2026-12-12' }, '2026-12-12')).toEqual({})
    expect(keyIssueProblems({ ...firm, dueOn: '2026-12-11' }, '2026-12-12')).toEqual({
      dueOn: 'Der Tag der Rückgabe liegt nicht vor heute.',
    })
    expect(keyIssueProblems({ ...firm, dueOn: '12.12.2026' }, '2026-12-12')).toHaveProperty('dueOn')
  })

  it('is overdue once its day has passed and it is not back', () => {
    expect(keyIssueOverdue({ dueOn: '2026-12-11' }, false, '2026-12-12')).toBe(true)
    expect(keyIssueOverdue({ dueOn: '2026-12-12' }, false, '2026-12-12')).toBe(false)
    expect(keyIssueOverdue({ dueOn: '2026-12-11' }, true, '2026-12-12')).toBe(false)
    expect(keyIssueOverdue({ dueOn: null }, false, '2026-12-12')).toBe(false)
  })
})

describe('the moment a copy was signed for on a device', () => {
  const now = new Date('2026-12-12T12:00:00.000Z')

  it('is taken up to ten minutes ahead and thirty days back, as text or as a moment', () => {
    expect(keyIssueSignedProblem('2026-12-12T12:09:00.000Z', now)).toBeNull()
    expect(keyIssueSignedProblem(new Date('2026-11-13T12:00:01.000Z'), now)).toBeNull()
  })

  it('is refused further ahead, further back or missing', () => {
    expect(keyIssueSignedProblem('2026-12-12T12:11:00.000Z', now)).toContain('Zukunft')
    expect(keyIssueSignedProblem('2026-11-12T11:59:00.000Z', now)).toContain('dreißig Tage')
    expect(keyIssueSignedProblem(null, now)).toContain('fehlt')
  })
})

describe('the end of a handing out', () => {
  it('is a return with a signature or a loss with a reason, not in the future', () => {
    expect(
      keyReturnProblems({ kind: 'returned', endedOn: '2026-12-12', path: drawing }, '2026-12-12'),
    ).toEqual({})
    expect(
      keyReturnProblems({ kind: 'returned', endedOn: '2026-12-12' }, '2026-12-12'),
    ).toHaveProperty('path')
    expect(keyReturnProblems({ kind: 'lost', endedOn: '2026-12-12' }, '2026-12-12')).toHaveProperty(
      'lostReason',
    )
    expect(
      keyReturnProblems({ kind: 'lost', endedOn: '2026-12-13', lostReason: 'Weg' }, '2026-12-12'),
    ).toEqual({ endedOn: 'Der Tag liegt nicht in der Zukunft.' })
  })

  it('keeps its receipt three years from the end of the year it ended, and an open one for good', () => {
    expect(keyReceiptKeptUntil('2026-01-15')).toBe('2029-12-31')
    expect(keyReceiptKeptUntil('2026-12-31')).toBe('2029-12-31')
    expect(keyReceiptKeptUntil(null)).toBeNull()
  })
})

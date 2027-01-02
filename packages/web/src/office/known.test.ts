import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { RouteAnswer } from '../sync/made-at.js'
import { useKnown } from './known.js'

/** What a form knows of what stands at the server after answers that got lost (#774). */

const no: RouteAnswer = { outcome: 'refused', fields: [], reason: 'record_is_fixed' }
const lost: RouteAnswer = { outcome: 'refused', fields: [], reason: 'online_only', unsure: true }

afterEach(cleanup)

/** A form with one field that starts with "a", and what it sends of it one after the other. */
function form() {
  const { result } = renderHook(() => useKnown())
  const send = (day: string, answer: RouteAnswer, meanwhile: string) => {
    let knows = false

    act(() => {
      knows =
        result.current.doubt(answer, { day: 'a' }, { day }, { day })({ day: meanwhile }).day ===
        meanwhile
    })

    return knows
  }

  return { send, knows: (day: string) => result.current.known({ day }).day === day, result }
}

describe('what a form knows after answers that got lost', () => {
  it('takes nothing sent before the last one for what came of it, and only that one as settled', () => {
    const { send, knows } = form()

    send('b', lost, 'a')
    send('c', lost, 'a')
    send('d', lost, 'a')
    expect(['a', 'b', 'c', 'd', 'x'].filter(knows)).toEqual(['d', 'x'])
  })

  it('says so at once after the answer, for a page that is read right behind it', () => {
    const { send } = form()

    expect(send('b', lost, 'a')).toBe(false)
    expect(send('c', lost, 'b')).toBe(false)
    expect(send('d', no, 'b')).toBe(false)
    expect(send('d', no, 'c')).toBe(true)
    expect(send('a', { outcome: 'queued', id: 'r-1' }, 'a')).toBe(true)
  })

  it('has one in doubt also where the last one set it back to what stood there', () => {
    const { send, knows } = form()

    send('b', lost, 'a')
    send('a', lost, 'a')
    expect(knows('a')).toBe(false)
  })

  it('forgets the doubt with what was read as settled, and with it that of its group', () => {
    const { result } = renderHook(() => useKnown())

    act(() => {
      const was = { who: 'a', by: 'own', day: '1' }
      const now = { who: 'b', by: 'own', day: '2' }

      result.current.doubt(lost, was, now, now)
    })
    act(() => {
      expect(result.current.seen({ who: 'a', by: 'own', day: '1' }, ['who', 'by'])).toEqual([])
      expect(result.current.seen({ who: 'b', by: 'own', day: '1' }, ['who', 'by'])).toContain('by')
    })

    const back = { who: 'a', by: 'own', day: '1' }
    const known = result.current.known(back)

    expect([known.who, known.by]).toEqual(['a', 'own'])
    expect(known.day).not.toBe('1')
  })
})

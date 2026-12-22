import { ServiceUnavailableException } from '@nestjs/common'
import { describe, expect, it } from 'vitest'

import {
  inTurn,
  turnAtOnce,
  turnDidNotCome,
  turnInsideATurn,
  waitingForTheirTurn,
} from './turns.js'

// The changes of a tenant one after the other, in the order they came (#739),
// without anything of the database: who waits here has no connection yet.

/** Work that is under way until somebody ends it. */
function underWay() {
  let end = (): void => undefined
  const over = new Promise<void>((resolve) => {
    end = resolve
  })

  return { over, end }
}

/** Lets everything run that has nothing left to wait for. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 10))

describe('the turns of a tenant', () => {
  it('come one after the other, in the order somebody asked for them', async () => {
    const first = underWay()
    const seen: string[] = []
    const turn = (name: string, until: Promise<void> = Promise.resolve()) =>
      inTurn('north', async () => {
        seen.push(`${name} begins`)
        await until
        seen.push(`${name} ends`)

        return name
      })
    const all = [turn('one', first.over), turn('two'), turn('three')]

    await settled()
    expect(seen).toEqual(['one begins'])
    expect(waitingForTheirTurn()).toBe(2)
    first.end()
    expect(await Promise.all(all)).toEqual(['one', 'two', 'three'])
    expect(seen).toEqual([
      'one begins',
      'one ends',
      'two begins',
      'two ends',
      'three begins',
      'three ends',
    ])
    expect(waitingForTheirTurn()).toBe(0)
  })

  it('of one tenant wait for nobody of another', async () => {
    const north = underWay()
    const held = inTurn('north', () => north.over)

    expect(await inTurn('south', () => Promise.resolve('answered'))).toBe('answered')
    north.end()
    await held
  })

  it('go on after work that failed', async () => {
    const failing = inTurn('north', () => Promise.reject(new Error('refused')))
    const next = inTurn('north', () => Promise.resolve('answered'))

    await expect(failing).rejects.toThrow('refused')
    expect(await next).toBe('answered')
  })

  it('are given up after a while with a sentence, and nothing was done', async () => {
    const first = underWay()
    const held = inTurn('north', () => first.over)
    let ran = false
    const second = inTurn(
      'north',
      () => {
        ran = true

        return Promise.resolve()
      },
      { longest: 20 },
    )

    await expect(second).rejects.toBeInstanceOf(ServiceUnavailableException)
    await expect(second).rejects.toThrow(turnDidNotCome)
    first.end()
    await held
    await settled()
    expect(ran).toBe(false)
    expect(waitingForTheirTurn()).toBe(0)
  })

  it('are kept by those before for whoever stands behind somebody that gave up', async () => {
    const first = underWay()
    const seen: string[] = []
    const held = inTurn('north', async () => {
      await first.over
      seen.push('the first ends')
    })
    const second = inTurn('north', () => Promise.resolve(), { longest: 20 })
    const third = inTurn('north', () => {
      seen.push('the third begins')

      return Promise.resolve()
    })

    await expect(second).rejects.toThrow(turnDidNotCome)
    await settled()
    expect(seen).toEqual([])
    first.end()
    await Promise.all([held, third])
    expect(seen).toEqual(['the first ends', 'the third begins'])
  })

  it('are taken at once only where nobody has one, and others wait for its end', async () => {
    const leave = turnAtOnce('north')
    const seen: string[] = []

    expect(leave).not.toBeNull()
    expect(turnAtOnce('north')).toBeNull()

    const next = inTurn('north', () => {
      seen.push('the next begins')

      return Promise.resolve()
    })

    await settled()
    expect(seen).toEqual([])
    leave?.()
    await next
    expect(seen).toEqual(['the next begins'])
    await settled()
    // Free again, and for whoever takes it.
    turnAtOnce('north')?.()
    expect(await inTurn('north', () => Promise.resolve('answered'))).toBe('answered')
  })

  it('are refused at once to whoever has one, of the same tenant and of another', async () => {
    for (const other of ['north', 'south']) {
      await expect(
        inTurn('north', () => inTurn(other, () => Promise.resolve('never'), { longest: 20 })),
      ).rejects.toThrow(turnInsideATurn)
    }

    // The line goes on.
    expect(await inTurn('north', () => Promise.resolve('answered'))).toBe('answered')
  })

  it('are there for what a turn left running, once it is over', async () => {
    const first = underWay()
    let later: Promise<string> = Promise.resolve('')

    await inTurn('north', () => {
      later = first.over.then(() => inTurn('north', () => Promise.resolve('answered')))

      return Promise.resolve()
    })
    first.end()
    expect(await later).toBe('answered')
  })
})

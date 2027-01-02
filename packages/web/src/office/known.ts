import { isRefusedForGood } from '@opengewerk/platform-web/sync'
import { useState } from 'react'

import { sameValue } from '../app/changed-fields.js'
import type { RouteAnswer } from '../sync/made-at.js'

/** Stands for what nobody knows: no value of a form is the same. */
const inDoubt = { inDoubt: true } as const

/** A field whose answer got lost, by what may still stand there on the way to what was sent last. */
interface Asked {
  /** What stood there, and what was sent for it before the last time. */
  readonly earlier: readonly unknown[]
  /** What was sent last, nothing where the form no longer says the field. */
  readonly last: readonly unknown[]
}

type Doubts = ReadonlyMap<string, Asked>

/** What stands there, with what is in doubt in place of a value that settles nothing. */
function knownOf<Was extends object>(
  asked: Doubts,
  was: Was,
): Readonly<Record<keyof Was, unknown>> {
  return Object.fromEntries(
    Object.entries(was).map(([field, value]) => [
      field,
      asked.get(field)?.earlier.some((each) => sameValue(each, value)) === true
        ? inDoubt
        : (value as unknown),
    ]),
  ) as Record<keyof Was, unknown>
}

/**
 * What a form that sends only what was changed in it knows of what stands at
 * the server (#767, #774).
 *
 * A change whose answer got lost may have come through all the same. A field it
 * asked for goes out again, also where it was set back to what stood there
 * before: left out, the server would keep what nobody wants any more, and the
 * form would close as if it had been saved.
 *
 * `doubt` takes the answer to a change, what stood there, what the form said and
 * what of it was sent; `doubtAfter` takes what was thrown instead, where a form
 * asks the server itself. `known` gives what stood there, with what is in doubt
 * in place of such a field, until something else is read of it. What was sent before
 * the last time is nothing else: the last one may still be on its way. A change that
 * was answered ends the doubt about what it sent, which `sure` says for a form
 * that stays open and asks the server itself. One that stays open while its page is
 * read again says with `seen` what stands there as it is drawn: what was read as
 * something else is not in doubt again where the old value comes back later. Fields that
 * go out `together` came through together, also those that read the same. It gives the
 * fields that are in doubt no more.
 */
export function useKnown() {
  const [asked, setAsked] = useState<Doubts>(new Map())

  const without = (before: Doubts, sent: object): Doubts =>
    new Map([...before].filter(([field]) => !(field in sent)))

  const sure = (sent: object) => {
    // Nothing in doubt is nothing to set: a form would be drawn again for it.
    if ([...asked.keys()].some((field) => field in sent)) {
      setAsked((before) => without(before, sent))
    }
  }

  const seen = (now: object, together: readonly string[] = []): readonly string[] => {
    const read = Object.entries(knownOf(asked, now))
      .filter(([field, value]) => asked.has(field) && value !== inDoubt)
      .map(([field]) => field)
    const other = read.some((field) => together.includes(field)) ? [...read, ...together] : read

    if (other.length > 0) {
      setAsked((before) => new Map([...before].filter(([field]) => !other.includes(field))))
    }

    return other
  }

  const asking = (before: Doubts, was: object, now: object, sent: object): Doubts =>
    new Map([
      ...before,
      // One the form no longer says went with what was sent in its place, as the
      // interval in months does where it is sent in days.
      ...Object.entries(was)
        .filter(([field]) => field in sent || !(field in now))
        .map(([field, stood]): [string, Asked] => {
          const already = before.get(field)

          return [
            field,
            {
              earlier: [...(already?.earlier ?? []), ...(already?.last ?? []), stood],
              last: field in now ? [now[field as keyof typeof now]] : [],
            },
          ]
        }),
    ])

  const ask = (was: object, now: object, sent: object) => {
    setAsked((before) => asking(before, was, now, sent))
  }

  return {
    known: <Was extends object>(was: Was) => knownOf(asked, was),
    /** Gives what is known after that answer, for a form that reads its page right behind it. */
    doubt: (answer: RouteAnswer, was: object, now: object, sent: object) => {
      let after = asked

      if (answer.outcome !== 'refused') {
        sure(sent)
        after = without(asked, sent)
      } else if (answer.unsure === true) {
        ask(was, now, sent)
        after = asking(asked, was, now, sent)
      }

      return <Read extends object>(read: Read) => knownOf(after, read)
    },
    doubtAfter: (error: unknown, was: object, now: object, sent: object) => {
      if (!isRefusedForGood(error)) {
        ask(was, now, sent)
      }
    },
    sure,
    seen,
  }
}

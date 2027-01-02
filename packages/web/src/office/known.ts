import { isRefusedForGood } from '@opengewerk/platform-web/sync'
import { useState } from 'react'

import { sameValue } from '../app/changed-fields.js'
import type { RouteAnswer } from '../sync/made-at.js'

/** Stands for what nobody knows: no value of a form is the same. */
const inDoubt = { inDoubt: true } as const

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
 * in place of such a field, until something else is read of it. A change that
 * was answered ends the doubt about what it sent, which `sure` says for a form
 * that stays open and asks the server itself. One that stays open while its page is
 * read again says with `seen` what stands there as it is drawn: what was read as
 * something else is not in doubt again where the old value comes back later. Fields that
 * go out `together` came through together, also those that read the same. It gives the
 * fields that are in doubt no more.
 */
export function useKnown() {
  const [asked, setAsked] = useState<ReadonlyMap<string, unknown>>(new Map())

  const sure = (sent: object) => {
    // Nothing in doubt is nothing to set: a form would be drawn again for it.
    if ([...asked.keys()].some((field) => field in sent)) {
      setAsked((before) => new Map([...before].filter(([field]) => !(field in sent))))
    }
  }

  const seen = (now: object, together: readonly string[] = []): readonly string[] => {
    const read = Object.entries(now)
      .filter(([field, value]) => asked.has(field) && !sameValue(asked.get(field), value))
      .map(([field]) => field)
    const other = read.some((field) => together.includes(field)) ? [...read, ...together] : read

    if (other.length > 0) {
      setAsked((before) => new Map([...before].filter(([field]) => !other.includes(field))))
    }

    return other
  }

  const ask = (was: object, now: object, sent: object) => {
    setAsked(
      (before) =>
        new Map([
          ...before,
          // One the form no longer says went with what was sent in its place, as the
          // interval in months does where it is sent in days.
          ...Object.entries(was).filter(([field]) => field in sent || !(field in now)),
        ]),
    )
  }

  return {
    known: <Was extends object>(was: Was): Readonly<Record<keyof Was, unknown>> =>
      Object.fromEntries(
        Object.entries(was).map(([field, value]) => [
          field,
          asked.has(field) && sameValue(asked.get(field), value) ? inDoubt : (value as unknown),
        ]),
      ) as Record<keyof Was, unknown>,
    doubt: (answer: RouteAnswer, was: object, now: object, sent: object) => {
      if (answer.outcome !== 'refused') {
        sure(sent)
      } else if (answer.unsure === true) {
        ask(was, now, sent)
      }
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

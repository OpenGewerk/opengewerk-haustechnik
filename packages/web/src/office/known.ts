import { useState } from 'react'

import type { RouteAnswer } from '../sync/made-at.js'

/** Stands for what nobody knows: no value of a form is the same. */
const inDoubt = { inDoubt: true } as const

/**
 * What a form that sends only what was changed in it knows of what stands at
 * the server (#767).
 *
 * A change whose answer got lost may have come through all the same. A field it
 * asked for goes out again, also where it was set back to what stood there
 * before: left out, the server would keep what nobody wants any more, and the
 * form would close as if it had been saved.
 *
 * `doubt` takes the answer to a change, what stood there, what the form said and
 * what of it was sent. `known` gives what stood there, with what is in doubt in
 * place of such a field, until something else is read of it.
 */
export function useKnown() {
  const [asked, setAsked] = useState<ReadonlyMap<string, unknown>>(new Map())

  return {
    known: <Was extends object>(was: Was): Readonly<Record<keyof Was, unknown>> =>
      Object.fromEntries(
        Object.entries(was).map(([field, value]) => [
          field,
          asked.has(field) && asked.get(field) === value ? inDoubt : (value as unknown),
        ]),
      ) as Record<keyof Was, unknown>,
    doubt: (answer: RouteAnswer, was: object, now: object, sent: object) => {
      if (answer.outcome !== 'refused' || answer.unsure !== true) {
        return
      }

      setAsked(
        (before) =>
          new Map([
            ...before,
            // One the form no longer says went with what was sent in its place, as the
            // interval in months does where it is sent in days.
            ...Object.entries(was).filter(([field]) => field in sent || !(field in now)),
          ]),
      )
    },
  }
}

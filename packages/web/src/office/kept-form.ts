import { readAnew, useFollowingDraft } from '@opengewerk/platform-web/session'
import { refusalFor } from '@opengewerk/platform-web/sync'
import { type QueryKey, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import type { RouteAnswer } from '../sync/made-at.js'

/**
 * A form that stays open over what it changes, such as a page of the settings,
 * while an open page reads anew what others change (#767): what nobody touched
 * here follows, and what was typed stays. `stands` is the draft as the server
 * holds it, and may be a new object each time.
 *
 * `keep` asks the route and takes `now`, what the server makes of the draft,
 * for what stands there, until what is asked under `own` is read anew. What
 * the change touches `beside` it is read anew as well. It says whether the
 * change was taken.
 *
 * `held` is what the server holds as far as this knows: after a save what came
 * of it, also while the reading after it is on its way or failed. `same` is for
 * a button that takes a change: whether these fields say just that. Once the
 * answer to a save got lost nobody knows what the server holds, and until the
 * next one is taken none says the same.
 *
 * `saved` holds from then on until something else is typed or read, or sent
 * again: beside a value somebody else has set since, it would be said of theirs,
 * and beside a refusal of what was refused.
 */
export function useKeptForm<Draft extends object>(
  stands: Draft,
  own: QueryKey,
  ...beside: readonly QueryKey[]
) {
  const queries = useQueryClient()
  const [draft, setDraft, kept, saved, lost] = useFollowingDraft(stands)
  const [trouble, setTrouble] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [answer, setAnswer] = useState<Draft | null>(null)
  const [unsure, setUnsure] = useState(false)
  const held = answer ?? stands

  return {
    draft,
    held,
    same: (fields: Partial<Draft>): boolean =>
      !unsure &&
      (Object.keys(fields) as (keyof Draft)[]).every((field) => fields[field] === held[field]),
    saved: saved && !working && trouble === null,
    trouble,
    setTrouble,
    working,
    set: (fields: Partial<Draft>) => {
      setDraft((before) => ({ ...before, ...fields }))
      setTrouble(null)
    },
    keep: async (ask: () => Promise<RouteAnswer>, now: Draft): Promise<boolean> => {
      setWorking(true)
      setTrouble(null)

      try {
        const result = await ask()

        if (result.outcome === 'refused') {
          setTrouble(refusalFor(result))

          if (result.unsure === true) {
            lost(new Error('The change may have come through.'), draft)
            setUnsure(true)
          }

          return false
        }

        const read = kept(draft, now)

        setAnswer(now)
        setUnsure(false)

        // Not waited for: the form shows what was saved and can be typed in.
        void readAnew(queries, own, ...beside).then(() => {
          read()
          setAnswer((current) => (current === now ? null : current))
        })

        return true
      } finally {
        setWorking(false)
      }
    },
  }
}

import type { RecordState } from '@opengewerk/haustechnik-domain'
import { Button, Panel } from '@opengewerk/platform-web'
import { useRight } from '@opengewerk/platform-web/session'
import { SiteText, SiteTrouble } from '@opengewerk/platform-web/site'
import { maybeText, refusalFor, text, useRecords, useSync } from '@opengewerk/platform-web/sync'
import { Eye, KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'

export const sitePlaceAccessWords = {
  title: 'Zugänge',
  show: 'Code zeigen',
  shown: (at: string) => `Aufgedeckt um ${at}, steht im Protokoll. Verschwindet in 60 Sekunden.`,
  notHere:
    'Der Code steht auf diesem Gerät nur, solange Sie hier einen offenen Rundgang, Auftrag oder Vorgang haben.',
  unreadable:
    'Der Code lässt sich nicht öffnen, weil sich der Schlüssel der Instanz geändert hat. Das Büro setzt ihn neu.',
  notKept:
    'Das Aufdecken ließ sich auf diesem Gerät nicht festhalten, deshalb bleibt der Code verborgen. Bitte noch einmal versuchen.',
}

/** The time of the clock, as the card says when a code was shown. */
function clock(at: Date): string {
  return at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
}

/**
 * The ways into a property and its rooms on site (#654), as `accesses_site`
 * of the boards draws them: what each opens and its hint, and "Code zeigen"
 * where the device holds the code, which it does only while its person has
 * open work there (decided on 11.12.2026), then also without a network. A
 * code stands for a minute; that it was shown goes through the outbox and
 * reaches the log with the next exchange. Nothing stands here without the
 * right to see the codes, nor where there is no way in.
 */
export function SitePlaceAccesses({ propertyId }: { readonly propertyId: string }) {
  const reads = useRight('code.reveal')
  const client = useSync()
  const rooms = useRecords('rooms')
  const accesses = useRecords('place_accesses').filter(
    (each) => each['propertyId'] === propertyId && each['deletedAt'] === null,
  )
  // The code shown, with the moment it was set that the trace names: a code
  // changed meanwhile is not the one that was shown, and asks anew.
  const [shown, setShown] = useState<{
    readonly id: string
    readonly valueSetAt: unknown
    readonly at: Date
  } | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)

  // The code shown is still the one the device holds: one taken off the
  // device, or changed, ends the showing, and holding it again asks anew.
  const stillHeld =
    shown !== null &&
    accesses.some(
      (each) =>
        String(each.id) === shown.id &&
        maybeText(each, 'value') !== null &&
        (each['valueSetAt'] ?? null) === shown.valueSetAt,
    )

  // Set while rendering, as React has it for what follows from the render
  // before: the showing ends at once, before anything is drawn with it.
  if (shown !== null && !stillHeld) {
    setShown(null)
  }

  // A code stands for a minute, then goes from the screen.
  useEffect(() => {
    if (shown === null) {
      return undefined
    }

    const timer = window.setTimeout(() => {
      setShown(null)
    }, 60_000)

    return () => {
      window.clearTimeout(timer)
    }
  }, [shown])

  if (!reads || accesses.length === 0) {
    return null
  }

  async function show(access: RecordState) {
    setTrouble(null)

    const valueSetAt = access['valueSetAt'] ?? null
    let made: Awaited<ReturnType<typeof client.create>>

    // The code shows only once the showing stands in the outbox of the device.
    try {
      made = await client.create('place_access_reveals', {
        accessId: access.id,
        revealedAt: new Date().toISOString(),
        valueSetAt,
      })
    } catch {
      setTrouble(sitePlaceAccessWords.notKept)

      return
    }

    if (made.outcome === 'refused') {
      setTrouble(refusalFor(made))

      return
    }

    setShown({ id: String(access.id), valueSetAt, at: new Date() })
  }

  return (
    <Panel title={sitePlaceAccessWords.title}>
      <ul aria-label={sitePlaceAccessWords.title} className="flex flex-col gap-3.5">
        {accesses.map((access) => {
          const value = maybeText(access, 'value')
          const room = rooms.find((each) => each.id === access['roomId'])
          const under = [room ? maybeText(room, 'name') : null, maybeText(access, 'hint')].filter(
            (part) => part !== null,
          )

          return (
            <li key={String(access.id)} className="flex flex-col gap-2">
              <div className="flex items-start gap-3">
                <KeyRound size={20} aria-hidden className="mt-[3px] shrink-0 text-ink-muted" />
                <div>
                  <div className="text-[17px] font-semibold">{text(access, 'designation')}</div>
                  {/* The room it opens, as the office names it, and its hint. */}
                  {under.length === 0 ? null : (
                    <div className="mt-0.5 text-[15px] text-ink-muted">{under.join(', ')}</div>
                  )}
                </div>
              </div>
              {access['valueState'] === 'unreadable' ? (
                <SiteText muted>{sitePlaceAccessWords.unreadable}</SiteText>
              ) : access['valueState'] !== 'readable' ? null : value === null ? (
                <SiteText muted>{sitePlaceAccessWords.notHere}</SiteText>
              ) : shown?.id === String(access.id) &&
                shown.valueSetAt === (access['valueSetAt'] ?? null) ? (
                <div className="flex flex-col gap-1.5 rounded-lg bg-sunken px-3.5 py-3">
                  <span className="font-mono text-[32px] font-bold tracking-[6px]">{value}</span>
                  <span className="text-[14px] text-ink-muted">
                    {sitePlaceAccessWords.shown(clock(shown.at))}
                  </span>
                </div>
              ) : (
                <Button
                  wide
                  height={48}
                  icon={Eye}
                  onClick={() => {
                    void show(access)
                  }}
                >
                  {sitePlaceAccessWords.show}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {trouble ? <SiteTrouble>{trouble}</SiteTrouble> : null}
    </Panel>
  )
}

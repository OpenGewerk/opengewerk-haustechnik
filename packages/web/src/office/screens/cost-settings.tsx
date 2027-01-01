import { costGroupName, type CostSettings, costTrades } from '@opengewerk/haustechnik-domain'
import { Button, Cell, Column, Field, Panel, TablePanel } from '@opengewerk/platform-web'
import { centsAsInput, parseEuros, today } from '@opengewerk/platform-web/format'
import { SettingsPage, SettingsText } from '@opengewerk/platform-web/office'
import { useRight } from '@opengewerk/platform-web/session'
import { request, RequestRefused, useSync } from '@opengewerk/platform-web/sync'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { useId, useMemo, useState } from 'react'

import { askAt } from '../../sync/made-at.js'
import { useKeptForm } from '../kept-form.js'
import { useCatalogue } from '../../sync/catalogue.js'
import { costsKey } from '../costs.js'

export const costSettingWords = {
  title: 'Kosten',
  what: 'Kosten je Gebäude, Anlage und Gewerk, eigene gegen fremde Leistung. Keine Rechnungen, keine Buchhaltung.',
  card: 'Kostensicht',
  switch: 'Kostensicht einschalten',
  switchHint:
    'Ausgeschaltet zeigt die Anwendung keine Kosten und keine Einstellung dazu außer diesem Schalter.',
  standard: 'Standardsatz',
  perHour: '€/Std.',
  sources:
    'Materialpreise kommen aus dem Preis der Artikel im Lager. Fremde Leistung aus dem Betrag am Auftrag einer Fremdfirma und aus der Pauschale eines Vertrags, gleichmäßig verteilt auf die Monate seiner Laufzeit und seine Anlagen.',
  trades: 'Stundensatz je Gewerk',
  tradesNote:
    'Leer gilt der Standard. Einen Satz je Rolle oder Person gibt es nicht: die Stunden zählen je Auftrag und Ort, nie je Person.',
  asStandard: 'wie der Standard',
  rate: 'Satz',
  noRate: 'Eingeschaltet braucht die Kostensicht einen Standardsatz.',
  notAnAmount: 'Ein Betrag in Euro, etwa 65,00.',
  save: 'Speichern',
  saved: 'Gespeichert.',
  loading: 'Wird geladen.',
  failed: 'Die Einstellungen ließen sich nicht laden. Sie kommen vom Server, mit Verbindung.',
} as const

const settingsKey = ['settings', 'costs'] as const

/**
 * "Einstellungen", "Kosten", the board "Kosten" (section 4.16 of the concept,
 * #660): the view of costs is switched off as shipped; switched on, a rate
 * per hour for all and one per trade where it differs. Never a rate per role
 * or per person: the hours count per work order and place.
 */
export function CostSettingsScreen() {
  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: () => request<CostSettings>('/settings/costs'),
    retry: (count, error) => !(error instanceof RequestRefused) && count < 2,
  })

  return (
    <SettingsPage active="costs" title={costSettingWords.title} sub={costSettingWords.what}>
      {settings.data === undefined ? (
        <SettingsText muted>
          {settings.isError ? costSettingWords.failed : costSettingWords.loading}
        </SettingsText>
      ) : (
        <CostForm held={settings.data} />
      )}
    </SettingsPage>
  )
}

/** A rate as it stands in its field, empty for none. */
function asInput(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '' : centsAsInput(cents)
}

/** The form as the settings fill it, a rate per trade beside the standard one. */
type CostDraft = { readonly on: boolean; readonly standard: string } & Readonly<
  Record<(typeof costTrades)[number], string>
>

function draftOf(held: CostSettings): CostDraft {
  return {
    on: held.enabled,
    standard: asInput(held.standardRateCents),
    ...(Object.fromEntries(
      costTrades.map((trade) => [trade, asInput(held.tradeRatesCents[trade])] as const),
    ) as Record<(typeof costTrades)[number], string>),
  }
}

function CostForm({ held }: { readonly held: CostSettings }) {
  const client = useSync()
  const queries = useQueryClient()
  const catalogue = useCatalogue()
  const changes = useRight('settings.write')
  const hintId = useId()
  const {
    draft,
    held: stands,
    same,
    set,
    saved,
    trouble,
    working,
    keep,
  } = useKeptForm(draftOf(held), settingsKey, costsKey)
  const { on, standard } = draft
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({})
  const kinds = useMemo(() => catalogue?.assetKinds(today()) ?? [], [catalogue])

  /** What the form sends, or what is wrong with it, one sentence per field. */
  function settingsOf():
    | { readonly settings: Partial<CostSettings> }
    | { readonly wrong: Readonly<Record<string, string>> } {
    if (!on) {
      // The switch alone: the server keeps the rates as they are, also one
      // somebody else saved meanwhile, for the day it is switched on again.
      return { settings: { enabled: false } }
    }

    const wrong: Record<string, string> = {}
    const standardCents = standard.trim() === '' ? null : parseEuros(standard)

    if (standard.trim() === '') {
      wrong['standard'] = costSettingWords.noRate
    } else if (standardCents === null || standardCents < 0) {
      wrong['standard'] = costSettingWords.notAnAmount
    }

    const tradeRatesCents: Partial<Record<(typeof costTrades)[number], number>> = {}

    for (const trade of costTrades) {
      const typed = draft[trade].trim()

      if (typed === '') {
        continue
      }

      const cents = parseEuros(typed)

      if (cents === null || cents < 0) {
        wrong[trade] = costSettingWords.notAnAmount
      } else {
        tradeRatesCents[trade] = cents
      }
    }

    return Object.keys(wrong).length > 0
      ? { wrong }
      : { settings: { enabled: true, standardRateCents: standardCents, tradeRatesCents } }
  }

  async function save() {
    const next = settingsOf()

    if ('wrong' in next) {
      setProblems(next.wrong)

      return
    }

    setProblems({})

    // Switched off, the rates stay as the server holds them, also those saved
    // here a moment ago, and what was typed beside the switch goes.
    const taken = await keep(
      () => askAt(client, 'PUT', '/settings/costs', 'costs', { ...next.settings }),
      next.settings.enabled ? draftOf({ ...held, ...next.settings }) : { ...stands, on: false },
    )

    if (taken) {
      // A view of costs read before holds the old rates, or none at all now.
      queries.removeQueries({ queryKey: ['reports'] })
    }
  }

  const button = changes ? (
    <div className="flex items-center gap-2">
      <Button type="submit" tone="primary" icon={Check} disabled={working || (!on && same({ on }))}>
        {costSettingWords.save}
      </Button>
      {saved ? <span className="text-[13px] text-done">{costSettingWords.saved}</span> : null}
    </div>
  ) : null

  return (
    <form
      noValidate
      className="flex flex-col gap-3.5"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Panel title={costSettingWords.card}>
        <div className="flex flex-col gap-3">
          <label className="flex items-start gap-[9px] text-[14px] leading-[1.4] max-lg:min-h-tap">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-copper-solid max-lg:size-5"
              checked={on}
              disabled={!changes || working}
              aria-describedby={hintId}
              onChange={(event) => {
                set({ on: event.target.checked })
              }}
            />
            <span>
              {costSettingWords.switch}
              <span id={hintId} className="block text-[13px] text-ink-muted">
                {costSettingWords.switchHint}
              </span>
            </span>
          </label>
          {on ? (
            <>
              <div className="w-[240px] max-sm:w-full">
                <Field
                  label={costSettingWords.standard}
                  value={standard}
                  numeric
                  inputMode="decimal"
                  unit={costSettingWords.perHour}
                  starred
                  disabled={!changes || working}
                  {...(problems['standard'] === undefined ? {} : { problem: problems['standard'] })}
                  onChange={(event) => {
                    set({ standard: event.target.value })
                  }}
                />
              </div>
              <p className="text-[12px] leading-[1.45] text-ink-muted">
                {costSettingWords.sources}
              </p>
            </>
          ) : null}
          {trouble === null ? null : (
            <p role="alert" className="text-[13px] font-semibold text-conflict">
              {trouble}
            </p>
          )}
          {on ? null : button}
        </div>
      </Panel>
      {on ? (
        <>
          <TablePanel
            title={costSettingWords.trades}
            caption="Der Stundensatz je Gewerk, leer für den Standardsatz"
            note={costSettingWords.tradesNote}
          >
            <thead>
              <tr>
                <Column className="w-[60px] min-w-[56px]">KG</Column>
                <Column className="min-w-[160px]">Gewerk</Column>
                <Column className="w-[240px] min-w-[200px]">{costSettingWords.rate}</Column>
              </tr>
            </thead>
            <tbody>
              {costTrades.map((trade) => {
                const name = costGroupName(trade, kinds) ?? `KG ${trade}`

                return (
                  <tr key={trade}>
                    <Cell>{trade}</Cell>
                    <Cell>{name}</Cell>
                    <Cell>
                      <Field
                        label={`${costSettingWords.rate} ${name}`}
                        hideLabel
                        value={draft[trade]}
                        numeric
                        inputMode="decimal"
                        unit={costSettingWords.perHour}
                        placeholder={costSettingWords.asStandard}
                        disabled={!changes || working}
                        {...(problems[trade] === undefined ? {} : { problem: problems[trade] })}
                        onChange={(event) => {
                          set({ [trade]: event.target.value })
                        }}
                      />
                    </Cell>
                  </tr>
                )
              })}
            </tbody>
          </TablePanel>
          {button}
        </>
      ) : null}
    </form>
  )
}

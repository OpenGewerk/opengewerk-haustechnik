import { centsFrom } from '@opengewerk/haustechnik-domain'
import { Button, Field } from '@opengewerk/platform-web'
import { centsAsInput, euros } from '@opengewerk/platform-web/format'
import { refusalFor, useSync } from '@opengewerk/platform-web/sync'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Pencil, X } from 'lucide-react'
import { useState } from 'react'

import { askAt } from '../sync/made-at.js'

export const contractorAmountWords = {
  label: 'Betrag',
  shown: (cents: number) => `${euros(cents)} netto, für die Kostensicht`,
  none: 'noch kein Betrag',
  enter: 'Betrag eintragen',
  change: 'Betrag ändern',
  field: 'Betrag der Fremdfirma',
  unit: '€ netto',
  hint: 'Eine Zahl für die Kostensicht, keine Rechnung. Leer nimmt den Betrag heraus.',
  save: 'Speichern',
  cancel: 'Abbrechen',
} as const

/**
 * The amount of the work of a contractor at a work order (#660), a figure for
 * the view of costs and no invoice. Whoever plans activities enters and
 * changes it, also after the work order is closed: the bill of a firm often
 * comes later.
 */
export function ContractorAmount({
  orderId,
  cents,
  plans,
  queryKey,
}: {
  readonly orderId: string
  readonly cents: number | null
  readonly plans: boolean
  /** The query of the page, asked again once the amount is kept. */
  readonly queryKey: readonly unknown[]
}) {
  const client = useSync()
  const queries = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [working, setWorking] = useState(false)

  async function save() {
    const amount = centsFrom(typed)

    if (typeof amount === 'string') {
      setProblem('Ein Betrag in Euro, etwa 1.240,00.')

      return
    }

    setWorking(true)
    setProblem(null)

    try {
      const result = await askAt(
        client,
        'PUT',
        `/work-orders/${orderId}/contractor-amount`,
        orderId,
        { contractorAmountCents: amount },
      )

      if (result.outcome === 'refused') {
        setProblem(refusalFor(result))

        return
      }

      await queries.invalidateQueries({ queryKey })
      // The view of costs counts the amount.
      await queries.invalidateQueries({ queryKey: ['reports'] })
      setEditing(false)
    } finally {
      setWorking(false)
    }
  }

  if (editing) {
    return (
      <form
        noValidate
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <div className="w-[240px] max-sm:w-full">
          <Field
            label={contractorAmountWords.field}
            value={typed}
            numeric
            inputMode="decimal"
            unit={contractorAmountWords.unit}
            hint={contractorAmountWords.hint}
            disabled={working}
            {...(problem === null ? {} : { problem })}
            onChange={(event) => {
              setTyped(event.target.value)
              setProblem(null)
            }}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" tone="primary" icon={Check} disabled={working}>
            {contractorAmountWords.save}
          </Button>
          <Button
            icon={X}
            disabled={working}
            onClick={() => {
              setEditing(false)
              setProblem(null)
            }}
          >
            {contractorAmountWords.cancel}
          </Button>
        </div>
      </form>
    )
  }

  return (
    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {cents === null ? (
        <span className="text-ink-faint">{contractorAmountWords.none}</span>
      ) : (
        contractorAmountWords.shown(cents)
      )}
      {plans ? (
        <Button
          size="small"
          icon={Pencil}
          onClick={() => {
            setTyped(cents === null ? '' : centsAsInput(cents))
            setEditing(true)
          }}
        >
          {cents === null ? contractorAmountWords.enter : contractorAmountWords.change}
        </Button>
      ) : null}
    </span>
  )
}

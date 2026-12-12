import {
  byNameIn,
  type KeyCopyEntry,
  keyIssueLimits,
  keyIssueProblems,
  type KeyPage,
  keyReturnProblems,
  type KeyReturnKind,
} from '@opengewerk/haustechnik-domain'
import {
  Button,
  Dialog,
  DialogActions,
  Field,
  SelectField,
  TextArea,
} from '@opengewerk/platform-web'
import { date, today } from '@opengewerk/platform-web/format'
import { FactList } from '@opengewerk/platform-web/office'
import { SignaturePad } from '@opengewerk/platform-web/site'
import { refusalFor, request, text, useRecords, useSync } from '@opengewerk/platform-web/sync'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'

import { askAt } from '../sync/made-at.js'
import { lockingSystemKey } from './key-addresses.js'

/**
 * Handing out a copy and taking it back in the office (#656), the boards
 * "Exemplar ausgeben, mit Unterschrift" and "Exemplar zurücknehmen oder
 * verloren": to a person of the operator or to a contractor with the name of
 * who takes it there, a day to bring it back if wanted, and the signature,
 * with a connection. A return or a loss is an entry of its own.
 */

export const keyIssueWords = {
  staff: 'Person des Betreibers',
  staffAbout: 'Aus den Zugängen',
  contractor: 'Fremdfirma',
  contractorAbout: 'Mit dem Namen der Person, die es dort entgegennimmt',
  dueHint: 'Leer, wenn es keinen Tag gibt.',
  frozen:
    'Mit der Unterschrift entsteht die Quittung als PDF mit der Signatur der Instanz; geändert oder gelöscht wird sie nicht.',
  returned: 'Zurückgegeben',
  returnedAbout: 'Mit der Unterschrift dessen, der es zurücknimmt',
  lost: 'Verloren',
  lostAbout: 'Mit dem Grund; das Exemplar bleibt stehen',
  closes:
    'Die Rückgabe schließt die Frist. Die Quittung der Ausgabe bleibt, wie sie ist, drei Jahre ab Ende dieses Jahres.',
  pad: 'Hier unterschreiben',
} as const

function Trouble({ children }: { readonly children: ReactNode }) {
  return children ? (
    <p role="alert" className="text-[13px] font-semibold text-conflict">
      {children}
    </p>
  ) : null
}

/** Two choices as the boards draw them: a box each with its line beneath. */
function Choice<Value extends string>({
  name,
  legend,
  value,
  options,
  onChange,
}: {
  readonly name: string
  readonly legend: string
  readonly value: Value
  readonly options: readonly {
    readonly value: Value
    readonly label: string
    readonly about: string
  }[]
  readonly onChange: (value: Value) => void
}) {
  return (
    <fieldset className="grid gap-2 sm:grid-cols-2">
      <legend className="sr-only">{legend}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className={`flex cursor-pointer items-start gap-2.5 rounded-[4px] border bg-surface px-3 py-2.5 ${
            value === option.value ? 'border-ink' : 'border-control'
          }`}
        >
          <input
            type="radio"
            name={name}
            checked={value === option.value}
            onChange={() => {
              onChange(option.value)
            }}
            className="mt-0.5"
          />
          <span className="text-[14px] font-medium">
            {option.label}
            <span className="block text-[13px] font-normal text-ink-muted">{option.about}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

/** Asks a route, says a refusal in the dialog, reads the keys again and closes on success. */
function useAsking(onDone: () => void) {
  const queries = useQueryClient()
  const [working, setWorking] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)

  async function ask(question: () => ReturnType<typeof askAt>) {
    setWorking(true)
    setTrouble(null)

    try {
      const result = await question()

      if (result.outcome === 'refused') {
        setTrouble(refusalFor(result))

        return
      }

      await queries.invalidateQueries({ queryKey: lockingSystemKey })
      onDone()
    } finally {
      setWorking(false)
    }
  }

  return { working, trouble, ask }
}

/** "T-03/3 ausgeben": to whom, by when, and the signature of who takes it. */
export function IssueDialog({
  page,
  copy,
  onClose,
}: {
  readonly page: KeyPage
  readonly copy: KeyCopyEntry
  readonly onClose: () => void
}) {
  const client = useSync()
  const firms = useRecords('contractors')
  const people = useQuery({
    queryKey: [...lockingSystemKey, 'people'],
    queryFn: () => request<{ userId: string; name: string }[]>('/key-issues/people'),
  })
  const [kind, setKind] = useState<'staff' | 'contractor'>('staff')
  const [userId, setUserId] = useState('')
  const [contractorId, setContractorId] = useState('')
  const [personName, setPersonName] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [path, setPath] = useState<string | null>(null)
  // The name the signature was given under: another name, and it counts no more.
  const [signedFor, setSignedFor] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const { working, trouble, ask } = useAsking(onClose)
  const firmChoices = useMemo(
    () =>
      firms
        .map((firm) => ({ value: String(firm['id']), label: text(firm, 'name') }))
        .sort((left, right) => byNameIn(left.label, right.label)),
    [firms],
  )
  // A person of the operator signs with the name of the account.
  const name =
    kind === 'staff'
      ? (people.data?.find((person) => person.userId === userId)?.name ?? '')
      : personName

  function send() {
    const values = {
      recipientKind: kind,
      recipientUserId: kind === 'staff' ? userId || null : null,
      contractorId: kind === 'contractor' ? contractorId || null : null,
      personName: name.trim(),
      dueOn: dueOn === '' ? null : dueOn,
      path: path !== null && signedFor === name ? path : null,
      signedAt: new Date().toISOString(),
    }
    const [found] = Object.values(keyIssueProblems(values, today()))

    setProblem(found ?? null)

    if (found === undefined) {
      void ask(() =>
        askAt(
          client,
          'POST',
          `/keys/${encodeURIComponent(page.key.id)}/copies/${encodeURIComponent(copy.id)}/issues`,
          copy.id,
          values,
        ),
      )
    }
  }

  return (
    <Dialog
      title={`${copy.name} ausgeben`}
      width={640}
      sub={`${page.key.name}, ${page.system.name}`}
      onClose={onClose}
    >
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <Choice
          name="issue-to"
          legend="An"
          value={kind}
          options={[
            { value: 'staff', label: keyIssueWords.staff, about: keyIssueWords.staffAbout },
            {
              value: 'contractor',
              label: keyIssueWords.contractor,
              about: keyIssueWords.contractorAbout,
            },
          ]}
          onChange={(value) => {
            setKind(value)
            setPath(null)
          }}
        />
        {kind === 'staff' ? (
          <SelectField
            label="Person"
            required
            value={userId}
            options={[
              { value: '', label: 'Bitte wählen' },
              ...(people.data ?? []).map((person) => ({
                value: person.userId,
                label: person.name,
              })),
            ]}
            onChange={(value) => {
              setUserId(value)
              setPath(null)
            }}
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label="Fremdfirma"
              required
              value={contractorId}
              options={[{ value: '', label: 'Bitte wählen' }, ...firmChoices]}
              onChange={(value) => {
                setContractorId(value)
                setPath(null)
              }}
            />
            <Field
              label="Name der Person"
              required
              starred
              value={personName}
              maxLength={keyIssueLimits.personName}
              onChange={(event) => {
                setPersonName(event.target.value)
                setPath(null)
              }}
            />
          </div>
        )}
        <div className="w-[180px] max-sm:w-full">
          <Field
            label="Zurück bis"
            type="date"
            hint={keyIssueWords.dueHint}
            value={dueOn}
            onChange={(event) => {
              setDueOn(event.target.value)
              setPath(null)
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium">
            {name.trim() === '' ? 'Unterschrift' : `Unterschrift von ${name.trim()}`}
          </span>
          {/* A signature belongs to what it signs: another person, firm,
              name or day to bring it back, and the pad is empty again. */}
          <SignaturePad
            key={[kind, userId, contractorId, personName, dueOn, name].join('|')}
            label={keyIssueWords.pad}
            onChange={(next) => {
              setPath(next)
              setSignedFor(name)
            }}
          />
        </div>
        <p className="text-[12px] leading-[1.45] text-ink-muted">{keyIssueWords.frozen}</p>
        <Trouble>{problem ?? trouble}</Trouble>
        <DialogActions>
          <Button type="button" disabled={working} onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" tone="primary" icon={Check} disabled={working}>
            {working ? 'Einen Moment' : 'Ausgeben'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}

/** "T-03/5 zurücknehmen": back with the signature of who takes it back, or lost with the reason. */
export function ReturnDialog({
  page,
  copy,
  onClose,
}: {
  readonly page: KeyPage
  readonly copy: KeyCopyEntry
  readonly onClose: () => void
}) {
  const client = useSync()
  const issue = copy.issue
  const [kind, setKind] = useState<KeyReturnKind>('returned')
  const [endedOn, setEndedOn] = useState(today())
  const [path, setPath] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const { working, trouble, ask } = useAsking(onClose)

  if (issue === null) {
    return null
  }

  function send() {
    if (issue === null) {
      return
    }

    const values = {
      kind,
      endedOn,
      ...(kind === 'returned' ? { path } : { lostReason: reason.trim() }),
    }
    const [found] = Object.values(keyReturnProblems(values, today()))

    setProblem(found ?? null)

    if (found === undefined) {
      void ask(() =>
        askAt(
          client,
          'POST',
          `/key-issues/${encodeURIComponent(issue.id)}/return`,
          issue.id,
          values,
        ),
      )
    }
  }

  return (
    <Dialog
      title={`${copy.name} zurücknehmen`}
      width={640}
      sub={`${page.key.name}, ${page.system.name}`}
      onClose={onClose}
    >
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <FactList
          keyWidth={110}
          facts={[
            {
              label: 'Ausgegeben',
              value: `am ${date(issue.since)} an ${issue.recipient}`,
            },
            {
              label: 'Zurück bis',
              value:
                issue.dueOn === null
                  ? 'ohne Tag'
                  : `${date(issue.dueOn)}${issue.overdue ? ', überfällig' : ''}`,
            },
          ]}
        />
        <Choice
          name="return-kind"
          legend="Wie"
          value={kind}
          options={[
            {
              value: 'returned',
              label: keyIssueWords.returned,
              about: keyIssueWords.returnedAbout,
            },
            { value: 'lost', label: keyIssueWords.lost, about: keyIssueWords.lostAbout },
          ]}
          onChange={(value) => {
            setKind(value)
            // The pad comes back empty: so does what it held.
            setPath(null)
          }}
        />
        <div className="w-[180px] max-sm:w-full">
          <Field
            label="Am"
            type="date"
            required
            value={endedOn}
            onChange={(event) => {
              setEndedOn(event.target.value)
              // The signature was for the day it was given on.
              setPath(null)
            }}
          />
        </div>
        {kind === 'returned' ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">Unterschrift, wer zurücknimmt</span>
            <SignaturePad key={endedOn} label={keyIssueWords.pad} onChange={setPath} />
          </div>
        ) : (
          <TextArea
            label="Grund"
            required
            rows={3}
            value={reason}
            maxLength={keyIssueLimits.lostReason}
            onChange={(event) => {
              setReason(event.target.value)
            }}
          />
        )}
        <p className="text-[12px] leading-[1.45] text-ink-muted">{keyIssueWords.closes}</p>
        <Trouble>{problem ?? trouble}</Trouble>
        <DialogActions>
          <Button type="button" disabled={working} onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" tone="primary" icon={Check} disabled={working}>
            {working ? 'Einen Moment' : 'Eintragen'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}

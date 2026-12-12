import { byNameIn, keyIssueLimits, keyIssueProblems } from '@opengewerk/haustechnik-domain'
import { Button, Choice, Field, SelectField } from '@opengewerk/platform-web'
import { today } from '@opengewerk/platform-web/format'
import { useRight } from '@opengewerk/platform-web/session'
import {
  SignaturePad,
  SiteActionBar,
  SiteFacts,
  SiteHeader,
  SiteLabel,
  SiteScreen,
  SiteText,
  SiteTrouble,
} from '@opengewerk/platform-web/site'
import { request, text, useRecords, useSync, useSyncStatus } from '@opengewerk/platform-web/sync'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from '@tanstack/react-router'
import { Signature } from 'lucide-react'
import { useMemo, useState } from 'react'

import { keyCopyOnDevice, takeKeyIssue } from '../../app/key-issues.js'
import { NotOffered, NotOnDevice } from '../kit.js'

/**
 * "Schlüssel ausgeben" on site (#656), the board of that name: the copy found
 * by the scan of its label, to a person of the operator or a firm with the
 * name of who takes it, a day to bring it back if wanted, and the signature,
 * also without a network. The people of the operator to choose from come
 * from the server; without a network a copy goes to a firm.
 */

export const siteKeyWords = {
  title: 'Schlüssel ausgeben',
  found: 'am Etikett des Exemplars',
  to: 'An',
  staff: 'Person des Betreibers',
  contractor: 'Fremdfirma',
  staffOffline:
    'Die Personen des Betreibers kommen vom Server; ohne Netz geht ein Exemplar an eine Fremdfirma.',
  name: 'Name der Person',
  nameHint: 'Wer den Schlüssel dort entgegennimmt.',
  due: 'Zurück bis',
  dueHint: 'Leer, wenn es keinen Tag gibt.',
  pad: 'Hier unterschreiben',
  cover:
    'Ohne Netz kommt die Ausgabe mit dem nächsten Abgleich an; die Quittung entsteht dann als PDF mit der Signatur der Instanz.',
  then: 'Danach lässt sich die Ausgabe nicht mehr ändern; die Rückgabe ist ein eigener Eintrag.',
  back: 'Abbrechen',
  confirm: 'Ausgeben',
  lost: 'Dieses Exemplar ist als verloren eingetragen und wird nicht mehr ausgegeben.',
  out: 'Dieses Exemplar ist schon ausgegeben. Zurückgenommen wird es im Büro.',
  notYours: 'Schlüssel gibt aus, wer dafür das Recht hat, ab der Objektleitung.',
} as const

export function SiteKeyIssueScreen() {
  const { copyId } = useParams({ strict: false }) as { copyId: string }
  const client = useSync()
  const issues = useRight('key.issue')
  const { online } = useSyncStatus()
  const navigate = useNavigate()
  const firms = useRecords('contractors')
  // Read again whenever the records of the device change.
  useRecords('key_issues')
  useRecords('key_returns')
  const held = keyCopyOnDevice(client, copyId)
  const people = useQuery({
    queryKey: ['key-issues', 'people'],
    queryFn: () => request<{ userId: string; name: string }[]>('/key-issues/people'),
    enabled: issues && online,
  })
  const [kind, setKind] = useState<'staff' | 'contractor'>('contractor')
  const [userId, setUserId] = useState('')
  const [contractorId, setContractorId] = useState('')
  const [personName, setPersonName] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [path, setPath] = useState<string | null>(null)
  // The name the signature was given under: another name, and it counts no more.
  const [signedFor, setSignedFor] = useState('')
  const [working, setWorking] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  const firmChoices = useMemo(
    () =>
      firms
        .map((firm) => ({ value: String(firm['id']), label: text(firm, 'name') }))
        .sort((left, right) => byNameIn(left.label, right.label)),
    [firms],
  )
  const back = { to: '/scannen', label: 'Scannen' }

  if (!issues) {
    return (
      <NotOffered title={siteKeyWords.title} back={back}>
        {siteKeyWords.notYours}
      </NotOffered>
    )
  }

  if (held === null) {
    return <NotOnDevice what="Dieses Exemplar" back={back} />
  }

  // The people of the operator come from the server: without a network, a
  // copy goes to a firm, also when the list was read before the network went.
  const staffHere = online && people.data !== undefined
  const name =
    kind === 'staff'
      ? (people.data?.find((person) => person.userId === userId)?.name ?? '')
      : personName
  const signed = path !== null && signedFor === name ? path : null
  const values = {
    recipientKind: kind,
    recipientUserId: kind === 'staff' ? userId || null : null,
    contractorId: kind === 'contractor' ? contractorId || null : null,
    personName: name,
    dueOn: dueOn === '' ? null : dueOn,
    path: signed,
  }
  const complete =
    (kind !== 'staff' || staffHere) && Object.keys(keyIssueProblems(values, today())).length === 0

  async function confirm() {
    if (!complete || signed === null) {
      return
    }

    setWorking(true)
    setTrouble(null)

    try {
      const problem = await takeKeyIssue(client, {
        copyId,
        recipientKind: kind,
        recipientUserId: values.recipientUserId,
        contractorId: values.contractorId,
        personName: name,
        dueOn: values.dueOn,
        path: signed,
      })

      if (problem !== null) {
        setTrouble(problem)

        return
      }

      void navigate({ to: back.to })
    } finally {
      setWorking(false)
    }
  }

  const keyName = held.key === null ? '' : text(held.key, 'name')

  return (
    <>
      <SiteHeader title={siteKeyWords.title} sub={`${held.name} ${keyName}`.trim()} back={back} />
      <SiteScreen>
        <SiteFacts
          facts={[
            { label: 'Exemplar', value: [held.name, keyName].filter(Boolean).join(', ') },
            { label: 'Erkannt', value: siteKeyWords.found },
          ]}
        />
        {held.lost ? (
          <SiteTrouble>{siteKeyWords.lost}</SiteTrouble>
        ) : held.out ? (
          <SiteTrouble>{siteKeyWords.out}</SiteTrouble>
        ) : (
          <>
            <Choice
              label={siteKeyWords.to}
              value={kind}
              options={[
                { value: 'contractor', label: siteKeyWords.contractor },
                { value: 'staff', label: siteKeyWords.staff },
              ]}
              onChange={(value) => {
                setKind(value)
                setPath(null)
              }}
            />
            {kind === 'staff' ? (
              staffHere ? (
                <SelectField
                  label="Person"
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
                <SiteText muted>{siteKeyWords.staffOffline}</SiteText>
              )
            ) : (
              <>
                <SelectField
                  label={siteKeyWords.contractor}
                  value={contractorId}
                  options={[{ value: '', label: 'Bitte wählen' }, ...firmChoices]}
                  onChange={(value) => {
                    setContractorId(value)
                    setPath(null)
                  }}
                />
                <Field
                  label={siteKeyWords.name}
                  hint={siteKeyWords.nameHint}
                  value={personName}
                  maxLength={keyIssueLimits.personName}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => {
                    setPersonName(event.target.value)
                    setPath(null)
                  }}
                />
              </>
            )}
            <Field
              label={siteKeyWords.due}
              type="date"
              hint={siteKeyWords.dueHint}
              value={dueOn}
              onChange={(event) => {
                setDueOn(event.target.value)
                setPath(null)
              }}
            />
            <div className="flex flex-col gap-2">
              <SiteLabel>
                {name.trim() === '' ? 'Unterschrift' : `Unterschrift von ${name.trim()}`}
              </SiteLabel>
              {/* A signature belongs to what it signs: another person, firm,
                  name or day to bring it back, and the pad is empty again. */}
              <SignaturePad
                key={[kind, userId, contractorId, personName, dueOn, name].join('|')}
                label={siteKeyWords.pad}
                onChange={(next) => {
                  setPath(next)
                  setSignedFor(name)
                }}
              />
            </div>
            <SiteText muted>{siteKeyWords.cover}</SiteText>
          </>
        )}
        {trouble ? <SiteTrouble>{trouble}</SiteTrouble> : null}
      </SiteScreen>
      <SiteActionBar note={siteKeyWords.then}>
        <Button
          height={60}
          onClick={() => {
            void navigate({ to: back.to })
          }}
        >
          {siteKeyWords.back}
        </Button>
        <Button
          tone="primary"
          height={60}
          icon={Signature}
          disabled={working || !complete || held.lost || held.out}
          onClick={() => {
            void confirm()
          }}
        >
          {siteKeyWords.confirm}
        </Button>
      </SiteActionBar>
    </>
  )
}

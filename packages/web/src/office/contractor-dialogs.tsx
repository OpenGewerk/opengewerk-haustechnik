import {
  contactLimits,
  type ContactTextField,
  contactTextFields,
  type Contractor,
  contractorLimits,
  type ContractorName,
  type ContractorNameDuty,
  contractorProblems,
  contractorServices,
  costGroupWords,
  operatorContacts,
  sameFirmName,
} from '@opengewerk/haustechnik-domain'
import {
  Button,
  Dialog,
  DialogActions,
  Field,
  SelectField,
  TextArea,
} from '@opengewerk/platform-web'
import { today } from '@opengewerk/platform-web/format'
import { type EditResult, refusalFor, useSync } from '@opengewerk/platform-web/sync'
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ExternalLink, Plus } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'

import { useCatalogue } from '../sync/catalogue.js'
import { changedFields } from '../app/changed-fields.js'
import { useKnown } from './known.js'
import { askAt, makeAt } from '../sync/made-at.js'
import { contractorKey, contractorListQuery, contractorNamesQuery } from './contractor-addresses.js'
import { dutyPlaces } from './duty-addresses.js'
import { factLink } from './links.js'

/**
 * The dialogs of the contractors (#328, the boards "Fremdfirma anlegen" and
 * "Namen an Pflichten als Fremdfirmen übernehmen"): a firm with its address,
 * the cost groups it works in and a note, and the names that stand as text
 * at duties, each with the duties that bear it (#732) and taken over as a new
 * firm or matched to one of the list.
 */

export const contractorDialogWords = {
  servicesHint:
    'Die Kostengruppen, in denen die Firma arbeitet. Sie filtern die Liste und die Auswahl an einer Pflicht.',
  takeoverLead:
    'Jeder gewählte Name wird eine Fremdfirma, oder er wird einer zugeordnet, die schon in der Liste steht. Die Pflichten nennen sie danach aus der Liste. Anschrift, Ansprechpartner und Leistungen tragen Sie an der Firma nach.',
  takeoverKeeps: 'Nachweise behalten ihre Organisation, wie sie geschrieben wurde.',
  asNew: 'Als neue Fremdfirma',
  noneChosen: 'Wählen Sie mindestens einen Namen.',
  noneLeft: 'An keiner Pflicht steht noch eine Fremdfirma als Text.',
  seeDuty: 'Pflicht ansehen',
  contacts: 'Ansprechpartner',
  contactsOpen: 'einklappen',
  contactsClosed: 'aufklappen',
  anotherContact: 'Weiteren hinzufügen',
  firstContact: 'Ansprechpartner hinzufügen',
  removeContact: 'Entfernen',
  contactsHint:
    'Ein leerer Ansprechpartner wird nicht angelegt. Firma und Ansprechpartner entstehen zusammen; später pflegen Sie sie auf der Seite der Firma.',
} as const

/** One person to talk to as the dialog holds it, before anything is sent (#383). */
type ContactDraft = Readonly<Record<ContactTextField, string>> & { readonly key: number }

const emptyContact = (key: number): ContactDraft => ({
  key,
  givenName: '',
  familyName: '',
  role: '',
  phone: '',
  mobile: '',
  email: '',
})

/** Whether a person of the dialog says anything; one that says nothing is no contact. */
function saysSomething(person: ContactDraft): boolean {
  return contactTextFields.some((field) => person[field].trim() !== '')
}

/** A person as the route takes it: every text trimmed, an empty one none. */
function contactOf(person: ContactDraft): Readonly<Record<ContactTextField, string | null>> {
  return Object.fromEntries(
    contactTextFields.map((field) => [
      field,
      person[field].trim() === '' ? null : person[field].trim(),
    ]),
  ) as Record<ContactTextField, string | null>
}

const contactLabels: Readonly<Record<ContactTextField, string>> = {
  givenName: 'Vorname',
  familyName: 'Nachname',
  role: 'Funktion',
  phone: 'Telefon',
  mobile: 'Mobil',
  email: 'E-Mail',
}

/**
 * The people to talk to in the dialog that makes a firm (#383, the board
 * "Fremdfirma anlegen, mit Ansprechpartner"): folded away until somebody
 * opens it, then one person and as many more as wanted, each with the fields
 * of a contact on the page of the firm.
 */
function ContactsSection({
  people,
  problems,
  onChange,
}: {
  readonly people: readonly ContactDraft[]
  readonly problems: Readonly<Record<number, string>>
  readonly onChange: (people: readonly ContactDraft[]) => void
}) {
  const [open, setOpen] = useState(people.length > 0)
  const next = () => Math.max(0, ...people.map((person) => person.key)) + 1
  const filled = people.filter(saysSomething).length

  return (
    <section className="flex flex-col gap-2" aria-label={contractorDialogWords.contacts}>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-ink"
        onClick={() => {
          setOpen((was) => {
            if (!was && people.length === 0) {
              onChange([emptyContact(1)])
            }

            return !was
          })
        }}
      >
        <span className="text-[13px] font-semibold">{contractorDialogWords.contacts}</span>
        {filled > 0 ? <span className="text-[12px] text-ink-faint">{filled}</span> : null}
        <span className="grow" />
        <span className="text-[12px] text-ink-muted">
          {open ? contractorDialogWords.contactsOpen : contractorDialogWords.contactsClosed}
        </span>
      </button>
      {open ? (
        <>
          {people.map((person, index) => (
            <fieldset
              key={person.key}
              className="flex flex-col gap-2.5 rounded-[6px] border border-line bg-surface-sunken p-3"
            >
              <legend className="sr-only">{`${contractorDialogWords.contacts} ${String(index + 1)}`}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {(['givenName', 'familyName'] as const).map((field) => (
                  <Field
                    key={field}
                    label={contactLabels[field]}
                    {...(field === 'familyName' ? { required: true, starred: true } : {})}
                    value={person[field]}
                    maxLength={contactLimits[field]}
                    {...(field === 'familyName' && problems[person.key] !== undefined
                      ? { problem: problems[person.key] }
                      : {})}
                    onChange={(event) => {
                      onChange(
                        people.map((each) =>
                          each.key === person.key ? { ...each, [field]: event.target.value } : each,
                        ),
                      )
                    }}
                  />
                ))}
              </div>
              <Field
                label={contactLabels.role}
                value={person.role}
                maxLength={contactLimits.role}
                onChange={(event) => {
                  onChange(
                    people.map((each) =>
                      each.key === person.key ? { ...each, role: event.target.value } : each,
                    ),
                  )
                }}
              />
              {/* Both numbers side by side, the address under them (#428). */}
              <div className="grid gap-3 sm:grid-cols-2">
                {(['phone', 'mobile'] as const).map((field) => (
                  <Field
                    key={field}
                    label={contactLabels[field]}
                    type="tel"
                    value={person[field]}
                    maxLength={contactLimits[field]}
                    onChange={(event) => {
                      onChange(
                        people.map((each) =>
                          each.key === person.key ? { ...each, [field]: event.target.value } : each,
                        ),
                      )
                    }}
                  />
                ))}
              </div>
              <Field
                label={contactLabels.email}
                type="email"
                value={person.email}
                maxLength={contactLimits.email}
                onChange={(event) => {
                  onChange(
                    people.map((each) =>
                      each.key === person.key ? { ...each, email: event.target.value } : each,
                    ),
                  )
                }}
              />
              <div className="flex justify-end">
                <Button
                  size="small"
                  aria-label={`${contractorDialogWords.contacts} ${String(index + 1)} entfernen`}
                  onClick={() => {
                    onChange(people.filter((each) => each.key !== person.key))
                  }}
                >
                  {contractorDialogWords.removeContact}
                </Button>
              </div>
            </fieldset>
          ))}
          <div className="flex">
            <Button
              size="small"
              icon={Plus}
              disabled={people.length >= contractorLimits.contacts}
              onClick={() => {
                onChange([...people, emptyContact(next())])
              }}
            >
              {people.length === 0
                ? contractorDialogWords.firstContact
                : contractorDialogWords.anotherContact}
            </Button>
          </div>
          <p className="text-[12px] text-ink-faint">{contractorDialogWords.contactsHint}</p>
        </>
      ) : null}
    </section>
  )
}

function useAsking(onDone: () => void) {
  const queries = useQueryClient()
  const [working, setWorking] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)

  async function ask(question: () => Promise<EditResult>) {
    setWorking(true)
    setTrouble(null)

    try {
      const result = await question()

      if (result.outcome === 'refused') {
        setTrouble(refusalFor(result))

        return
      }

      await queries.invalidateQueries({ queryKey: contractorKey })
      onDone()
    } finally {
      setWorking(false)
    }
  }

  return { working, trouble, setTrouble, ask }
}

function Trouble({ children }: { readonly children: ReactNode }) {
  return children ? (
    <p role="alert" className="text-[13px] font-semibold text-conflict">
      {children}
    </p>
  ) : null
}

function Actions({
  working,
  waiting = false,
  onClose,
  label,
}: {
  readonly working: boolean
  /** Whether what the form stands on is being read again, so that nothing goes out yet. */
  readonly waiting?: boolean
  readonly onClose: () => void
  readonly label: string
}) {
  return (
    <DialogActions>
      <Button type="button" disabled={working} onClick={onClose}>
        Abbrechen
      </Button>
      <Button type="submit" tone="primary" icon={Check} disabled={working || waiting}>
        {working ? 'Einen Moment' : label}
      </Button>
    </DialogActions>
  )
}

/** "KG 440 Elektrische Anlage", in the words of the catalogue on the device, or the number alone. */
export function useServiceWords(): (service: string) => string {
  const catalogue = useCatalogue()
  const kinds = useMemo(() => catalogue?.assetKinds(today()) ?? [], [catalogue])

  return (service) => costGroupWords(service, kinds)
}

/** "Fremdfirma anlegen" and the same form to change a firm: name, address, services and note. */
export function ContractorDialog({
  contractor,
  onClose,
}: {
  readonly contractor?: Contractor
  readonly onClose: () => void
}) {
  const client = useSync()
  const words = useServiceWords()
  const { working, trouble, ask } = useAsking(onClose)
  const { known, doubt } = useKnown()
  const [name, setName] = useState(contractor?.name ?? '')
  const [street, setStreet] = useState(contractor?.street ?? '')
  const [postalCode, setPostalCode] = useState(contractor?.postalCode ?? '')
  const [city, setCity] = useState(contractor?.city ?? '')
  const [phone, setPhone] = useState(contractor?.phone ?? '')
  const [email, setEmail] = useState(contractor?.email ?? '')
  const [services, setServices] = useState<readonly string[]>(contractor?.services ?? [])
  const [note, setNote] = useState(contractor?.note ?? '')
  // The people a new firm is made with (#383); a firm that is there keeps them on its page.
  const [people, setPeople] = useState<readonly ContactDraft[]>([])
  const [peopleProblems, setPeopleProblems] = useState<Readonly<Record<number, string>>>({})
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({})
  // The firm as the dialog opened with it: what it sends is what differs (#683).
  const [opened] = useState(() =>
    contractor === undefined
      ? {}
      : {
          name: contractor.name.trim(),
          street: contractor.street?.trim() || null,
          postalCode: contractor.postalCode?.trim() || null,
          city: contractor.city?.trim() || null,
          phone: contractor.phone?.trim() || null,
          email: contractor.email?.trim() || null,
          services: contractorServices.filter((service) => contractor.services.includes(service)),
          note: contractor.note?.trim() || null,
        },
  )
  const orNull = (value: string) => (value.trim() === '' ? null : value.trim())
  const problemOf = (field: string) =>
    problems[field] === undefined ? {} : { problem: problems[field] }

  function send() {
    const values = {
      name: name.trim(),
      street: orNull(street),
      postalCode: orNull(postalCode),
      city: orNull(city),
      phone: orNull(phone),
      email: orNull(email),
      services: contractorServices.filter((service) => services.includes(service)),
      note: orNull(note),
    }
    const found = contractorProblems(values)
    const said = people.filter(saysSomething)
    const missing = Object.fromEntries(
      said.flatMap((person) => {
        const problem = operatorContacts.personProblems(contactOf(person))['familyName']

        return problem === undefined ? [] : [[person.key, problem] as const]
      }),
    )

    setProblems(found)
    setPeopleProblems(missing)

    if (Object.keys(found).length > 0 || Object.keys(missing).length > 0) {
      return
    }

    // The address is street, postal code and city; one goes out with the others.
    const changes = changedFields(values, known(opened), [['street', 'postalCode', 'city']])

    // Nothing changed is nothing to ask the server for.
    if (contractor !== undefined && Object.keys(changes).length === 0) {
      onClose()

      return
    }

    void ask(async () => {
      if (contractor === undefined) {
        return makeAt(client, '/contractors', {
          ...values,
          ...(said.length === 0 ? {} : { contacts: said.map(contactOf) }),
        })
      }

      const answer = await askAt(
        client,
        'PATCH',
        `/contractors/${encodeURIComponent(contractor.id)}`,
        contractor.id,
        changes,
      )

      doubt(answer, opened, values, changes)

      return answer
    })
  }

  return (
    <Dialog
      title={contractor === undefined ? 'Fremdfirma anlegen' : `${contractor.name} ändern`}
      width={640}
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
        <Field
          label="Name"
          required
          starred
          value={name}
          maxLength={contractorLimits.name}
          {...problemOf('name')}
          onChange={(event) => {
            setName(event.target.value)
          }}
        />
        <Field
          label="Straße"
          value={street}
          maxLength={contractorLimits.street}
          {...problemOf('street')}
          onChange={(event) => {
            setStreet(event.target.value)
          }}
        />
        <div className="grid gap-3 sm:grid-cols-[120px_minmax(0,1fr)]">
          <Field
            label="PLZ"
            value={postalCode}
            maxLength={contractorLimits.postalCode}
            {...problemOf('postalCode')}
            onChange={(event) => {
              setPostalCode(event.target.value)
            }}
          />
          <Field
            label="Ort"
            value={city}
            maxLength={contractorLimits.city}
            {...problemOf('city')}
            onChange={(event) => {
              setCity(event.target.value)
            }}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Telefon"
            type="tel"
            value={phone}
            maxLength={contractorLimits.phone}
            {...problemOf('phone')}
            onChange={(event) => {
              setPhone(event.target.value)
            }}
          />
          <Field
            label="E-Mail"
            type="email"
            value={email}
            maxLength={contractorLimits.email}
            {...problemOf('email')}
            onChange={(event) => {
              setEmail(event.target.value)
            }}
          />
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-[13px] font-medium">Leistungen</legend>
          <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
            {contractorServices.map((service) => (
              <label
                key={service}
                className="inline-flex min-h-6 items-start gap-2 text-[13px] leading-[1.35] max-lg:min-h-tap"
              >
                <input
                  type="checkbox"
                  className="mt-[1px] size-[15px] shrink-0 accent-copper-solid max-lg:size-5"
                  checked={services.includes(service)}
                  onChange={(event) => {
                    const on = event.target.checked

                    setServices((held) =>
                      on ? [...held, service] : held.filter((each) => each !== service),
                    )
                  }}
                />
                <span>
                  <b className="font-semibold">{`KG ${service}`}</b>
                  {words(service).slice(`KG ${service}`.length)}
                </span>
              </label>
            ))}
          </div>
          <p className="text-[12px] text-ink-faint">{contractorDialogWords.servicesHint}</p>
          {problems['services'] === undefined ? null : (
            <p className="text-[13px] font-semibold text-conflict">{problems['services']}</p>
          )}
        </fieldset>
        <TextArea
          label="Notiz"
          rows={2}
          value={note}
          maxLength={contractorLimits.note}
          {...problemOf('note')}
          onChange={(event) => {
            setNote(event.target.value)
          }}
        />
        {contractor === undefined ? (
          <ContactsSection people={people} problems={peopleProblems} onChange={setPeople} />
        ) : null}
        <Trouble>{trouble}</Trouble>
        <Actions
          working={working}
          onClose={onClose}
          label={contractor === undefined ? 'Anlegen' : 'Speichern'}
        />
      </form>
    </Dialog>
  )
}

/** How many duties a name shows before the rest is asked for. */
const dutiesShown = 3

/**
 * The duties that bear a name (#732), each with its asset or place and the
 * way to its page: which duty it is decides whether the name is a new firm or
 * one of the list. The page opens in a tab of its own, so that what is chosen
 * in the dialog stays.
 */
function BearingDuties({ each }: { readonly each: ContractorName }) {
  const [every, setEvery] = useState(false)
  const shown = every ? each.bearers : each.bearers.slice(0, dutiesShown)
  const beyond = each.duties - each.bearers.length

  if (each.bearers.length === 0) {
    return null
  }

  return (
    <div className="flex flex-col items-start gap-1.5 pl-[23px] max-lg:pl-7 sm:col-span-2">
      <ul aria-label={`Pflichten mit ${each.name}`} className="flex w-full flex-col gap-1.5">
        {shown.map((duty) => (
          <li
            key={duty.id}
            className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] leading-[1.35]"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {duty.title}
              <span className="block text-[12px] text-ink-faint">{dutyWhere(duty)}</span>
            </span>
            <Link
              to={dutyPlaces.duty(duty.id)}
              target="_blank"
              rel="noopener"
              aria-label={`${contractorDialogWords.seeDuty}: ${duty.title}, ${dutyWhere(duty)}, in neuem Tab`}
              className={`inline-flex items-center gap-1 max-lg:min-h-tap ${factLink}`}
            >
              {contractorDialogWords.seeDuty}
              <ExternalLink size={12} aria-hidden="true" className="shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
      {each.bearers.length > dutiesShown ? (
        <Button
          size="small"
          aria-expanded={every}
          onClick={() => {
            setEvery((held) => !held)
          }}
        >
          {every ? 'Weniger zeigen' : `${String(each.bearers.length)} Pflichten zeigen`}
        </Button>
      ) : null}
      {every && beyond > 0 ? (
        <p className="text-[12px] text-ink-faint">
          {beyond === 1
            ? 'Dazu kommt eine weitere Pflicht.'
            : `Dazu kommen ${String(beyond)} weitere Pflichten.`}
        </p>
      ) : null}
    </div>
  )
}

/** "A-0007 Aufzug 1, Schulzentrum Am Lindenhain, Schulhaus". */
export function dutyWhere(duty: ContractorNameDuty): string {
  return `${duty.hangsOn}, ${duty.place}`
}

/**
 * "Namen übernehmen" (decided 15.10.2026): the names that stand as text at
 * open duties, each chosen or not, and for each whether it becomes a new
 * firm or one of the list. The server finds the firm with the same name.
 */
export function TakeoverDialog({
  names,
  onClose,
}: {
  readonly names: readonly ContractorName[]
  readonly onClose: () => void
}) {
  const client = useSync()
  // Whoever comes back from another tab may have made a firm there just now.
  const firms = useQuery({ ...contractorListQuery, refetchOnWindowFocus: 'always' }).data ?? []
  // The names and the firms come one after the other. With only one of them
  // read again, a firm just made, renamed or removed counts for one and not yet
  // for the other, so nothing goes out before both are in.
  const readingFirms = useIsFetching({ queryKey: contractorListQuery.queryKey }) > 0
  const readingNames = useIsFetching({ queryKey: contractorNamesQuery.queryKey }) > 0
  const { working, trouble, setTrouble, ask } = useAsking(onClose)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(names.map((each) => each.name)),
  )
  // What nobody has chosen here is the firm of the same name, also one made
  // in another tab meanwhile, so that no second one comes of it: as the server
  // says it with the names, or as the list of the firms has it already.
  const [targets, setTargets] = useState<ReadonlyMap<string, string>>(() => new Map())
  const targetOf = (each: ContractorName) => {
    const own = targets.get(each.name)

    // A firm removed since it was chosen is no longer offered, so it does not
    // go out either: what the field shows is what is sent.
    if (
      own !== undefined &&
      (own === '' || own === each.contractorId || firms.some((firm) => firm.id === own))
    ) {
      return own
    }

    return each.contractorId ?? firms.find((firm) => sameFirmName(firm.name, each.name))?.id ?? ''
  }
  const picked = names.filter((each) => chosen.has(each.name))

  function send() {
    if (picked.length === 0) {
      setTrouble(contractorDialogWords.noneChosen)

      return
    }

    void ask(() =>
      askAt(client, 'POST', '/contractors/takeover', 'takeover', {
        items: picked.map((each) => ({
          name: each.name,
          contractorId: targetOf(each) === '' ? null : targetOf(each),
        })),
      }),
    )
  }

  return (
    <Dialog title="Namen als Fremdfirmen übernehmen" width={640} onClose={onClose}>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <p className="text-[13px]">{contractorDialogWords.takeoverLead}</p>
        {names.length === 0 ? (
          <p className="text-[13px] text-ink-faint">{contractorDialogWords.noneLeft}</p>
        ) : null}
        <ul className="flex flex-col divide-y divide-row rounded-control border border-line empty:hidden">
          {names.map((each) => (
            <li
              key={each.name}
              className="grid items-center gap-x-3 gap-y-1.5 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_200px]"
            >
              <label className="inline-flex min-h-6 items-start gap-2 text-[14px] max-lg:min-h-tap">
                <input
                  type="checkbox"
                  className="mt-[3px] size-[15px] shrink-0 accent-copper-solid max-lg:size-5"
                  checked={chosen.has(each.name)}
                  onChange={(event) => {
                    const on = event.target.checked

                    setChosen((held) => {
                      const next = new Set(held)

                      if (on) {
                        next.add(each.name)
                      } else {
                        next.delete(each.name)
                      }

                      return next
                    })
                  }}
                />
                <span className="[overflow-wrap:anywhere]">
                  {each.name}
                  <span className="block text-[12px] text-ink-faint">
                    {each.duties === 1 ? '1 Pflicht' : `${String(each.duties)} Pflichten`}
                  </span>
                </span>
              </label>
              <SelectField
                label={`Wird zu, für ${each.name}`}
                value={targetOf(each)}
                options={[
                  { value: '', label: contractorDialogWords.asNew },
                  ...firms.map((firm) => ({ value: firm.id, label: firm.name })),
                  // The firm of this very name, where the names came before the firms.
                  ...(each.contractorId === null ||
                  firms.some((firm) => firm.id === each.contractorId)
                    ? []
                    : [{ value: each.contractorId, label: each.name }]),
                ]}
                onChange={(value) => {
                  setTargets((held) => new Map(held).set(each.name, value))
                }}
              />
              <BearingDuties each={each} />
            </li>
          ))}
        </ul>
        <p className="text-[12px] text-ink-faint">{contractorDialogWords.takeoverKeeps}</p>
        <Trouble>{trouble}</Trouble>
        <Actions
          working={working}
          waiting={readingFirms || readingNames}
          onClose={onClose}
          label={`${String(picked.length)} übernehmen`}
        />
      </form>
    </Dialog>
  )
}

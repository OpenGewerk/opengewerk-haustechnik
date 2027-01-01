import { addDays, type PlanningBoard } from '@opengewerk/haustechnik-domain'
import { today } from '@opengewerk/platform-web/format'
import { TestServer } from '@opengewerk/platform-web/testing'
import { onlineManager } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  answersGetLost,
  changedElsewhere,
  mountOffice,
  type NamedArea,
  signedInOffice,
  untilTheRightsAreKnown,
  type Written,
} from '../test-office.js'

/**
 * "Einsatzplanung" (#658, the boards "Einsatzplanung", "… Zuteilen", "…
 * Nicht verfügbar" and "… die eigene Woche"): the board of an area for a
 * week with what is open beside it, giving out through the plan of the
 * activity, and the own week for whoever gives out no work.
 */

const nord: NamedArea = { id: 'a-nord', name: 'Nord' }

function boardOf(own: boolean): PlanningBoard {
  const monday = today()
  const days = [0, 1, 2, 3, 4].map((offset) => {
    const at = new Date(`${monday}T12:00:00Z`)

    at.setUTCDate(at.getUTCDate() + offset)

    return at.toISOString().slice(0, 10)
  })

  return {
    own,
    areaId: own ? null : (nord.id as PlanningBoard['areaId']),
    areas: own ? [] : [{ id: nord.id as PlanningBoard['areas'][number]['id'], name: nord.name }],
    days,
    people: [{ userId: 'u-tech', name: 'Tobias Wendt' }],
    items: [
      {
        activityId: 'a-round' as PlanningBoard['items'][number]['activityId'],
        kind: 'round',
        title: 'Wöchentlicher Rundgang Schulhaus',
        number: null,
        place: 'Schulzentrum, Schulhaus',
        dueOn: days[0] ?? monday,
        plannedFrom: null,
        plannedUntil: null,
        performerUserId: 'u-tech',
        status: 'open',
      },
    ],
    unassigned: own
      ? []
      : [
          {
            activityId: 'a-order' as PlanningBoard['items'][number]['activityId'],
            kind: 'work_order',
            title: 'Wasserhahn Lehrerzimmer tropft',
            number: 'AU-2026-0038',
            place: 'Schulzentrum, Schulhaus',
            dueOn: days[2] ?? monday,
            plannedFrom: null,
            plannedUntil: null,
            performerUserId: null,
            status: 'open',
          },
        ],
    unavailable: [
      {
        id: 'u-1' as PlanningBoard['unavailable'][number]['id'],
        userId: 'u-tech',
        startsOn: days[1] ?? monday,
        endsOn: days[1] ?? monday,
      },
    ],
  }
}

function mounted(
  role: 'site_management' | 'technician',
  own: boolean,
  more: Readonly<Record<string, unknown>> = {},
) {
  // The device holds none of the activities: who answers for one comes with the board.
  const server = new TestServer()

  const written = signedInOffice(
    role,
    [nord],
    {
      [`/planning?week=${today()}`]: boardOf(own),
      '/activities/a-order/candidates': { responsible: [], performers: [] },
      ...more,
    },
    (write: Written) => ({ status: write.method === 'POST' ? 201 : 200, body: { id: 'made' } }),
  )

  return { written, done: mountOffice('/einsatzplanung', server, []) }
}

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

describe('the board of the planning (#658)', () => {
  it('shows the people of the area over the week, what they do, a day not available, and what is open', async () => {
    const { done } = mounted('site_management', false)

    await done
    await untilTheRightsAreKnown()

    const week = await screen.findByRole('table', { name: /^Woche KW/ })
    const tobias = within(week).getByRole('row', { name: /Tobias Wendt/ })

    expect(within(tobias).getByText('Wöchentlicher Rundgang Schulhaus')).toBeTruthy()
    expect(within(tobias).getByRole('button', { name: 'nicht verfügbar' })).toBeTruthy()
    expect(screen.getByText('Wasserhahn Lehrerzimmer tropft')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Nicht verfügbar eintragen' })).toBeTruthy()
  })

  it('gives out a work order with a time through the plan of its activity, keeping who answers for it', async () => {
    const user = userEvent.setup()
    const { written, done } = mounted('site_management', false)

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))

    await user.selectOptions(dialog.getByLabelText(/^Person/), 'u-tech')
    await user.type(dialog.getByLabelText(/^Von/), '09:00')
    await user.type(dialog.getByLabelText(/^Bis/), '10:30')
    await user.click(dialog.getByRole('button', { name: 'Zuteilen' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'PUT',
          path: '/activities/a-order/plan',
          body: expect.objectContaining({
            performer: 'own_staff',
            performerUserId: 'u-tech',
            plannedFrom: '09:00',
            plannedUntil: '10:30',
          }) as unknown,
        },
      ])
    })
    // Who answers for it is not sent: it stays as the server holds it.
    expect(Object.keys(written[0]?.body as object)).not.toContain('responsibleUserId')
  })

  it('gives out a work order with the time somebody else set while the dialog stood open (#767)', async () => {
    const user = userEvent.setup()
    const { written, done } = mounted('site_management', false)

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))
    const board = boardOf(false)

    await user.selectOptions(dialog.getByLabelText(/^Person/), 'u-tech')
    await user.type(dialog.getByLabelText(/^Bis/), '11:30')
    await changedElsewhere({
      [`/planning?week=${today()}`]: {
        ...board,
        unassigned: board.unassigned.map((item) => ({
          ...item,
          plannedFrom: '09:00',
          plannedUntil: '10:00',
        })),
      },
    })
    // And then moved it out of the week: the day is not sent, and stays theirs.
    await changedElsewhere({ [`/planning?week=${today()}`]: { ...board, unassigned: [] } })
    await user.click(dialog.getByRole('button', { name: 'Zuteilen' }))

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        {
          performer: 'own_staff',
          performerUserId: 'u-tech',
          contractorNote: null,
          contractorId: null,
          plannedFrom: '09:00',
          plannedUntil: '11:30',
        },
      ])
    })
  })

  it('leaves an order with the firm somebody else gave it to, where only the day is changed here (#767)', async () => {
    const user = userEvent.setup()
    const { written, done } = mounted('site_management', false)

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))
    const board = boardOf(false)

    fireEvent.change(dialog.getByLabelText(/^Tag/), { target: { value: board.days[4] } })
    // What a firm does stands on no board.
    await changedElsewhere({ [`/planning?week=${today()}`]: { ...board, unassigned: [] } })
    await user.click(dialog.getByRole('button', { name: 'Zuteilen' }))

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([{ dueOn: board.days[4] }])
    })
  })

  it('takes an order from somebody who no longer works here, where nobody is left standing', async () => {
    const user = userEvent.setup()
    const board = boardOf(false)
    const { written, done } = mounted('site_management', false, {
      [`/planning?week=${today()}`]: {
        ...board,
        unassigned: board.unassigned.map((item) => ({ ...item, performerUserId: 'u-gone' })),
      },
    })

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))

    expect(dialog.getByLabelText<HTMLSelectElement>(/^Person/).value).toBe('')
    await user.click(dialog.getByRole('button', { name: 'Zuteilen' }))

    await waitFor(() => {
      expect(written.map(({ body }) => body)).toEqual([
        {
          performer: 'own_staff',
          performerUserId: null,
          contractorNote: null,
          contractorId: null,
        },
      ])
    })
  })

  it('takes back what was given out where the answer got lost (#767)', async () => {
    const user = userEvent.setup()
    const { written, done } = mounted('site_management', false)
    const board = boardOf(false)

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))
    const give = async (person: string, day: string | undefined, from: string, until: string) => {
      fireEvent.change(dialog.getByLabelText(/^Person/), { target: { value: person } })
      fireEvent.change(dialog.getByLabelText(/^Tag/), { target: { value: day } })
      fireEvent.change(dialog.getByLabelText(/^Von/), { target: { value: from } })
      fireEvent.change(dialog.getByLabelText(/^Bis/), { target: { value: until } })
      await user.click(dialog.getByRole('button', { name: 'Zuteilen' }))
      await dialog.findByRole('alert')
    }
    const plan = (performerUserId: string | null, dueOn: unknown, time: object) => ({
      performer: 'own_staff',
      performerUserId,
      contractorNote: null,
      contractorId: null,
      dueOn,
      ...time,
    })

    answersGetLost()
    await give('u-tech', board.days[4], '09:00', '10:30')
    await give('', board.days[2], '', '')

    expect(written.map(({ body }) => body)).toEqual([
      plan('u-tech', board.days[4], { plannedFrom: '09:00', plannedUntil: '10:30' }),
      plan(null, board.days[2], { plannedFrom: null, plannedUntil: null }),
    ])
  })

  it('sends nothing and closes where nothing was changed', async () => {
    const user = userEvent.setup()
    const { written, done } = mounted('site_management', false)

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))

    await user.click(dialog.getByRole('button', { name: 'Zuteilen' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Zuteilen' })).toBeNull()
    })
    expect(written).toEqual([])
  })

  const second = { userId: 'u-vogt', name: 'Lena Vogt' }

  /** The order as somebody else gave it out meanwhile: to a person, on the next day, with a time. */
  function givenOutElsewhere() {
    const board = boardOf(false)
    const [order] = board.unassigned

    return changedElsewhere({
      [`/planning?week=${today()}`]: {
        ...board,
        people: [...board.people, second],
        items: [
          ...board.items,
          {
            ...order,
            performerUserId: 'u-tech',
            dueOn: board.days[3],
            plannedFrom: '09:00',
            plannedUntil: '10:00',
          },
        ],
        unassigned: [],
      },
    })
  }

  it('keeps the person and the day somebody else chose while the dialog stood open (#767)', async () => {
    const user = userEvent.setup()
    const { written, done } = mounted('site_management', false)

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))

    await user.type(dialog.getByLabelText(/^Bis/), '11:30')
    await givenOutElsewhere()
    await user.click(dialog.getByRole('button', { name: 'Zuteilen' }))

    await waitFor(() => {
      // Neither is sent, and so neither is taken back.
      expect(written.map(({ body }) => body)).toEqual([
        { plannedFrom: '09:00', plannedUntil: '11:30' },
      ])
    })
  })

  it('goes to the person and the day the card was dropped on, whatever somebody else chose (#767)', async () => {
    const user = userEvent.setup()
    const board = boardOf(false)
    const { written, done } = mounted('site_management', false, {
      [`/planning?week=${today()}`]: { ...board, people: [...board.people, second] },
    })

    await done
    await untilTheRightsAreKnown()

    const row = await screen.findByRole('row', { name: /Lena Vogt/ })
    const day = within(row).getAllByRole('cell')[4] as HTMLElement

    fireEvent.drop(day, { dataTransfer: { getData: () => 'a-order' } })

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))
    const chosen = board.days[4]

    expect(dialog.getByLabelText<HTMLInputElement>(/^Tag/).value).toBe(chosen)
    await givenOutElsewhere()
    await user.click(dialog.getByRole('button', { name: 'Zuteilen' }))

    await waitFor(() => {
      // The whole of it: the time somebody else set meanwhile is not sent, and so not taken back.
      expect(written.map(({ body }) => body)).toEqual([
        {
          performer: 'own_staff',
          performerUserId: second.userId,
          contractorNote: null,
          contractorId: null,
          dueOn: chosen,
        },
      ])
    })
  })

  it('says a person is not available on a day of another week, from the board of that week', async () => {
    const later = addDays(today(), 14)
    const user = userEvent.setup()
    const { done } = mounted('site_management', false, {
      [`/planning?week=${later}&areaId=${nord.id}`]: {
        ...boardOf(false),
        days: [later],
        unavailable: [
          {
            id: 'u-2' as PlanningBoard['unavailable'][number]['id'],
            userId: 'u-tech',
            startsOn: later,
            endsOn: later,
          },
        ],
      },
    })

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))

    await user.selectOptions(dialog.getByLabelText(/^Person/), 'u-tech')
    expect(dialog.queryByText(/nicht verfügbar/)).toBeNull()
    await user.clear(dialog.getByLabelText(/^Tag/))
    await user.type(dialog.getByLabelText(/^Tag/), later)

    expect(await dialog.findByText(/An diesem Tag ist die Person nicht verfügbar/)).toBeTruthy()
  })

  it('says a person is not available on a day of the week on the board', async () => {
    const user = userEvent.setup()
    const { done } = mounted('site_management', false)

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))

    await user.selectOptions(dialog.getByLabelText(/^Person/), 'u-tech')
    await user.clear(dialog.getByLabelText(/^Tag/))
    await user.type(dialog.getByLabelText(/^Tag/), addDays(today(), 1))

    expect(await dialog.findByText(/An diesem Tag ist die Person nicht verfügbar/)).toBeTruthy()
  })

  it('keeps what the board knows about a later day while that week does not load', async () => {
    const user = userEvent.setup()
    const { done } = mounted('site_management', false, {
      [`/planning?week=${today()}`]: {
        ...boardOf(false),
        unavailable: [
          {
            id: 'u-3' as PlanningBoard['unavailable'][number]['id'],
            userId: 'u-tech',
            startsOn: addDays(today(), 1),
            endsOn: addDays(today(), 21),
          },
        ],
      },
    })

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))

    await user.selectOptions(dialog.getByLabelText(/^Person/), 'u-tech')
    await user.clear(dialog.getByLabelText(/^Tag/))
    await user.type(dialog.getByLabelText(/^Tag/), addDays(today(), 21))

    expect(await dialog.findByText(/An diesem Tag ist die Person nicht verfügbar/)).toBeTruthy()
    expect(dialog.queryByText(/ließ sich gerade nicht laden/)).toBeNull()
  })

  it('says so where the week of another day does not load, instead of saying nothing', async () => {
    const user = userEvent.setup()
    const { done } = mounted('site_management', false)

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: /Wasserhahn Lehrerzimmer tropft/ }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Zuteilen' }))

    await user.selectOptions(dialog.getByLabelText(/^Person/), 'u-tech')
    await user.clear(dialog.getByLabelText(/^Tag/))
    await user.type(dialog.getByLabelText(/^Tag/), addDays(today(), 21))

    expect(await dialog.findByText(/ließ sich gerade nicht laden/)).toBeTruthy()
  })

  it('enters a person as not available, without a reason', async () => {
    const user = userEvent.setup()
    const { written, done } = mounted('site_management', false)

    await done
    await untilTheRightsAreKnown()
    await user.click(await screen.findByRole('button', { name: 'Nicht verfügbar eintragen' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'Nicht verfügbar eintragen' }))

    await user.selectOptions(dialog.getByLabelText(/^Person/), 'u-tech')
    await user.click(dialog.getByRole('button', { name: 'Eintragen' }))

    await waitFor(() => {
      expect(written).toEqual([
        {
          method: 'POST',
          path: '/planning/unavailable',
          body: { userId: 'u-tech', startsOn: today(), endsOn: today() },
        },
      ])
    })
  })

  it('shows whoever gives out no work their own week, with nothing to enter', async () => {
    const { done } = mounted('technician', true)

    await done
    await untilTheRightsAreKnown()
    await screen.findByRole('table', { name: /^Woche KW/ })

    expect(screen.getByText('Ihre Woche: was Ihnen zugeteilt ist.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Nicht verfügbar eintragen' })).toBeNull()
    expect(screen.queryByText('Nicht zugeteilt')).toBeNull()
  })
})

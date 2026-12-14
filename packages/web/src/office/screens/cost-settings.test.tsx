import type { RoleKey } from '@opengewerk/haustechnik-domain'
import { TestServer } from '@opengewerk/platform-web/testing'
import { onlineManager } from '@tanstack/react-query'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { servingCatalogue } from '../../app/test-catalogue.js'
import {
  mountOffice,
  type NamedArea,
  signedInOffice,
  untilTheRightsAreKnown,
  type Written,
} from '../test-office.js'
import { costSettingWords } from './cost-settings.js'

/**
 * "Einstellungen", "Kosten" (#660, section 4.16 of the concept): the view of
 * costs is switched off as shipped; switched on, a rate for all and one per
 * trade where it differs, never one per role or person.
 */

const nord: NamedArea = { id: 'a-nord', name: 'Nord' }

function mounted(role: RoleKey, held: unknown) {
  const written = signedInOffice(
    role,
    [nord],
    { ...servingCatalogue(), '/settings/costs': held },
    () => ({ status: 200, body: {} }),
  )

  return { written, done: mountOffice('/einstellungen/kosten', new TestServer(), []) }
}

const off = { enabled: false, standardRateCents: null, tradeRatesCents: {} }

afterEach(() => {
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

describe('the settings of the costs', () => {
  it('show only the switch while the view is off (#660)', async () => {
    const { done } = mounted('management', off)

    await done
    await untilTheRightsAreKnown()

    const switched = (await screen.findByLabelText(
      new RegExp(costSettingWords.switch),
    )) as HTMLInputElement

    expect(switched.checked).toBe(false)
    expect(screen.queryByLabelText(new RegExp(costSettingWords.standard))).toBeNull()
    expect(screen.queryByText(costSettingWords.trades)).toBeNull()
  })

  it('switch it on only with a standard rate, and send a rate per trade where one is typed (#660)', async () => {
    const { written, done } = mounted('management', off)
    const sent: Written[] = written

    await done
    await untilTheRightsAreKnown()
    fireEvent.click(await screen.findByLabelText(new RegExp(costSettingWords.switch)))
    fireEvent.click(screen.getByRole('button', { name: costSettingWords.save }))
    expect(await screen.findByText(costSettingWords.noRate)).toBeDefined()
    expect(sent).toEqual([])

    fireEvent.change(screen.getByLabelText(new RegExp(costSettingWords.standard)), {
      target: { value: '65,00' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: /^Satz .*460|^Satz KG 460/ }), {
      target: { value: '72' },
    })
    fireEvent.click(screen.getByRole('button', { name: costSettingWords.save }))

    await waitFor(() => {
      expect(sent).toEqual([
        {
          method: 'PUT',
          path: '/settings/costs',
          body: { enabled: true, standardRateCents: 6500, tradeRatesCents: { '460': 7200 } },
        },
      ])
    })
    // The save goes on after the request, and ends before the test does.
    expect(await screen.findByText(costSettingWords.saved)).toBeDefined()
  })

  it('let whoever only reads the settings change nothing (#660)', async () => {
    const { done } = mounted('technical_management', {
      enabled: true,
      standardRateCents: 6500,
      tradeRatesCents: {},
    })

    await done
    await untilTheRightsAreKnown()

    const switched = (await screen.findByLabelText(
      new RegExp(costSettingWords.switch),
    )) as HTMLInputElement

    expect(switched.disabled).toBe(true)
    expect(screen.queryByRole('button', { name: costSettingWords.save })).toBeNull()
  })

  it('switch it off with the switch alone, so that the server keeps every rate (#660)', async () => {
    const { written, done } = mounted('management', {
      enabled: true,
      standardRateCents: 6500,
      tradeRatesCents: { '460': 7200 },
    })
    const sent: Written[] = written

    await done
    await untilTheRightsAreKnown()
    fireEvent.click(await screen.findByLabelText(new RegExp(costSettingWords.switch)))
    fireEvent.click(screen.getByRole('button', { name: costSettingWords.save }))

    await waitFor(() => {
      expect(sent).toEqual([{ method: 'PUT', path: '/settings/costs', body: { enabled: false } }])
    })
    expect(await screen.findByText(costSettingWords.saved)).toBeDefined()
  })
})

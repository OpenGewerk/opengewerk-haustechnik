import { pushOccasions, pushOccasionWords } from '@opengewerk/haustechnik-domain'
import { fakePushBrowser, forgetPushBrowser, TestServer } from '@opengewerk/platform-web/testing'
import { onlineManager } from '@tanstack/react-query'
import { screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  mountOffice,
  type NamedArea,
  rowsOf,
  signedInOffice,
  untilTheRightsAreKnown,
} from '../test-office.js'
import { pushWords } from './account.js'

/**
 * "Konto" with the card "Benachrichtigungen" (#126, the board "Konto:
 * Benachrichtigungen"): push on this device and the occasions of this
 * application, in its words. The card is the foundation's and tested there;
 * held here is what this application says on it and which occasions it
 * offers.
 */

const nord: NamedArea = { id: 'a-nord', name: 'Nord' }

const occasions = pushOccasions.map((key) => ({ key, ...pushOccasionWords[key], on: true }))

function mounted(push: unknown) {
  fakePushBrowser({ subscribed: false })
  signedInOffice('technician', [nord], { '/push': push })

  return mountOffice('/konto', new TestServer(), [])
}

async function theCard(): Promise<HTMLElement> {
  return (await screen.findByText(pushWords.about)).closest('section') as HTMLElement
}

afterEach(() => {
  forgetPushBrowser()
  vi.unstubAllGlobals()
  onlineManager.setOnline(true)
})

describe('push under "Konto"', () => {
  it('says what a message says and leaves out, and offers the occasions of this application', async () => {
    await mounted({ available: true, publicKey: 'BAAB', occasions, devices: [] })
    await untilTheRightsAreKnown()

    const card = await theCard()

    expect(
      (await within(card).findAllByRole('checkbox')).map(
        (box) => box.closest('label')?.textContent,
      ),
    ).toEqual([
      'FristenWenn eine Frist, für die Sie verantwortlich sind, erinnert.',
      'ZuteilungenWenn Ihnen ein Rundgang, eine Prüfung oder ein Auftrag zugeteilt wird.',
      'Fällige AufgabenAm Morgen des Tages, an dem eine Aufgabe für Sie fällig ist.',
      'Wartet auf Gegenzeichnung oder AbnahmeWenn ein Rundgang oder ein Auftrag in Ihren Bereichen auf Sie wartet.',
      'Zurückgewiesene AufträgeWenn ein Auftrag, den Sie unterschrieben haben, zurückgewiesen wird.',
      'Eingegangene StörungenWenn in einem Bereich, in dem Sie Störungen annehmen, eine Störung gemeldet wird.',
      'Ihre StörmeldungenWenn eine Störung, die Sie gemeldet haben, angenommen oder erledigt ist.',
      // The outliers of the meters (#651).
      'Ausreißer an ZählernWenn eine Messstelle in Ihren Bereichen deutlich mehr verbraucht als üblich.',
      // The files the virus scanner refused (#723).
      'Abgewiesene DateienWenn der Virenscanner in einer hochgeladenen Datei Schadsoftware findet.',
    ])
    // The reminder of a deadline comes by mail whatever is ticked here, as the
    // settings of the deadlines say for its kind (#269).
    expect(
      within(card).getByText(
        'Die Anlässe gelten für jedes Gerät, auf dem Push eingeschaltet ist. Per E-Mail kommen Erinnerungen an Fristen unabhängig davon, so wie es die Einstellungen der Fristen je Art sagen, und an alle, die Zugänge verwalten, ebenso die Meldung einer abgewiesenen Datei.',
      ),
    ).toBeDefined()
    expect(within(card).getByRole('button', { name: 'Auf diesem Gerät einschalten' })).toBeDefined()
  })

  it('says who gets the key on an instance that has none, and offers nothing to switch on', async () => {
    await mounted({ available: false, publicKey: null, occasions, devices: [] })
    await untilTheRightsAreKnown()

    const card = await theCard()

    expect(
      await within(card).findByText(
        'Diese Instanz verschickt keine Push-Nachrichten, ihr fehlt der Schlüssel dafür. Wer die Instanz betreibt, bekommt ihn mit dem nächsten Start über „sh docker/start.sh“.',
      ),
    ).toBeDefined()
    expect(within(card).queryByRole('button', { name: 'Auf diesem Gerät einschalten' })).toBeNull()
    expect(within(card).queryByRole('checkbox')).toBeNull()
  })
})

describe('the own keys under "Konto" (#657)', () => {
  const keysTable = 'Ihre Schlüssel mit seit wann und zurück bis'

  it('lists the copies the person holds, an overdue one marked', async () => {
    fakePushBrowser({ subscribed: false })
    signedInOffice('technician', [nord], {
      '/push': { available: false, publicKey: null, occasions, devices: [] },
      '/key-issues/mine': [
        {
          issueId: 'i-1',
          copy: 'T-03/1',
          keyName: 'Technikräume',
          property: 'Schulzentrum Am Lindenhain',
          since: '2026-12-01T08:00:00.000Z',
          dueOn: '2026-12-05',
          overdue: true,
        },
      ],
    })
    await mountOffice('/konto', new TestServer(), [])

    await screen.findByRole('table', { name: keysTable })

    expect(rowsOf(keysTable)).toEqual([
      [
        'T-03/1',
        'TechnikräumeSchulzentrum Am Lindenhain',
        '01.12.2026',
        'Überfällig seit 05.12.2026',
      ],
    ])
  })

  it('shows no card to a person who holds none', async () => {
    await mounted({ available: true, publicKey: 'BAAB', occasions, devices: [] })
    await untilTheRightsAreKnown()
    await theCard()

    expect(screen.queryByRole('table', { name: keysTable })).toBeNull()
  })
})

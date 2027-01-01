import type { TenantId } from '@opengewerk/haustechnik-domain'
import { accountQuery, queries, tenantsQuery } from '@opengewerk/platform-web/session'
import { httpTransport, openLocalStore, workingInHeaders } from '@opengewerk/platform-web/sync'
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { application } from '../app/application.js'
import { readBySomebody, readsForNobody } from './read-by-somebody.js'

/**
 * The page of an auditor whose every read is written down (#339) does not read
 * by itself what others change while nobody is at it (#767).
 */

vi.mock('@opengewerk/platform-web/sync', async (original) => ({
  ...(await original<object>()),
  workingInHeaders: vi.fn(() => ({})),
}))

const signal = new AbortController().signal

afterEach(() => {
  queries.clear()
  vi.unstubAllGlobals()
  vi.mocked(workingInHeaders).mockReturnValue({})
})

describe('what the page hears of the changes of others', () => {
  it('stays at the last word somebody was there for, and goes on once somebody is back', async () => {
    let away = false
    let said = '1'
    const transport = readBySomebody(
      { ...httpTransport, mark: () => Promise.resolve(said) },
      () => away,
    )

    expect(await transport.mark?.()).toBe('1')
    away = true
    said = '2'
    expect(await transport.mark?.()).toBe('1')
    away = false
    expect(await transport.mark?.()).toBe('2')
  })

  it('is held back on the line as well, which goes on being heard', async () => {
    let away = false
    const heard: string[] = []
    const transport = readBySomebody(
      {
        ...httpTransport,
        listen: (hear) => {
          hear('1')
          away = true
          hear('2')
          away = false
          hear('2')

          return Promise.resolve()
        },
      },
      () => away,
    )

    await transport.listen?.((mark) => heard.push(mark), signal)

    expect(heard).toEqual(['1', '1', '2'])
  })
})

describe('a page that would read for nobody', () => {
  function worksAs(role: string, unattended: boolean) {
    const id = 't-here' as TenantId

    queries.setQueryData(accountQuery.queryKey, { tenantId: id } as never)
    queries.setQueryData(tenantsQuery.queryKey, [
      { id: 't-other', roles: ['auditor'] },
      { id, roles: [role] },
    ] as never)
    vi.mocked(workingInHeaders).mockReturnValue(unattended ? { 'x-unattended': '1' } : {})
  }

  it.each([
    ['auditor', true, true],
    ['auditor', false, false],
    ['management', true, false],
  ])('as %s with nobody at it (%s): %s', (role, unattended, expected) => {
    worksAs(role, unattended)

    expect(readsForNobody()).toBe(expected)
  })

  it('is what the sync client of the application asks with', async () => {
    let said = 1

    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response(JSON.stringify({ mark: String((said += 1)) }), {
          headers: { 'content-type': 'application/json' },
        }),
      ),
    )
    worksAs('auditor', false)

    const client = await application.startSync({
      store: await openLocalStore('t-here' as TenantId),
      deviceId: 'device',
      entry: 'office',
      onSignedOut: () => {},
    })
    const here = await client.mark()

    worksAs('auditor', true)
    expect(await client.mark()).toBe(here)
    worksAs('auditor', false)
    expect(await client.mark()).not.toBe(here)
  })

  it('is none before the roles are known', () => {
    vi.mocked(workingInHeaders).mockReturnValue({ 'x-unattended': '1' })

    expect(readsForNobody()).toBe(false)
  })
})

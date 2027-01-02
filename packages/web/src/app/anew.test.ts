import { describe, expect, it } from 'vitest'

import { officeRouter } from '../office/router.js'
import { siteRouter } from '../site/router.js'

describe('a screen', () => {
  it.each([
    ['office', officeRouter],
    ['site', siteRouter],
  ] as const)('is put up anew for another record in the %s (#781)', (_, router) => {
    const key = (keyId: string) =>
      JSON.stringify(
        router.options.defaultRemountDeps?.({ routeId: '__root__', params: { keyId } } as never),
      )

    expect(key('k-1')).not.toBe(key('k-2'))
    expect(key('k-1')).toBe(key('k-1'))
  })
})

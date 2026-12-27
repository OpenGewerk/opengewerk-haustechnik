import { describe, expect, it } from 'vitest'

import manifest from '../package.json' with { type: 'json' }

const shipped = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const

/** The packages of the organisation the manifest names in these sections. */
function declared(sections: readonly string[]): readonly string[] {
  const read = manifest as Readonly<Record<string, unknown>>

  return sections
    .flatMap((section) => Object.keys((read[section] ?? {}) as Readonly<Record<string, unknown>>))
    .filter((name) => name.startsWith('@opengewerk/'))
}

describe('the catalogue package', () => {
  it('stands on the domain package of this application and on nothing else of the organisation', () => {
    // The loader reads files and hands on data. A package of the server or
    // the interface underneath it would make the catalogue wait for them,
    // and the Handwerkersoftware is no part of this application (ADR 0001).
    expect(declared(shipped)).toEqual(['@opengewerk/haustechnik-domain'])
    // For the test alone that holds the packages against the state law of the
    // foundation (`foundation-law.test.ts`).
    expect(declared(['devDependencies'])).toEqual(['@opengewerk/platform-domain'])
  })

  it('hands on the built bundle, and the one of the probe package for the tests of the server', () => {
    expect(manifest.exports).toEqual({
      '.': { types: './dist/index.d.ts', default: './dist/index.js' },
      './testing': { types: './dist/testing.d.ts', default: './dist/testing.js' },
    })
  })
})

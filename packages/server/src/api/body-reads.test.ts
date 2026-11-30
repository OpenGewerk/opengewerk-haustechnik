import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const sources = fileURLToPath(new URL('..', import.meta.url))

describe('the large bodies the server reads', () => {
  it('are read through bodyReads of the foundation, never with bodyBytesOf alone', () => {
    // bodyBytesOf reads a body whole, without a limit on how many are held at
    // once or a pace; bodyReads counts it for its account, its operator and
    // the instance, and cuts off one that stalls.
    const bare = readdirSync(sources, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .filter((name) => /\bbodyBytesOf\s*\(/.test(readFileSync(join(sources, name), 'utf8')))

    expect(bare).toEqual([])
  })
})

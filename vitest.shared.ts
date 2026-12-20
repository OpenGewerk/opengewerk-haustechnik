import { mergeConfig } from 'vitest/config'
import { shared as foundation } from './upstream/opengewerk/vitest.shared.js'

// One base for every package, and the same one the foundation tests with: the
// file pattern, no globals, mocks cleared between tests. Handed on from here so
// that the path into the submodule is written down once.
//
// Coverage stays off unless asked for with `--coverage`. These are the settings
// of the foundation, written out here because the commit the submodule stands
// on does not have them yet. Once it has, this block goes: merging two lists
// joins them, and every report would be written twice.
export const shared = mergeConfig(foundation, {
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text', 'cobertura'],
      include: ['src/**/*.{ts,tsx}'],
    },
  },
})

export default shared

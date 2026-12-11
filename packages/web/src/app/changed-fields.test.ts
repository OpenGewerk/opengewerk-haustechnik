import { describe, expect, it } from 'vitest'

import { changedFields } from './changed-fields.js'

describe('what a dialog sends when it changes a record (#671)', () => {
  const before = {
    description: 'Tür klemmt',
    defectClass: 'probe.slight',
    dueOn: '2026-10-18',
    note: null,
    calendar: { rhythm: 'weekly', weekdays: [1] },
  }

  it('is nothing where nothing changed, null and a field never set alike', () => {
    expect(
      changedFields(
        { ...before, calendar: { weekdays: [1], rhythm: 'weekly' }, note: undefined },
        before,
      ),
    ).toEqual({})
  })

  it('is the one field that changed', () => {
    expect(changedFields({ ...before, description: 'Tür klemmt nachts' }, before)).toEqual({
      description: 'Tür klemmt nachts',
    })
  })

  it('takes the fields that belong together with the one of them that changed', () => {
    expect(
      changedFields({ ...before, defectClass: 'probe.severe' }, before, [['defectClass', 'dueOn']]),
    ).toEqual({ defectClass: 'probe.severe', dueOn: '2026-10-18' })
  })

  it('leaves the fields that belong together where none of them changed', () => {
    expect(
      changedFields({ ...before, description: 'Tür klemmt nachts' }, before, [
        ['defectClass', 'dueOn'],
      ]),
    ).toEqual({ description: 'Tür klemmt nachts' })
  })
})

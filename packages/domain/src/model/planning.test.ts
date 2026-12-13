import { describe, expect, it } from 'vitest'

import { isoWeekOf, nextWorkingDay } from './planning.js'

describe('the days of the board', () => {
  it('counts the calendar week after ISO 8601 from any day of it', () => {
    expect(isoWeekOf('2026-12-14')).toBe(51)
    expect(isoWeekOf('2026-12-18')).toBe(51)
    expect(isoWeekOf('2026-12-28')).toBe(53)
    expect(isoWeekOf('2027-01-01')).toBe(53)
    expect(isoWeekOf('2027-01-04')).toBe(1)
    expect(isoWeekOf('2027-01-08')).toBe(1)
    expect(isoWeekOf('0001-01-01')).toBe(1)
  })

  it('goes from a day to the next working day and back, over the weekend', () => {
    expect(nextWorkingDay('2026-12-15', 1)).toBe('2026-12-16')
    expect(nextWorkingDay('2026-12-18', 1)).toBe('2026-12-21')
    expect(nextWorkingDay('2026-12-21', -1)).toBe('2026-12-18')
  })
})

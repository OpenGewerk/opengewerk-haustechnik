import { describe, expect, it } from 'vitest'

import { distinctRoomTitles, keyLocksWords } from './key.js'
import type { RoomId } from './location.js'

/** The rooms of a key as a person tells them apart (#704). */
describe('the titles of the rooms of a key', () => {
  const room = (id: string, title: string, building: string | null, floor: string | null) => ({
    id,
    title,
    building,
    floor,
  })

  it('leave a name only one room has as it is', () => {
    expect(
      distinctRoomTitles([
        room('r-1', 'E.14 Heizraum', 'Schulhaus', 'Erdgeschoss'),
        room('r-2', 'E.10 Hausmeister', 'Schulhaus', 'Erdgeschoss'),
      ]),
    ).toEqual(
      new Map([
        ['r-1', 'E.14 Heizraum'],
        ['r-2', 'E.10 Hausmeister'],
      ]),
    )
  })

  it('say the building of a name two rooms share, and the floor where that is not enough', () => {
    expect(
      distinctRoomTitles([
        room('r-1', 'E.14 Heizraum', 'Turnhalle', 'Erdgeschoss'),
        room('r-2', 'E.14 Heizraum', 'Schulhaus', 'Erdgeschoss'),
        room('r-3', 'E.14 Heizraum', 'Schulhaus', 'Obergeschoss'),
      ]),
    ).toEqual(
      new Map([
        ['r-1', 'E.14 Heizraum (Turnhalle)'],
        ['r-2', 'E.14 Heizraum (Schulhaus, Erdgeschoss)'],
        ['r-3', 'E.14 Heizraum (Schulhaus, Obergeschoss)'],
      ]),
    )
  })

  it('count what is still shared, as a room named as another is told apart', () => {
    expect(
      distinctRoomTitles([
        room('r-1', 'E.14 Heizraum', 'Schulhaus', 'Erdgeschoss'),
        room('r-2', 'E.14 Heizraum', 'Schulhaus', 'Obergeschoss'),
        room('r-3', 'E.14 Heizraum (Schulhaus, Erdgeschoss)', 'Schulhaus', 'Erdgeschoss'),
      ]),
    ).toEqual(
      new Map([
        ['r-1', 'E.14 Heizraum (Schulhaus, Erdgeschoss)'],
        ['r-2', 'E.14 Heizraum (Schulhaus, Obergeschoss)'],
        ['r-3', 'E.14 Heizraum (Schulhaus, Erdgeschoss) (2)'],
      ]),
    )
  })

  it('count past a name another room has already', () => {
    expect(
      distinctRoomTitles([
        room('r-1', 'Heizraum', null, null),
        room('r-2', 'Heizraum', null, null),
        room('r-3', 'Heizraum (2)', null, null),
      ]),
    ).toEqual(
      new Map([
        ['r-1', 'Heizraum'],
        ['r-2', 'Heizraum (3)'],
        ['r-3', 'Heizraum (2)'],
      ]),
    )
  })

  it('keep a name as it is where nothing about the room is known', () => {
    expect(
      distinctRoomTitles([
        room('r-1', 'E.14 Heizraum', null, null),
        room('r-2', 'E.14 Heizraum', 'Schulhaus', null),
      ]),
    ).toEqual(
      new Map([
        ['r-1', 'E.14 Heizraum'],
        ['r-2', 'E.14 Heizraum (Schulhaus)'],
      ]),
    )
  })
})

describe('what a key locks, in words (#705)', () => {
  it('counts the rooms out of sight, also of a key for every room', () => {
    const room = { id: 'r-1' as RoomId, name: 'E.14 Heizraum' }

    expect(keyLocksWords({ locksEveryRoom: true, rooms: [], hiddenRooms: 0 })).toBe(
      'alle Räume der Liegenschaft',
    )
    expect(keyLocksWords({ locksEveryRoom: true, rooms: [], hiddenRooms: 1 })).toBe(
      'alle Räume der Liegenschaft, davon 1 Raum in einem anderen Bereich',
    )
    expect(keyLocksWords({ locksEveryRoom: false, rooms: [room], hiddenRooms: 2 })).toBe(
      'E.14 Heizraum, 2 Räume in anderen Bereichen',
    )
  })
})

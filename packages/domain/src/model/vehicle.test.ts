import { describe, expect, it } from 'vitest'

import { storeLine, vehicleLimits, vehicleProblems } from './vehicle.js'

describe('a vehicle as a store (#653)', () => {
  it('carries a plate of at most twelve characters, without spaces at its edges', () => {
    expect(vehicleProblems({ vehicle: true, plate: 'HD-HT 214', userId: null })).toEqual({})
    expect(vehicleProblems({ vehicle: true, plate: 'H'.repeat(vehicleLimits.plate) })).toEqual({})
    expect(
      vehicleProblems({ vehicle: true, plate: 'H'.repeat(vehicleLimits.plate + 1) }),
    ).toHaveProperty('plate')
    expect(vehicleProblems({ vehicle: true, plate: ' HD-HT 214' })).toHaveProperty('plate')
    expect(vehicleProblems({ vehicle: true, plate: '' })).toEqual({
      plate: 'Ein Fahrzeug braucht sein Kennzeichen.',
    })
    expect(vehicleProblems({ vehicle: true })).toHaveProperty('plate')
  })

  it('has neither plate nor person where it is a store in a room', () => {
    expect(vehicleProblems({ vehicle: false, plate: null, userId: null })).toEqual({})
    expect(vehicleProblems({ vehicle: false, plate: 'HD-HT 214' })).toHaveProperty('plate')
    expect(vehicleProblems({ vehicle: false, userId: 'u-tech' })).toHaveProperty('userId')
  })

  it('is a vehicle or not, and its person is named by an id', () => {
    expect(vehicleProblems({ vehicle: 'true', plate: 'HD-HT 214' })).toHaveProperty('vehicle')
    expect(
      vehicleProblems({ vehicle: true, plate: 'HD-HT 214', userId: ['u-tech'] }),
    ).toHaveProperty('userId')
  })

  it('names a vehicle with its plate in a line, a store in a room by its name', () => {
    expect(storeLine({ name: 'Transporter', vehicle: true, plate: 'HD-HT 214' })).toBe(
      'Transporter (HD-HT 214)',
    )
    expect(storeLine({ name: 'Hauptlager', vehicle: false, plate: null })).toBe('Hauptlager')
  })
})

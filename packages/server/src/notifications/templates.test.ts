import { describe, expect, it } from 'vitest'

import { instanceUpdatedMessage } from './templates.js'

describe('the mail about an update of the instance (#631)', () => {
  const facts = {
    name: 'Lea Leitung',
    version: '0.2.9',
    from: '0.2.8',
    succeeded: false,
    step: 'migration' as const,
    reason: null,
    by: 'Lea Leitung',
    startedAt: new Date('2026-11-24T02:14:00Z'),
    link: 'https://instanz.example.de',
    application: 'OpenGewerk Haustechnik',
  }

  it('says where a run stopped and what that left behind, under the name of this application', () => {
    const text = instanceUpdatedMessage(facts)

    expect(text.subject).toBe(
      'Die Aktualisierung von OpenGewerk Haustechnik auf 0.2.9 ist abgebrochen',
    )
    expect(text.body).toContain('deiner Instanz von OpenGewerk Haustechnik auf Fassung 0.2.9')
    expect(text.body).toContain('bei der Migration der Datenbank abgebrochen')
    expect(text.body).toContain('Die Datenbank steht auf dem Stand davor')
    expect(text.body.endsWith('-- \nOpenGewerk Haustechnik')).toBe(true)
  })

  it('claims no state of the database for a run that went away without saying how it ended', () => {
    const text = instanceUpdatedMessage({ ...facts, reason: 'vanished' })

    expect(text.body).toContain('ohne zu sagen, wie er endete')
    expect(text.body).not.toContain('Stand davor')
  })

  it('says that a run went through, from which version to which', () => {
    const text = instanceUpdatedMessage({ ...facts, succeeded: true })

    expect(text.subject).toBe('OpenGewerk Haustechnik ist auf Fassung 0.2.9 aktualisiert')
    expect(text.body).toContain('Die Instanz läuft jetzt mit 0.2.9, vorher mit 0.2.8.')
  })
})

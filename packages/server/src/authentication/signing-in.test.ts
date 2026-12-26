import {
  missingRight,
  rights,
  rightsOfRoles,
  tenantNameMaxLength,
  type TenantId,
} from '@opengewerk/haustechnik-domain'
import {
  authenticationPath,
  largestAuthenticationBodyBytes,
  newId,
  sweepSignIns,
} from '@opengewerk/platform-server'
import { currentCode } from '@opengewerk/platform-server/testing'
import type { Pool } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  cookiesOf,
  type TestInstance,
  testInstance,
  testOrigin,
  testSetupCode,
} from '../api/test-instance.js'
import { applicationDatabaseUrl, connect, resetToMigrated } from '../database/test-database.js'
import { access, addStaffMember } from './access.js'

// The way into an instance of this application, from an empty database to
// somebody at work, with a real session at every step. The mechanism is the
// foundation's and tested there in every direction. This walks it once with
// the database, the roles and the words of this application, because that is
// the first time the three meet: a migration that lacked something the
// authentication needs, or a role bound wrongly, would show here and nowhere
// before an installation.

const password = 'a password long enough for a test'
const secondFactorWall =
  'Für diese Rolle ist ein zweiter Faktor Pflicht. Bitte eine Authenticator-App ' +
  'einrichten oder mit einem Passkey anmelden.'

const firstRun = {
  setupCode: testSetupCode,
  company: 'Klinikum Musterstadt',
  name: 'Erika Beispiel',
  email: 'leitung@klinikum.example',
  password,
}

let admin: Pool
let instance: TestInstance

beforeAll(async () => {
  admin = await connect()
})

beforeEach(async () => {
  await resetToMigrated()
})

afterEach(async () => {
  await instance.close()
})

afterAll(async () => {
  await admin.end()
})

/** Runs the first run through its route and says which tenant came of it. */
async function setUp(): Promise<TenantId> {
  const answer = await instance.http().post('/setup').set('origin', testOrigin).send(firstRun)

  expect(answer.status).toBe(201)

  return (answer.body as { tenantId: TenantId }).tenantId
}

describe('an instance nobody has used yet', () => {
  beforeEach(async () => {
    instance = await testInstance(applicationDatabaseUrl())
  })

  it('says that it needs setting up, and after the first run that it does not', async () => {
    expect((await instance.http().get('/setup').expect(200)).body).toEqual({ needed: true })

    await setUp()

    expect((await instance.http().get('/setup').expect(200)).body).toEqual({ needed: false })
  })

  it('is set up once and refuses a second run', async () => {
    await setUp()

    const again = await instance
      .http()
      .post('/setup')
      .set('origin', testOrigin)
      .send({ ...firstRun, company: 'Ein zweiter Betreiber', email: 'zweite@klinikum.example' })
      .expect(409)

    expect((again.body as { message: string }).message).toBe(
      'Diese Instanz ist bereits eingerichtet.',
    )

    const { rows } = await admin.query('select name from tenants')

    expect(rows).toEqual([{ name: 'Klinikum Musterstadt' }])
  })

  it('refuses a name for the tenant with the sentence of this application', async () => {
    const refused = await instance
      .http()
      .post('/setup')
      .set('origin', testOrigin)
      .send({ ...firstRun, company: 'x'.repeat(tenantNameMaxLength + 1) })
      .expect(400)

    expect((refused.body as { message: string }).message).toBe(
      `Der Name des Betreibers ist länger als ${String(tenantNameMaxLength)} Zeichen.`,
    )
    expect((await instance.http().get('/setup')).body).toEqual({ needed: true })
  })

  it('is not set up without the code from the server', async () => {
    await instance
      .http()
      .post('/setup')
      .set('origin', testOrigin)
      .send({ ...firstRun, setupCode: 'WXYZ-WXYZ' })
      .expect(403)

    expect((await instance.http().get('/setup')).body).toEqual({ needed: true })
  })
})

describe('whoever leads a tenant', () => {
  let tenantId: TenantId
  let cookies: string

  beforeEach(async () => {
    instance = await testInstance(applicationDatabaseUrl())
    tenantId = await setUp()
    cookies = await instance.signIn(firstRun.email, password)
  })

  it('is told, before choosing, what the role is called and what it may do', async () => {
    const answer = await instance.http().get('/auth/tenants').set('cookie', cookies).expect(200)

    expect(answer.body).toEqual([
      {
        id: tenantId,
        name: 'Klinikum Musterstadt',
        roles: ['management'],
        roleLabels: ['Leitung'],
        rights: [...rights],
        secondFactor: true,
      },
    ])
  })

  /**
   * Section 3 of the concept: the second factor is compulsory for whoever
   * leads. It hangs on the role and is asked at every request, so somebody
   * who signed in with the password alone gets as far as the choice of tenant
   * and no further.
   */
  it('gets nowhere in the tenant with the password alone', async () => {
    await instance.chooseTenant(cookies, tenantId)

    const refused = await instance.http().get('/staff').set('cookie', cookies).expect(403)

    expect((refused.body as { message: string }).message).toBe(secondFactorWall)
  })

  /**
   * The second factor is the session's and not the account's (#360): a
   * session that began with the password alone stays at the wall when the
   * account has the app afterwards, as an account given the app while the
   * session stood. Only a sign in with the code carries it.
   */
  it('gets nowhere with a session of the password alone, also once the account has the app (#360)', async () => {
    await instance.chooseTenant(cookies, tenantId)
    await admin.query('update auth_users set two_factor_enabled = true where email = $1', [
      firstRun.email,
    ])

    const refused = await instance.http().get('/staff').set('cookie', cookies).expect(403)

    expect((refused.body as { message: string }).message).toBe(secondFactorWall)
  })

  it('works once an authenticator app is set up, and is asked for its code from then on', async () => {
    await instance.chooseTenant(cookies, tenantId)

    const withSecondFactor = await instance.setUpSecondFactor(cookies, password)
    const list = await instance
      .http()
      .get('/staff')
      .set('cookie', withSecondFactor.cookies)
      .expect(200)

    expect((list.body as { email: string }[]).map((entry) => entry.email)).toEqual([firstRun.email])

    // The next sign in with the password is not one yet.
    const next = await instance
      .authenticate('/sign-in/email')
      .send({ email: firstRun.email, password })
      .expect(200)

    expect((next.body as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(true)
  })
})

describe('somebody who does not lead', () => {
  it('works with the password alone, and holds what the role gives and no more', async () => {
    instance = await testInstance(applicationDatabaseUrl())

    const tenantId = await setUp()

    await addStaffMember(instance.authentication, instance.database, {
      email: 'technik@klinikum.example',
      name: 'Max Beispiel',
      password,
      tenantId,
      roles: ['technician'],
    })

    const cookies = await instance.signIn('technik@klinikum.example', password)
    const choices = await instance.http().get('/auth/tenants').set('cookie', cookies).expect(200)

    expect(choices.body).toEqual([
      {
        id: tenantId,
        name: 'Klinikum Musterstadt',
        roles: ['technician'],
        roleLabels: ['Haustechnik'],
        rights: [...rightsOfRoles(['technician'])],
        secondFactor: false,
      },
    ])

    await instance.chooseTenant(cookies, tenantId)

    // Stopped by the missing right and not by the second factor: the wall is
    // the role's, and this role has none.
    const refused = await instance.http().get('/staff').set('cookie', cookies).expect(403)

    expect((refused.body as { message: string }).message).toBe(missingRight('membership.read'))
  })

  /**
   * The end of an access (#356): after the last day the person gets in
   * nowhere, on the device that was signed in as on a new one, and the device
   * no longer syncs. Nobody did anything for it on the day.
   */
  it('gets in nowhere the day after the last day, and the device that was signed in no longer syncs', async () => {
    instance = await testInstance(applicationDatabaseUrl())

    const tenantId = await setUp()
    const { userId } = await addStaffMember(instance.authentication, instance.database, {
      email: 'technik@klinikum.example',
      name: 'Max Beispiel',
      password,
      tenantId,
      roles: ['technician'],
    })
    const cookies = await instance.signIn('technik@klinikum.example', password)

    await instance.chooseTenant(cookies, tenantId)
    await instance.http().get('/sync').set('cookie', cookies).expect(200)

    await admin.query(
      `update memberships set last_day = (now() at time zone 'Europe/Berlin')::date - 1
        where tenant_id = $1 and user_id = $2`,
      [tenantId, userId],
    )

    const refused = await instance.http().get('/sync').set('cookie', cookies).expect(403)

    expect((refused.body as { message: string }).message).toBe(access.sentences.endedInTenant)
    await instance.http().get('/properties').set('cookie', cookies).expect(403)

    // Signed in again, the operator is not offered.
    const again = await instance.signIn('technik@klinikum.example', password)

    expect(
      (await instance.http().get('/auth/tenants').set('cookie', again).expect(200)).body,
    ).toEqual([])
  })
})

/**
 * What a change of tenant leaves to be written down (opengewerk#1377): the
 * deletion concept promises that the note of it goes once it is done.
 */
describe('what a change of the sign in leaves to be written down', () => {
  /** Runs the work while no stretch at an operator can be closed. */
  async function whileNoneCloses(work: () => Promise<void>): Promise<void> {
    await admin.query(`
      create function refused_by_a_test() returns trigger language plpgsql
        as $$ begin raise exception 'refused by a test'; end $$;
      create trigger refused_by_a_test before update on tenant_sessions
        for each row execute function refused_by_a_test()`)

    const complaints = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    try {
      await work()
    } finally {
      complaints.mockRestore()
      await admin.query(
        'drop trigger refused_by_a_test on tenant_sessions; drop function refused_by_a_test()',
      )
    }
  }

  async function left(tenantId: TenantId) {
    const { rows } = await admin.query(
      `select (select count(*)::int from auth_verifications
                where identifier like 'stretches-to-close:%') as notes,
              (select count(*)::int from tenant_sessions
                where tenant_id = $1 and ended_at is null) as open`,
      [tenantId],
    )

    return rows[0] as { readonly notes: number; readonly open: number }
  }

  /** When the one note there is says the stretches ended. */
  async function notedAt(): Promise<string | undefined> {
    const { rows } = await admin.query<{ at: string }>(
      `select value::jsonb ->> 'at' as at from auth_verifications
        where identifier like 'stretches-to-close:%'`,
    )

    expect(rows).toHaveLength(1)

    return rows[0]?.at
  }

  /** The stretches at the tenant nobody has closed yet. */
  async function openAt(tenantId: TenantId): Promise<readonly string[]> {
    const { rows } = await admin.query<{ id: string }>(
      'select id from tenant_sessions where tenant_id = $1 and ended_at is null',
      [tenantId],
    )

    return rows.map(({ id }) => id)
  }

  /** How each of the stretches was written down as ended: why, by whom, and whether when the note says. */
  async function writtenDown(stretches: readonly string[], at: string | undefined) {
    const { rows } = await admin.query(
      `select a.reason, a.user_id = t.user_id as "bySelf", t.ended_at = date_trunc('milliseconds', $2::timestamptz) as "asNoted"
         from tenant_sessions t
         left join audit_entries a
           on a.table_name = 'tenant_sessions' and a.record_id = t.id and a.field = 'ended_at'
        where t.id = any($1)`,
      [stretches, at],
    )

    return rows
  }

  it('writes down later what could not be closed with a change of tenant, and forgets the note with it', async () => {
    instance = await testInstance(applicationDatabaseUrl())

    const first = await setUp()
    const second = newId<'tenant'>() as TenantId

    await admin.query("insert into tenants (id, name) values ($1, 'Stadtwerke Musterstadt')", [
      second,
    ])
    await admin.query(
      `insert into tenant_roles (tenant_id, key, label, rights, leads, second_factor, offered_rights)
       select $2, key, label, rights, leads, second_factor, offered_rights
         from tenant_roles where tenant_id = $1 and key = 'technician'`,
      [first, second],
    )

    for (const tenantId of [first, second]) {
      await addStaffMember(instance.authentication, instance.database, {
        email: 'technik@klinikum.example',
        name: 'Max Beispiel',
        password,
        tenantId,
        roles: ['technician'],
      })
    }

    const cookies = await instance.signIn('technik@klinikum.example', password)

    await instance.chooseTenant(cookies, first)
    await whileNoneCloses(() => instance.chooseTenant(cookies, second))

    expect(await left(first)).toEqual({ notes: 1, open: 1 })

    const at = await notedAt()

    // A run that cannot close them either fails, and leaves the note for the next.
    await whileNoneCloses(() =>
      expect(sweepSignIns(instance.database)).rejects.toThrow('tenant_sessions'),
    )
    expect(await left(first)).toEqual({ notes: 1, open: 1 })
    expect(await notedAt()).toEqual(at)

    const stretches = await openAt(first)

    await sweepSignIns(instance.database)

    expect(await left(first)).toEqual({ notes: 0, open: 0 })
    // The operator changed to stays open.
    expect(await left(second)).toEqual({ notes: 0, open: 1 })

    // Written down with when it was and why, and not only closed.
    expect(await writtenDown(stretches, at)).toEqual([
      { reason: 'session.switch', bySelf: true, asNoted: true },
    ])
  })

  it('writes down later that new recovery codes ended the other sessions, and forgets the note with it', async () => {
    instance = await testInstance(applicationDatabaseUrl())

    const tenantId = await setUp()
    const { cookies: here, totpUri } = await instance.setUpSecondFactor(
      await instance.signIn(firstRun.email, password),
      password,
    )
    // Two of them, for each is to be written down.
    const others: string[] = []

    for (let each = 0; each < 2; each += 1) {
      const elsewhere = cookiesOf(
        await instance
          .authenticate('/two-factor/verify-totp', await instance.signIn(firstRun.email, password))
          .send({ code: await currentCode(totpUri) })
          .expect(200),
      )

      await instance.chooseTenant(elsewhere, tenantId)
      others.push(elsewhere)
    }

    const before = await left(tenantId)

    await instance
      .authenticate('/reconfirm', here)
      .send({ password, code: await currentCode(totpUri) })
      .expect(200)

    let renewed = ''

    await whileNoneCloses(async () => {
      renewed = cookiesOf(
        await instance
          .authenticate('/two-factor/generate-backup-codes', here)
          .send({ password })
          .expect(200),
      )
    })

    // Whoever renewed them stays signed in, and only there.
    const known = async (cookies: string) =>
      (await instance.http().get('/auth/tenants').set('cookie', cookies)).status
    const still = renewed === '' ? here : renewed

    expect(await Promise.all([still, ...others].map(known))).toEqual([200, 401, 401])
    expect(await left(tenantId)).toEqual({ notes: 1, open: before.open })

    const at = await notedAt()

    // A run that cannot close them either fails, and leaves the note for the next.
    await whileNoneCloses(() =>
      expect(sweepSignIns(instance.database)).rejects.toThrow('tenant_sessions'),
    )
    expect(await left(tenantId)).toEqual({ notes: 1, open: before.open })
    expect(await notedAt()).toEqual(at)

    const stretches = await openAt(tenantId)

    expect(stretches.length).toBeGreaterThan(1)
    await sweepSignIns(instance.database)

    expect(await left(tenantId)).toEqual({ notes: 0, open: 0 })

    // Each of them once, and none only closed.
    expect(await writtenDown(stretches, at)).toEqual(
      stretches.map(() => ({ reason: 'recovery-codes.renew', bySelf: true, asNoted: true })),
    )
    expect(await Promise.all([still, ...others].map(known))).toEqual([200, 401, 401])
  })
})

/**
 * The routes of the sign in are mounted here as an instance mounts them
 * (`mountAuthentication`, #360): behind the limit of their bodies, which
 * holds before the library reads anything and before anybody is known.
 */
describe('the routes of the sign in', () => {
  it('read no body above their limit, and take one below it to the library', async () => {
    instance = await testInstance(applicationDatabaseUrl())

    const tooLarge = await instance
      .authenticate('/sign-in/email')
      .send({
        email: 'leitung@klinikum.example',
        password: 'x'.repeat(largestAuthenticationBodyBytes),
      })
      .expect(413)

    expect((tooLarge.body as { message: string }).message).toBe(
      'Diese Anfrage ist zu groß für die Anmeldung.',
    )

    // A body of the usual size gets to the library, which answers for itself.
    await instance
      .authenticate('/sign-in/email')
      .send({ email: 'leitung@klinikum.example', password })
      .expect(401)
  })
})

describe('a closed instance', () => {
  it('has no way in and recognises nobody', async () => {
    instance = await testInstance(applicationDatabaseUrl(), { closed: true })

    await instance.http().get('/setup').expect(404)
    await instance.http().post('/setup').set('origin', testOrigin).send(firstRun).expect(404)
    await instance
      .http()
      .post(`${authenticationPath}/sign-in/email`)
      .set('origin', testOrigin)
      .send({ email: firstRun.email, password })
      .expect(404)
    await instance.http().get('/staff').expect(401)

    const { rows } = await admin.query('select name from tenants')

    expect(rows).toEqual([])
  })
})

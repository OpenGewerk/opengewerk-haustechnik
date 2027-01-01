import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UnprocessableEntityException,
} from '@nestjs/common'
import {
  byNameIn,
  type KeyCopyId,
  keyCopyName,
  type KeyIssue,
  type KeyIssueId,
  keyIssueOverdue,
  type KeyOverviewEntry,
  keyOverviewLabels,
  keyReturnProblems,
  type OwnKeyEntry,
} from '@opengewerk/haustechnik-domain'
import {
  accountsOf,
  CurrentIdentity,
  Database,
  isUniqueViolation,
  isUuid,
  pick,
  RequiresMembership,
  tableAnswer,
  tableFormatOf,
  type TenantTransaction,
} from '@opengewerk/platform-server'
import { memberships, tenantRoles } from '@opengewerk/platform-server/schema'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'

import {
  contractors,
  keyCopies,
  keyIssues,
  keyReturns,
  keys,
  lockingSystems,
  properties,
} from '../database/schema/index.js'
import { stateFingerprint } from '../evidence/fingerprint.js'
import {
  freezeKeyIssue,
  keyIssueFormProblems,
  KeyIssueRefusal,
  keyPeople,
  refuseKeyIssue,
} from '../keys/issues.js'
import { keyReceiptPrintJob } from '../prints/record-page.js'
import { dayInGermany } from '../today.js'
import { RequiresPermission } from './authorization.js'
import { heldKey } from './keys.controller.js'
import type { Asking } from './places.js'
import { pdf, Printer } from './prints.controller.js'

// Handing out a copy of a key and taking it back in the office (#656,
// section 4.13 of the concept), and the receipt as a PDF. Handing out and
// taking back is for whoever may (`key.issue`, from the Objektleitung on),
// within the own areas, which the database decides; the receipt is read by
// whoever reads the keys. A device hands out through the sync, with the same
// rules (`sync/signatures.ts`).

const missingIssue = 'Diese Ausgabe gibt es nicht oder nicht in deinen Bereichen.'
const unknownAccount = 'Unbekanntes Konto'

/** The first sentence of the rules of a form, as the answer of the route. */
function refuseFirst(problems: Readonly<Record<string, string>>): void {
  const [problem] = Object.values(problems)

  if (problem !== undefined) {
    throw new UnprocessableEntityException(problem)
  }
}

/** A refusal of the copy or the person as the answer of the route. */
function refusalOf(error: unknown): never {
  if (error instanceof KeyIssueRefusal) {
    throw error.about === 'copy'
      ? new ConflictException(error.message)
      : new UnprocessableEntityException(error.message)
  }

  throw error
}

/** The moment a form names, or the sentence that it names none. */
function momentOf(value: unknown): Date {
  const moment = typeof value === 'string' ? new Date(value) : new Date(Number.NaN)

  if (Number.isNaN(moment.getTime())) {
    throw new BadRequestException('signedAt ist der Zeitpunkt der Unterschrift.')
  }

  return moment
}

/** A copy of a key handed out at the page of the key, with the signature taken in the browser. */
@Controller('keys/:keyId/copies/:copyId/issues')
export class KeyCopyIssuesController {
  constructor(private readonly database: Database) {}

  @Post()
  @RequiresPermission('key.issue')
  async create(
    @CurrentIdentity() identity: Asking,
    @Param('keyId') keyId: string,
    @Param('copyId') copyId: string,
    @Body() body: unknown,
  ): Promise<{ readonly id: KeyIssueId }> {
    const said = pick(body, [
      'recipientKind',
      'recipientUserId',
      'contractorId',
      'personName',
      'dueOn',
      'path',
      'signedAt',
      'deviceInfo',
    ] as const)
    const signedAt = momentOf(said.signedAt)

    // Signed now, in the browser: not a moment of a device that was away.
    if (Math.abs(signedAt.getTime() - Date.now()) > 10 * 60 * 1000) {
      throw new UnprocessableEntityException('Die Unterschrift ist eben gegeben worden.')
    }

    refuseFirst(keyIssueFormProblems(said, dayInGermany(signedAt)))

    // Who hands it out and, for a person of the operator, who gets it: both
    // stand on the receipt by the name of their account.
    const accounts = await accountsOf(
      this.database,
      said.recipientKind === 'staff' && typeof said.recipientUserId === 'string'
        ? [identity.userId, said.recipientUserId]
        : [identity.userId],
      identity.userId,
    )

    if (!isUuid(copyId)) {
      throw new NotFoundException('Dieses Exemplar gibt es nicht oder nicht mehr.')
    }

    try {
      return await this.database.forTenant(identity, async (tx) => {
        const key = await heldKey(tx, keyId)
        const [copy] = await tx
          .select({ id: keyCopies.id })
          .from(keyCopies)
          .where(
            and(
              eq(keyCopies.id, copyId as KeyCopyId),
              eq(keyCopies.keyId, key.id),
              isNull(keyCopies.deletedAt),
            ),
          )

        if (copy === undefined) {
          throw new NotFoundException('Dieses Exemplar gibt es nicht oder nicht mehr.')
        }

        await refuseKeyIssue(tx, {
          copyId: copy.id,
          recipientKind: said.recipientKind,
          recipientUserId: said.recipientUserId,
          contractorId: said.contractorId,
        })

        const staff = said.recipientKind === 'staff'
        const [made] = await tx
          .insert(keyIssues)
          .values({
            tenantId: identity.tenantId,
            copyId: copy.id,
            // Written over by the database from the copy and the request.
            keyId: key.id,
            propertyId: key.propertyId,
            areaId: key.areaId,
            issuedBy: identity.userId,
            recipientKind: staff ? 'staff' : 'contractor',
            recipientUserId: staff ? String(said.recipientUserId) : null,
            contractorId: staff ? null : (String(said.contractorId) as KeyIssue['contractorId']),
            personName: String(said.personName).trim(),
            dueOn: typeof said.dueOn === 'string' && said.dueOn !== '' ? said.dueOn : null,
            path: String(said.path),
            signedAt,
            deviceInfo:
              typeof said.deviceInfo === 'string' && said.deviceInfo.trim() !== ''
                ? said.deviceInfo.trim()
                : null,
          })
          .returning({ id: keyIssues.id })

        if (made === undefined) {
          throw new Error('The handing out was not written')
        }

        await freezeKeyIssue(tx, made.id, (userId) => accounts.get(userId)?.name ?? unknownAccount)

        return { id: made.id }
      })
    } catch (error) {
      refusalOf(error)
    }
  }
}

/**
 * A handing out once it is there: taking the copy back or recording it as
 * lost, the receipt as a PDF, and the people of the operator to hand a copy
 * to.
 */
/**
 * Every copy handed out and not back, and every copy lost, as the overview
 * lists them (#657), in the areas of the transaction; the newest first.
 */
async function overviewOf(tx: TenantTransaction, today: string): Promise<KeyOverviewEntry[]> {
  const rows = await tx
    .select({
      issue: keyIssues,
      ended: keyReturns.kind,
      copyLostAt: keyCopies.lostAt,
      copyDeletedAt: keyCopies.deletedAt,
      key: { id: keys.id, number: keys.number, name: keys.name },
      system: { id: lockingSystems.id, name: lockingSystems.name },
      property: { id: properties.id, name: properties.name },
      firm: contractors.name,
    })
    .from(keyIssues)
    .innerJoin(keyCopies, eq(keyCopies.id, keyIssues.copyId))
    .innerJoin(keys, eq(keys.id, keyIssues.keyId))
    .innerJoin(lockingSystems, eq(lockingSystems.id, keys.lockingSystemId))
    .innerJoin(properties, eq(properties.id, keyIssues.propertyId))
    .leftJoin(keyReturns, eq(keyReturns.issueId, keyIssues.id))
    .leftJoin(contractors, eq(contractors.id, keyIssues.contractorId))
    .where(and(isNull(keyIssues.deletedAt), isNull(keyCopies.deletedAt)))
    .orderBy(desc(keyIssues.createdAt), desc(keyIssues.id))
  const rolesOf = await staffRoles(
    tx,
    rows.flatMap((row) => (row.issue.recipientUserId === null ? [] : [row.issue.recipientUserId])),
  )

  return rows.flatMap((row): KeyOverviewEntry[] => {
    const lost = row.ended === 'lost' && row.copyLostAt !== null

    if (row.ended !== null && !lost) {
      return []
    }

    return [
      {
        issueId: row.issue.id,
        copyId: row.issue.copyId,
        copy: row.issue.state?.copy ?? keyCopyName(row.key.number, 0),
        key: row.key,
        system: row.system,
        property: row.property,
        recipient: row.issue.state?.recipient ?? row.issue.personName,
        // A person of the operator by the name of the account, as the receipt has it.
        person:
          row.issue.recipientUserId === null
            ? row.issue.personName
            : (row.issue.state?.recipient ?? row.issue.personName),
        detail:
          row.issue.recipientUserId === null
            ? row.firm
            : (rolesOf.get(row.issue.recipientUserId) ?? null),
        since: row.issue.signedAt.toISOString(),
        dueOn: row.issue.dueOn,
        state: lost ? 'lost' : keyIssueOverdue(row.issue, false, today) ? 'overdue' : 'out',
      },
    ]
  })
}

/** The roles of the people of the operator by their names, "Haustechnik", for the overview. */
async function staffRoles(
  tx: TenantTransaction,
  userIds: readonly string[],
): Promise<Map<string, string>> {
  if (userIds.length === 0) {
    return new Map()
  }

  const members = await tx
    .select({ userId: memberships.userId, roles: memberships.roles })
    .from(memberships)
    .where(inArray(memberships.userId, [...new Set(userIds)]))
  const labels = new Map(
    (await tx.select({ key: tenantRoles.key, label: tenantRoles.label }).from(tenantRoles)).map(
      (role) => [role.key, role.label],
    ),
  )

  return new Map(
    members.map((member) => [
      member.userId,
      member.roles.map((role) => labels.get(role) ?? role).join(', '),
    ]),
  )
}

@Controller('key-issues')
export class KeyIssuesController {
  constructor(
    private readonly database: Database,
    private readonly printer: Printer,
  ) {}

  /**
   * The overview of the keys (#657): every copy handed out and not back, and
   * every copy lost, in the areas of whoever asks, with who has it or had it
   * as the receipt says, since when and until when. From the Technische
   * Leitung on; no count per person and no ranking, only the copies.
   */
  @Get()
  @RequiresPermission('key.overview')
  overview(@CurrentIdentity() identity: Asking): Promise<KeyOverviewEntry[]> {
    return this.database.readingTenant(identity, (tx) => overviewOf(tx, dayInGermany()))
  }

  /** The same as a table, `?format=xlsx` or `csv`. */
  @Get('table')
  @RequiresPermission('key.overview')
  @Header('Cache-Control', 'no-store')
  table(
    @CurrentIdentity() identity: Asking,
    @Query() query: Record<string, unknown>,
  ): Promise<StreamableFile> {
    const format = tableFormatOf(query)
    const today = dayInGermany()
    // The narrowing of the screen (#657): a state, a property, a system; none, and all of it.
    const said = (name: string): string => {
      const value = query[name]

      if (value !== undefined && typeof value !== 'string') {
        throw new BadRequestException('Jede Eingrenzung steht einmal in der Anfrage.')
      }

      return value ?? ''
    }
    const state = said('state')
    // A uuid may come in capitals; the database writes it small.
    const propertyId = said('propertyId').toLowerCase()
    const systemId = said('systemId').toLowerCase()

    if (state !== '' && state !== 'overdue' && state !== 'lost') {
      throw new BadRequestException('Eingegrenzt wird auf überfällige oder verlorene Exemplare.')
    }

    if ((propertyId !== '' && !isUuid(propertyId)) || (systemId !== '' && !isUuid(systemId))) {
      throw new BadRequestException(
        'Liegenschaft und Schließanlage werden mit ihrer Kennung genannt.',
      )
    }

    const shown = (entry: KeyOverviewEntry) =>
      (state === '' || entry.state === state) &&
      (propertyId === '' || entry.property.id === propertyId) &&
      (systemId === '' || entry.system.id === systemId)

    return this.database.readingTenant(identity, async (tx) =>
      tableAnswer(
        {
          name: 'Ausgegebene Schlüssel',
          columns: [
            'Exemplar',
            'Schlüssel',
            'Schließanlage',
            'Liegenschaft',
            'Bei',
            'Seit',
            'Zurück bis',
            'Zustand',
          ],
          rows: (await overviewOf(tx, today))
            .filter(shown)
            .map((entry) => [
              entry.copy,
              entry.key.name,
              entry.system.name,
              entry.property.name,
              entry.recipient,
              dayInGermany(new Date(entry.since)),
              entry.dueOn ?? '',
              keyOverviewLabels[entry.state],
            ]),
        },
        format,
        today,
      ),
    )
  }

  /**
   * The copies the person asking has (#657), under "Konto": their own data,
   * which no right opens or closes, also in an area they do not see. The
   * database reads only the rows that name the person of the request.
   */
  @Get('mine')
  @RequiresMembership()
  mine(@CurrentIdentity() identity: Asking): Promise<OwnKeyEntry[]> {
    const today = dayInGermany()

    return this.database.readingTenant(identity, async (tx) => {
      const { rows } = await tx.execute<{
        issue_id: string
        copy: string | null
        key_name: string | null
        property: string | null
        signed_at: Date | string
        due_on: string | null
      }>(sql`select * from own_key_issues()`)

      return rows.map((row) => {
        const dueOn = row.due_on === null ? null : String(row.due_on).slice(0, 10)

        return {
          issueId: row.issue_id,
          copy: row.copy ?? '',
          keyName: row.key_name ?? '',
          property: row.property ?? '',
          since: new Date(row.signed_at).toISOString(),
          dueOn,
          overdue: keyIssueOverdue({ dueOn }, false, today),
        }
      })
    })
  }

  /** The people of the operator a copy can go to, by name. */
  @Get('people')
  @RequiresPermission('key.issue')
  async people(
    @CurrentIdentity() identity: Asking,
  ): Promise<readonly { readonly userId: string; readonly name: string }[]> {
    const members = await this.database.forTenant(identity, (tx) => keyPeople(tx))
    const accounts = await accountsOf(this.database, members, identity.userId)

    return members
      .map((userId) => ({
        userId,
        name: accounts.get(userId)?.name ?? unknownAccount,
      }))
      .sort((left, right) => byNameIn(left.name, right.name))
  }

  /**
   * The end of a handing out: back with the signature of whoever takes it
   * back, or lost with the reason, which marks the copy lost and blocks its
   * label. Once; the handing out itself stays as it is.
   */
  @Post(':id/return')
  @RequiresPermission('key.issue')
  async end(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ readonly id: string }> {
    const said = pick(body, ['kind', 'endedOn', 'path', 'lostReason'] as const)

    refuseFirst(keyReturnProblems(said, dayInGermany()))

    if (!isUuid(id)) {
      throw new NotFoundException(missingIssue)
    }

    try {
      return await this.database.forTenant(identity, async (tx) => {
        const [seen] = await tx
          .select({ keyId: keyIssues.keyId })
          .from(keyIssues)
          .where(and(eq(keyIssues.id, id as KeyIssueId), isNull(keyIssues.deletedAt)))

        if (seen === undefined) {
          throw new NotFoundException(missingIssue)
        }

        // The property, the system and the key, then the handing out.
        await heldKey(tx, seen.keyId)

        const [issue] = await tx
          .select()
          .from(keyIssues)
          .where(and(eq(keyIssues.id, id as KeyIssueId), isNull(keyIssues.deletedAt)))
          .for('share')

        if (issue === undefined) {
          throw new NotFoundException(missingIssue)
        }

        if (String(said.endedOn) < dayInGermany(issue.signedAt)) {
          throw new UnprocessableEntityException(
            'Zurück oder verloren ist ein Exemplar frühestens am Tag der Ausgabe.',
          )
        }

        const lost = said.kind === 'lost'
        const [made] = await tx
          .insert(keyReturns)
          .values({
            tenantId: identity.tenantId,
            issueId: issue.id,
            // Written over by the database from the handing out and the request.
            copyId: issue.copyId,
            propertyId: issue.propertyId,
            areaId: issue.areaId,
            recordedBy: identity.userId,
            kind: lost ? 'lost' : 'returned',
            endedOn: String(said.endedOn),
            path: lost ? null : String(said.path),
            lostReason: lost ? String(said.lostReason).trim() : null,
          })
          .returning({ id: keyReturns.id })

        return { id: made?.id ?? '' }
      })
    } catch (error) {
      if (isUniqueViolation(error, 'key_returns_once')) {
        throw new ConflictException('Diese Ausgabe ist schon beendet.')
      }

      throw error
    }
  }

  /** The receipt as a PDF, from the state frozen when it was signed, with the end where it has one. */
  @Get(':id/pdf')
  @RequiresPermission('key.read')
  async receipt(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: { setHeader(name: string, value: string): void },
  ): Promise<StreamableFile> {
    if (!isUuid(id)) {
      throw new NotFoundException(missingIssue)
    }

    const held = await this.database.forTenant(identity, async (tx) => {
      const [found] = await tx
        .select({ issue: keyIssues, ended: keyReturns })
        .from(keyIssues)
        .leftJoin(keyReturns, eq(keyReturns.issueId, keyIssues.id))
        .where(and(eq(keyIssues.id, id as KeyIssueId), isNull(keyIssues.deletedAt)))

      return found
    })

    if (held === undefined || held.issue.state === null) {
      throw new NotFoundException(missingIssue)
    }

    const { state, path } = held.issue
    const bytes = await this.printer.freshSigned(
      keyReceiptPrintJob(
        {
          state,
          path,
          ended: held.ended === null ? null : { kind: held.ended.kind, on: held.ended.endedOn },
        },
        stateFingerprint(state),
      ),
      identity,
    )

    return pdf(response as never, bytes, `Schlüsselquittung ${state.copy}`)
  }
}

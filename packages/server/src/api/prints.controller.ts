import {
  BadGatewayException,
  Controller,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  Param,
  Res,
  ServiceUnavailableException,
  StreamableFile,
  UnprocessableEntityException,
} from '@nestjs/common'
import {
  type ActivityId,
  type EvidenceId,
  type IsoDate,
  readEvidenceState,
  type RoundRecordId,
  type ServiceReportId,
  type StatedAnswer,
  type StatedCircuit,
  statedPointWords,
} from '@opengewerk/haustechnik-domain'
import {
  CurrentIdentity,
  Database,
  FILE_STORE,
  type FileStorage,
  fileRowFor,
  isUuid,
  type PrintJob,
  RENDERER,
  type Renderer,
  RendererBusyError,
  RendererUnavailableError,
  SIGNING,
  type SigningContext,
  instanceSigningKey,
  type TenantTransaction,
  UploadLimits,
} from '@opengewerk/platform-server'
import { files } from '@opengewerk/platform-server/schema'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'

import {
  activities,
  evidence,
  evidenceVoidings,
  prints,
  roundRecords,
  serviceReportRecords,
  serviceReports,
} from '../database/schema/index.js'
import { holdToWrite } from '../database/tenant-first.js'
import { serviceReportsOf } from '../activities/service-reports.js'
import { signPdf } from '../prints/pades.js'
import { photoForPrint } from '../prints/print-photo.js'
import { dayInGermany } from '../today.js'
import { carriedWith, type EvidenceAttachment } from '../prints/evidence-bundle.js'
import {
  evidencePrintJob,
  type PrintedPhoto,
  roundPrintJob,
  serviceReportPrintJob,
} from '../prints/record-page.js'
import { inSight } from './activities.controller.js'
import { RequiresPermission } from './authorization.js'
import type { Asking } from './places.js'

/** What a route needs of the answer: one header. */
interface Response {
  setHeader(name: string, value: string): void
}

/**
 * What a print is of: an evidence, as it is or declared invalid, a round, or
 * a service report, as it is or made invalid by a rejection (#324).
 */
type PrintOf =
  | { readonly evidenceId: EvidenceId; readonly voided: boolean }
  | {
      readonly activityId: ActivityId
      /** The handing in it is of (#518), and whether it is the first of the round. */
      readonly roundRecordId: RoundRecordId
      readonly first: boolean
    }
  | { readonly serviceReportId: ServiceReportId; readonly voided: boolean }

/**
 * Where the record of a print lies when it is kept: its property may have
 * gone to another area while the page was made. Null once the person asking
 * no longer sees it, and once it was emptied after its retention (#743): the
 * emptying took the prints there were and does not come for a later one. A
 * service report goes as a whole with its activity.
 */
async function placeNow(tx: TenantTransaction, of: PrintOf) {
  const [table, id] =
    'evidenceId' in of
      ? [evidence, of.evidenceId]
      : 'serviceReportId' in of
        ? [serviceReports, of.serviceReportId]
        : [activities, of.activityId]
  const { rows } = await tx.execute<{ property_id: string; area_id: string }>(
    'serviceReportId' in of
      ? sql`select property_id, area_id from ${table} where id = ${id}`
      : sql`select property_id, area_id from ${table} where id = ${id} and emptied_at is null`,
  )

  return rows[0] ?? null
}

/** The answer where what is printed left the sight of the person or was emptied while its print was made. */
class OutOfSight extends NotFoundException {}

/** The sentence when the instance has no renderer: the page says so instead of failing. */
export const noRenderer =
  'Auf dieser Instanz ist kein Dienst eingerichtet, der PDFs erzeugt. Der eingefrorene Stand bleibt unverändert; das PDF entsteht, sobald der Dienst läuft.'

/** The sentence when the renderer fails at a page. */
export const printFailed =
  'Das PDF ließ sich nicht erzeugen. Was dabei schiefging, steht im Protokoll des Servers.'

/**
 * The answer when the renderer fails at a page (#475): a fixed sentence, and
 * what went wrong in the log of the server. What the renderer says can carry
 * a part of the page and an address inside the installation; neither belongs
 * in the answer.
 */
export function renderFailed(error: unknown): BadGatewayException {
  console.error('Ein PDF ließ sich nicht erzeugen.', error)

  return new BadGatewayException(printFailed)
}

/**
 * The PDF of an evidence and of a round (section 2.6 of the concept, #111):
 * "das PDF entsteht beim ersten Abruf und liegt danach im inhaltsadressierten
 * Speicher. Ein späterer Export liest den eingefrorenen Stand und nie die
 * laufenden Daten." Made from the frozen state the first time it is asked
 * for, kept in the store under its hash with a row that says what it is of,
 * and handed out from there every time after: the same file byte for byte,
 * whatever changed in the records, the template or the account since. An
 * evidence declared invalid is printed once more, with the declaration.
 *
 * Reading is the right of the evidence and of the activities, in the areas of
 * the person asking.
 */
@Injectable()
export class Printer {
  constructor(
    private readonly database: Database,
    @Inject(FILE_STORE) private readonly store: FileStorage,
    @Inject(RENDERER) private readonly render: Renderer,
    private readonly limits: UploadLimits,
    @Optional()
    @Inject(SIGNING)
    private readonly signing?: SigningContext | null,
  ) {}

  /**
   * A PDF with a signature in it, signed by the instance (#457, section 2.6
   * of the concept), so that every PDF program shows a change made after.
   * An application without a key, as in a test of something else, hands the
   * bytes on as they are. A PDF that cannot be signed is not handed out
   * unsigned: the request fails.
   */
  async sign(bytes: Uint8Array): Promise<Uint8Array> {
    return this.signing
      ? signPdf(bytes, await instanceSigningKey(this.database, this.signing))
      : bytes
  }

  /**
   * The bytes of a print: the stored file once there is one, else made now,
   * stored, and noted. Two who ask at the same moment both render; the
   * unique index keeps the first, and the second hands out the file it kept.
   */
  async printed(identity: Asking, of: PrintOf, job: () => Promise<PrintJob>): Promise<Uint8Array> {
    const kept = await this.database.forTenant(identity, (tx) => keptPrint(tx, of))

    if (kept !== null) {
      return this.store.get(kept)
    }

    // Read before the renderer is asked: a failure of the database or the
    // store is answered as on every other route, not as a refusal of the page.
    const asked = await job()
    let made: Uint8Array

    try {
      made = await this.render(asked, identity)
    } catch (error) {
      // Busy is not missing: it says to try again in a moment.
      if (error instanceof RendererBusyError) {
        throw new ServiceUnavailableException(error.message)
      }

      if (error instanceof RendererUnavailableError) {
        throw new ServiceUnavailableException(noRenderer)
      }

      throw renderFailed(error)
    }

    // Signed before it is kept: the print kept is the signed one, and its hash is the hash of that file.
    made = await this.sign(made)

    // Asked before it is kept (#588): a print may take the room the routes
    // that take files leave free, down to the last of it, and no more than
    // its operator may have made within an hour. Refused, nothing is kept.
    await this.limits.admitMade(identity.tenantId, made.byteLength)

    const blob = await this.store.put(made)
    const sha256 = await this.database.forTenant(identity, async (tx) => {
      // A route that reads, and writes here: the operator first, as every
      // request that changes something holds it (`tenantFirst`, #736).
      await holdToWrite(tx)

      const place = await placeNow(tx, of)

      if (place === null) {
        throw new OutOfSight(missing(of))
      }

      await fileRowFor(tx, identity.tenantId, blob, 'application/pdf')
      await tx
        .insert(prints)
        .values({
          tenantId: identity.tenantId,
          propertyId: place.property_id as never,
          areaId: place.area_id as never,
          ...('evidenceId' in of
            ? { evidenceId: of.evidenceId, voided: of.voided }
            : 'serviceReportId' in of
              ? { serviceReportId: of.serviceReportId, voided: of.voided }
              : { activityId: of.activityId, roundRecordId: of.roundRecordId }),
          sha256: blob.sha256,
        })
        .onConflictDoNothing()

      return (await keptPrint(tx, of)) ?? blob.sha256
    })

    return sha256 === blob.sha256 ? made : this.store.get(sha256)
  }

  /**
   * The bytes of a print of the day, made now and not kept: a list such as
   * the register of evidence (#338) says how things stand today, and the next
   * one is made afresh.
   */
  async fresh(job: PrintJob, printedFor: { readonly tenantId: string }): Promise<Uint8Array> {
    try {
      return await this.render(job, printedFor)
    } catch (error) {
      // Busy is not missing: it says to try again in a moment.
      if (error instanceof RendererBusyError) {
        throw new ServiceUnavailableException(error.message)
      }

      if (error instanceof RendererUnavailableError) {
        throw new ServiceUnavailableException(noRenderer)
      }

      throw renderFailed(error)
    }
  }

  /** A print of the day with a signature in it, made now, not kept, and signed (#457). */
  async freshSigned(job: PrintJob, printedFor: { readonly tenantId: string }): Promise<Uint8Array> {
    return this.sign(await this.fresh(job, printedFor))
  }

  /**
   * The PDF of an evidence, as it is or declared invalid, kept the first time
   * it is asked for; null where the person does not see it or where it was
   * emptied, either of which may begin while its print is made (#740, #743).
   */
  async evidencePrint(
    identity: Asking,
    id: EvidenceId,
  ): Promise<{ readonly number: string; readonly bytes: Uint8Array } | null> {
    const held = await this.database.forTenant(identity, async (tx) => {
      const [row] = await tx.select().from(evidence).where(eq(evidence.id, id))

      // The shell after the end of the retention has no print any more (#340).
      if (row === undefined || row.emptiedAt !== null) {
        return null
      }

      const [voiding] = await tx
        .select({ reason: evidenceVoidings.reason, voidedAt: evidenceVoidings.voidedAt })
        .from(evidenceVoidings)
        .where(eq(evidenceVoidings.evidenceId, row.id))

      return { row, voiding: voiding ?? null }
    })

    if (held === null) {
      return null
    }

    const { row, voiding } = held
    const state = readEvidenceState(row.state)
    const printed = this.printed(
      identity,
      { evidenceId: row.id, voided: voiding !== null },
      async () =>
        evidencePrintJob(
          state,
          row.fingerprint,
          await this.photosOf(state.answers, state.circuits),
          voiding === null
            ? null
            : {
                on: voiding.voidedAt.toISOString().slice(0, 10) as IsoDate,
                reason: voiding.reason,
              },
        ),
    )

    try {
      return { number: state.number, bytes: await printed }
    } catch (error) {
      if (error instanceof OutOfSight) {
        return null
      }

      throw error
    }
  }

  /**
   * What stands behind an evidence in a document over many of them: its print
   * and the files it rests on, read as the person; null where there is
   * nothing. The same where it went out of their sight between the two
   * (#740): a print without its files would look complete.
   */
  private async evidenceBehind(
    identity: Asking,
    id: EvidenceId,
  ): Promise<EvidenceAttachment<EvidenceId> | null> {
    const printed = await this.evidencePrint(identity, id)

    if (printed === null) {
      return null
    }

    const behind = await this.evidenceFiles(identity, id)

    return behind === null ? null : { key: id, print: printed.bytes, files: behind }
  }

  /**
   * What follows a list for the evidences its lines name, in their order and
   * each once, and how many of them do not since the person sees them no more
   * (#740): the list named them, so they went out of sight since. Asked once
   * everything is read, which takes its time, so that nothing goes out that
   * was still in sight when its turn came and is not at the end. One emptied
   * after its retention follows nowhere and is not counted, whether the list
   * found it so or it was emptied meanwhile. A document past the limit is
   * refused with `tooLarge` rather than read whole into memory.
   */
  async behindTheList(
    identity: Asking,
    lines: Iterable<{ readonly evidenceId: EvidenceId | null; readonly emptied: boolean }>,
    tooLarge: string,
  ): Promise<{ readonly attachments: EvidenceAttachment<EvidenceId>[]; readonly gone: number }> {
    const named = new Set<EvidenceId>()

    for (const { evidenceId, emptied } of lines) {
      if (evidenceId !== null && !emptied) {
        named.add(evidenceId)
      }
    }

    const read: EvidenceAttachment<EvidenceId>[] = []
    let carried = 0

    for (const id of named) {
      const attachment = await this.evidenceBehind(identity, id)

      if (attachment === null) {
        continue
      }

      const next = carriedWith(carried, attachment)

      if (next === null) {
        throw new UnprocessableEntityException(tooLarge)
      }

      carried = next
      read.push(attachment)
    }

    const emptied = await this.emptiedAmong(identity, named)
    const attachments = read.filter(({ key }) => emptied.get(key) === false)
    const follow = new Set(attachments.map(({ key }) => key))
    const gone = [...named].filter((id) => !follow.has(id) && emptied.get(id) !== true).length

    return { attachments, gone }
  }

  /** Which of these evidences the person sees now, each with whether it was emptied. */
  private async emptiedAmong(
    identity: Asking,
    ids: ReadonlySet<EvidenceId>,
  ): Promise<ReadonlyMap<EvidenceId, boolean>> {
    if (ids.size === 0) {
      return new Map()
    }

    const rows = await this.database.forTenant(identity, (tx) =>
      tx
        .select({ id: evidence.id, emptiedAt: evidence.emptiedAt })
        .from(evidence)
        .where(inArray(evidence.id, [...ids])),
    )

    return new Map(rows.map((row) => [row.id, row.emptiedAt !== null]))
  }

  /**
   * The files an evidence rests on, in the order its frozen state names them,
   * with the type the server read off their first bytes: the report of a
   * contractor, for one (#110). Only those still stored for the tenant, as
   * the evidence hands them out itself; null where it has none to ask for.
   */
  private async evidenceFiles(
    identity: Asking,
    id: EvidenceId,
  ): Promise<EvidenceAttachment<EvidenceId>['files'] | null> {
    const named = await this.database.forTenant(identity, async (tx) => {
      const [row] = await tx
        .select({ state: evidence.state, emptiedAt: evidence.emptiedAt })
        .from(evidence)
        .where(eq(evidence.id, id))

      if (row === undefined || row.emptiedAt !== null) {
        return null
      }

      const stated = readEvidenceState(row.state).files
      const stored =
        stated.length === 0
          ? []
          : await tx
              .select({ sha256: files.sha256, mediaType: files.mediaType })
              .from(files)
              .where(
                and(
                  eq(files.tenantId, identity.tenantId),
                  inArray(
                    files.sha256,
                    stated.map((file) => file.sha256),
                  ),
                ),
              )
      const types = new Map(stored.map((file) => [file.sha256, file.mediaType]))

      return stated.flatMap((file) => {
        const mediaType = types.get(file.sha256)

        return mediaType === undefined ? [] : [{ sha256: file.sha256, mediaType }]
      })
    })

    if (named === null) {
      return null
    }

    const read: { mediaType: string; bytes: Uint8Array }[] = []

    for (const file of named) {
      read.push({ mediaType: file.mediaType, bytes: await this.store.get(file.sha256) })
    }

    return read
  }

  /**
   * The photos of the answers, read from the store by the hash the frozen
   * state names: every photo of a point, the first and those after it
   * (#451). Where a point has more than one, the caption counts them; one
   * alone is captioned as before. A point in the block of a circuit is named
   * with its circuit (#350). Each at the size of the page (#580).
   */
  async photosOf(
    answers: readonly StatedAnswer[],
    circuits: readonly StatedCircuit[] = [],
  ): Promise<PrintedPhoto[]> {
    const photos: PrintedPhoto[] = []

    for (const answer of answers) {
      const files = [answer.photo, ...(answer.morePhotos ?? [])].filter(
        (file): file is NonNullable<StatedAnswer['photo']> =>
          file !== null && file.mediaType.startsWith('image/'),
      )
      const point =
        answer.remark === null
          ? statedPointWords(answer, circuits)
          : `${statedPointWords(answer, circuits)}: ${answer.remark}`

      for (const [index, file] of files.entries()) {
        photos.push({
          caption:
            files.length === 1
              ? point
              : `${point} (Foto ${String(index + 1)} von ${String(files.length)})`,
          ...(await photoForPrint({
            mediaType: file.mediaType,
            bytes: await this.store.get(file.sha256),
          })),
        })
      }
    }

    return photos
  }
}

/** The PDF of an evidence, as it is or declared invalid. */
@Controller('evidence')
export class EvidencePrintController {
  constructor(private readonly printer: Printer) {}

  @Get(':id/pdf')
  @RequiresPermission('evidence.read')
  async evidencePdf(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    if (!isUuid(id)) {
      throw new NotFoundException(missingEvidence)
    }

    const printed = await this.printer.evidencePrint(identity, id as EvidenceId)

    if (printed === null) {
      throw new NotFoundException(missingEvidence)
    }

    return pdf(response, printed.bytes, `Nachweis ${printed.number}`)
  }
}

/** The PDF of a round written down, of its frozen state as a whole. */
@Controller('rounds')
export class RoundPrintController {
  constructor(
    private readonly database: Database,
    private readonly printer: Printer,
  ) {}

  @Get(':id/pdf')
  @RequiresPermission('activity.read')
  async roundPdf(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    if (!isUuid(id)) {
      throw new NotFoundException(missingRound)
    }

    const record = await this.database.forTenant(identity, async (tx) => {
      // A round the person sees: for the house technicians one given to them
      // or to nobody, as on its page.
      const [round] = await tx
        .select({
          id: activities.id,
          emptiedAt: activities.emptiedAt,
          reopenedAt: activities.reopenedAt,
        })
        .from(activities)
        .where(
          and(
            eq(activities.id, id as ActivityId),
            eq(activities.kind, 'round'),
            isNull(activities.deletedAt),
            inSight(identity),
          ),
        )

      if (round === undefined) {
        throw new NotFoundException(missingRound)
      }

      // Its frozen state went with its last evidence (#409).
      if (round.emptiedAt !== null) {
        throw new NotFoundException(
          'Dieser Rundgang ist nach Ablauf der Aufbewahrung gelöscht; ein PDF gibt es nicht mehr.',
        )
      }

      // The record of its last handing in (#518): a round opened again has
      // none until it is handed in again, and its record before is history.
      const records = await tx
        .select()
        .from(roundRecords)
        .where(eq(roundRecords.activityId, round.id))
        .orderBy(asc(roundRecords.createdAt))
      const found = records.at(-1)

      return found === undefined ||
        (round.reopenedAt !== null && found.createdAt <= round.reopenedAt)
        ? null
        : { record: found, first: records.length === 1 }
    })

    if (record === null) {
      throw new NotFoundException(
        'Ein PDF gibt es, sobald der Rundgang abgeschlossen ist: aus dem Stand, der mit der Unterschrift eingefroren wurde.',
      )
    }

    const { record: written, first } = record
    const bytes = await this.printer.printed(
      identity,
      { activityId: written.activityId, roundRecordId: written.id, first },
      async () =>
        roundPrintJob(
          written.state,
          written.fingerprint,
          await this.printer.photosOf(written.state.answers),
        ),
    )

    return pdf(response, bytes, `Rundgang ${written.state.title}`)
  }
}

/**
 * The PDF of a service report (#324), of its frozen state: who sees the work
 * order sees it, in the areas of the person asking. One a rejection made
 * invalid is printed once more, with that on it.
 */
@Controller('service-reports')
export class ServiceReportPrintController {
  constructor(
    private readonly database: Database,
    private readonly printer: Printer,
  ) {}

  @Get(':id/pdf')
  @RequiresPermission('activity.read')
  async serviceReportPdf(
    @CurrentIdentity() identity: Asking,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    if (!isUuid(id)) {
      throw new NotFoundException(missingServiceReport)
    }

    const held = await this.database.forTenant(identity, async (tx) => {
      // A work order the person sees: for the house technicians one given to
      // them or to nobody, as on its page.
      const [found] = await tx
        .select({ record: serviceReportRecords, activityId: serviceReports.activityId })
        .from(serviceReportRecords)
        .innerJoin(serviceReports, eq(serviceReports.id, serviceReportRecords.serviceReportId))
        .innerJoin(activities, eq(activities.id, serviceReports.activityId))
        .where(
          and(
            eq(serviceReportRecords.serviceReportId, id as ServiceReportId),
            isNull(activities.deletedAt),
            inSight(identity),
          ),
        )

      if (found === undefined) {
        return null
      }

      const standing = (await serviceReportsOf(tx, identity.tenantId, found.activityId)).find(
        ({ report }) => report.id === found.record.serviceReportId,
      )

      return { record: found.record, voidedBy: standing?.voidedBy ?? null }
    })

    if (held === null) {
      throw new NotFoundException(missingServiceReport)
    }

    const { record, voidedBy } = held
    const bytes = await this.printer.printed(
      identity,
      { serviceReportId: record.serviceReportId, voided: voidedBy !== null },
      () =>
        Promise.resolve(
          serviceReportPrintJob(
            record.state,
            record.fingerprint,
            voidedBy === null ? null : { on: dayInGermany(voidedBy.decidedAt) },
          ),
        ),
    )

    return pdf(response, bytes, `Leistungsnachweis ${record.state.workOrder.number ?? ''}`.trim())
  }
}

const missingServiceReport =
  'Diesen Leistungsnachweis gibt es nicht oder nicht in deinen Bereichen.'
const missingEvidence = 'Diesen Nachweis gibt es nicht oder nicht in deinen Bereichen.'
const missingRound = 'Diesen Rundgang gibt es nicht oder nicht in deinen Bereichen.'

/** What is said of the record of a print the person asking does not see any more. */
function missing(of: PrintOf): string {
  if ('evidenceId' in of) {
    return missingEvidence
  }

  return 'serviceReportId' in of ? missingServiceReport : missingRound
}

/** The hash of the print of a record, where one was made. */
async function keptPrint(tx: TenantTransaction, of: PrintOf): Promise<string | null> {
  const [row] = await tx
    .select({ sha256: prints.sha256 })
    .from(prints)
    .where(
      'evidenceId' in of
        ? and(eq(prints.evidenceId, of.evidenceId), eq(prints.voided, of.voided))
        : 'serviceReportId' in of
          ? and(eq(prints.serviceReportId, of.serviceReportId), eq(prints.voided, of.voided))
          : and(
              eq(prints.activityId, of.activityId),
              // A print from before 0.2.2 names no record and is of the first.
              of.first
                ? or(eq(prints.roundRecordId, of.roundRecordId), isNull(prints.roundRecordId))
                : eq(prints.roundRecordId, of.roundRecordId),
            ),
    )

  return row?.sha256 ?? null
}

export function pdf(response: Response, bytes: Uint8Array, title: string): StreamableFile {
  response.setHeader('Cache-Control', 'no-store')

  return new StreamableFile(Buffer.from(bytes), {
    type: 'application/pdf',
    disposition: `inline; filename="${encodeURIComponent(title)}.pdf"`,
    length: bytes.byteLength,
  })
}

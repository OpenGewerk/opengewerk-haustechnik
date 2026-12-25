import {
  activityDutyProblems,
  activityProblems,
  answerProblems,
  assetProblems,
  assetValueProblems,
  type Catalogue,
  dayOfAnyYear,
  defectProblems,
  distinctFromProblem,
  documentProblems,
  documentVersionProblems,
  documentPlaceProblem,
  documentTargetProblem,
  meterProblems,
  operatorDocuments,
  placeTargetProblem,
  roomProblems,
  supplyPlaceProblem,
  taskLimits,
  taskTargetProblem,
  taskTitleProblem,
  serviceReportProblems,
  briefingProblems,
  keyIssueProblems,
  workPermitProblems,
  workOrderMaterialProblems,
  workOrderNoteProblems,
  workOrderProblems,
} from '@opengewerk/haustechnik-domain'
import {
  attachmentRecordRules,
  type RecordRule,
  type RecordRules,
  recordRulesCheck,
  type SyncCheck,
} from '@opengewerk/platform-server'

import { assets } from '../database/schema/index.js'
import { tenantCatalogue } from '../own-kinds/catalogue.js'
import { dayInGermany } from '../today.js'

// Whose mistake a broken rule is, a conflict or a refusal of the whole
// transmission, is the foundation's and the same for every application (ADR
// 0010 in the repository opengewerk, `recordRuleRefusal`). The rules are this
// application's, each the function of `domain` its form asks before anything
// is queued (ADR 0006, point 11), so that a device and the server give the
// same answer. Left to the database, every one of them refused the whole
// transmission with a sentence nobody on site could act on.

type ProblemsOf = (record: Readonly<Record<string, unknown>>) => Readonly<Record<string, string>>

/** The rules of a copy handed out (#656) that hang on no day; the day to bring it back has its own. */
const keyIssueRules: ProblemsOf = (record) => keyIssueProblems(record, '0000-01-01')

/**
 * A rule over some fields of a record, as `problems` says it: the first
 * sentence it has for one of them, judged on the record as it would stand.
 *
 * A field the operation leaves out is not given and not asked about, as in a
 * form that changes other fields; on a record that is made, a field it cannot
 * be made without counts as empty. One rule per field where a sentence
 * belongs to one field, so that a device that writes a name too long is told
 * so, and one over the pair where the sentence is about two.
 */
function rule(problems: ProblemsOf, fields: readonly string[], needed: readonly string[] = []) {
  return {
    fields,
    problem: (at) => {
      const record = Object.fromEntries(
        fields.map((name) => [name, at(name) ?? (needed.includes(name) ? null : undefined)]),
      )
      const found = problems(record)

      return fields.map((name) => found[name]).find((sentence) => sentence !== undefined) ?? null
    },
  } satisfies RecordRule
}

/** One rule for each field, the ones a record cannot be made without named. */
function each(problems: ProblemsOf, fields: readonly string[], needed: readonly string[] = []) {
  return fields.map((name) => rule(problems, [name], needed))
}

/** A value of JSON as the record holds it: read out of its text where the row gave text. */
function json(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value
  }

  try {
    return JSON.parse(value) as unknown
  } catch {
    return value
  }
}

/**
 * The rules of the records a device writes, with the catalogue the asset
 * kinds come from: whether an asset's kind is one a package knows today, and
 * whether its values and its meter fit that kind, as the route that takes an
 * asset in asks them.
 *
 * A kind and its values are one rule: a device that changes the values alone
 * wrote them for the kind it saw, and if they no longer fit, somebody changed
 * the kind meanwhile.
 */
export function recordRules(catalogue: Catalogue): RecordRules {
  // What the foundation asks of a file and of a version: somewhere to hang,
  // and a hash, a type and a size in their form. Beside it stands what only
  // this application knows about a document.
  const filed = attachmentRecordRules(operatorDocuments)
  const kindOf = (key: unknown) =>
    typeof key === 'string' ? (catalogue.assetKind(key, dayInGermany())?.definition ?? null) : null
  const unknownKind = (key: unknown) =>
    `Die Anlagenart ${String(key)} kennt kein Paket des Katalogs.`

  return {
    rooms: [
      ...each(roomProblems, ['number', 'name', 'use', 'areaCenti']),
      // A number or a name, and nothing given counts as neither.
      rule(roomProblems, ['number', 'name'], ['number', 'name']),
    ],
    assets: [
      ...each(
        assetProblems,
        [
          'kind',
          'name',
          'mark',
          'manufacturer',
          'model',
          'serialNumber',
          'yearBuilt',
          'commissionedOn',
          'warrantyEndsOn',
          'meterNumber',
          'meterUnit',
        ],
        ['kind', 'name'],
      ),
      {
        fields: ['kind', 'values'],
        problem: (at) => {
          const kind = kindOf(at('kind'))

          if (!kind) {
            return unknownKind(at('kind'))
          }

          // Left out on a record that is made, the column gives no values.
          const values = at('values') === undefined ? {} : json(at('values'))

          // A day among them may come from a device from before (#748).
          return Object.values(assetValueProblems(kind, values, dayOfAnyYear))[0] ?? null
        },
      },
      {
        fields: ['kind', 'meterNumber', 'meterUnit'],
        problem: (at) => {
          const kind = kindOf(at('kind'))

          if (!kind) {
            return unknownKind(at('kind'))
          }

          const found = meterProblems(kind, {
            meterNumber: at('meterNumber') ?? null,
            meterUnit: at('meterUnit') ?? null,
          })

          return found['meterNumber'] ?? found['meterUnit'] ?? null
        },
      },
      {
        // What an asset was found to be distinct from: left out, nothing.
        fields: ['distinctFrom'],
        problem: (at) =>
          at('distinctFrom') === undefined ? null : distinctFromProblem(json(at('distinctFrom'))),
      },
    ],
    asset_supplies: [
      {
        fields: ['buildingId', 'roomId'],
        problem: (at) => supplyPlaceProblem({ buildingId: at('buildingId'), roomId: at('roomId') }),
      },
    ],
    activities: [
      ...each(activityProblems, ['kind', 'title', 'status', 'performedOn'], ['kind', 'title']),
      rule(activityProblems, ['status', 'closingReason']),
      {
        fields: ['assetId', 'roomId', 'buildingId'],
        problem: (at) =>
          placeTargetProblem(
            { assetId: at('assetId'), roomId: at('roomId'), buildingId: at('buildingId') },
            'Ein Vorgang',
          ),
      },
    ],
    activity_duties: [
      ...each(activityDutyProblems, ['result', 'resultReason']),
      rule(activityDutyProblems, ['result', 'resultReason']),
    ],
    // The shape of an answer; whether it fits the form of its activity reads
    // the activity (`answered` in `answers.ts`).
    activity_answers: [
      ...each(
        answerProblems,
        ['fieldKey', 'groupKey', 'blockKey', 'value', 'result', 'remark'],
        ['fieldKey'],
      ),
      rule(answerProblems, ['groupKey', 'blockKey']),
      rule(answerProblems, ['assetId', 'groupKey']),
      rule(answerProblems, ['value', 'result']),
    ],
    work_orders: [
      ...each(workOrderProblems, ['kind'], ['kind']),
      ...each(workOrderProblems, ['durationMinutes']),
    ],
    // A note says something, and when the device it was written on said (#118).
    work_order_notes: each(workOrderNoteProblems, ['text', 'writtenAt'], ['text', 'writtenAt']),
    // Material names its store and article, how much, and when (#326).
    work_order_materials: each(
      workOrderMaterialProblems,
      ['storeId', 'articleId', 'quantityMilli', 'takenAt'],
      ['storeId', 'articleId', 'quantityMilli', 'takenAt'],
    ),
    // The client's signature under a service report names the client and
    // carries the drawing and the page it was given for (#324).
    service_reports: each(
      serviceReportProblems,
      ['clientName', 'path', 'pageFingerprint', 'deviceInfo'],
      ['clientName', 'path', 'pageFingerprint'],
    ),
    // A briefing names whom and in what and carries the drawing (#330); a
    // permit is checked against its form when it lands.
    briefings: each(
      briefingProblems,
      ['personName', 'subject', 'path', 'deviceInfo'],
      ['personName', 'subject', 'path'],
    ),
    work_permits: each(workPermitProblems, ['deviceInfo']),
    // A copy handed out names to whom, the person in block letters and the
    // drawing (#656); its day to bring it back is not before the day signed.
    key_issues: [
      rule(keyIssueRules, ['recipientKind', 'recipientUserId', 'contractorId'], ['recipientKind']),
      ...each(keyIssueRules, ['personName', 'path', 'deviceInfo'], ['personName', 'path']),
      {
        fields: ['dueOn', 'signedAt'],
        problem: (at) => {
          const signed = at('signedAt')
          const moment = typeof signed === 'string' ? new Date(signed) : null
          const day =
            moment === null || Number.isNaN(moment.getTime())
              ? dayInGermany()
              : dayInGermany(moment)

          return keyIssueProblems({ dueOn: at('dueOn') }, day)['dueOn'] ?? null
        },
      },
    ],
    defects: [
      ...each(defectProblems, ['description', 'defectClass'], ['description']),
      {
        // A device from before took it over from the day of the activity, a
        // year half typed too, and may still have it waiting (#748).
        fields: ['foundOn'],
        problem: (at) =>
          dayOfAnyYear(at('foundOn'))
            ? null
            : (defectProblems({ foundOn: at('foundOn') ?? null })['foundOn'] ?? null),
      },
      {
        fields: ['assetId', 'roomId', 'buildingId'],
        problem: (at) =>
          placeTargetProblem(
            { assetId: at('assetId'), roomId: at('roomId'), buildingId: at('buildingId') },
            'Ein Mangel',
          ),
      },
    ],
    attachments: [
      ...(filed['attachments'] ?? []),
      ...each(documentProblems, ['title', 'kind'], ['title']),
      // At a contractor (#328), at a contract (#329) or at a place, exactly one.
      {
        fields: [
          'contractorId',
          'contractId',
          'propertyId',
          'assetId',
          'roomId',
          'buildingId',
          'activityId',
          'defectId',
        ],
        problem: (at) =>
          documentPlaceProblem({
            contractorId: at('contractorId'),
            contractId: at('contractId'),
            propertyId: at('propertyId'),
            assetId: at('assetId'),
            roomId: at('roomId'),
            buildingId: at('buildingId'),
            activityId: at('activityId'),
            defectId: at('defectId'),
          }),
      },
      {
        fields: ['assetId', 'roomId', 'buildingId', 'activityId'],
        problem: (at) =>
          documentTargetProblem({
            assetId: at('assetId'),
            roomId: at('roomId'),
            buildingId: at('buildingId'),
            activityId: at('activityId'),
          }),
      },
    ],
    // A version brings its own day, a day of the calendar or none (#327).
    attachment_versions: [
      ...(filed['attachment_versions'] ?? []),
      {
        // Sent off with its year half typed on a device from before, one may
        // still be waiting (#748), as for a defect.
        fields: ['validUntil'],
        problem: (at) =>
          dayOfAnyYear(at('validUntil'))
            ? null
            : (documentVersionProblems({ validUntil: at('validUntil') })['validUntil'] ?? null),
      },
    ],
    // A task says what is to be done, and hangs on its property and on at
    // most one record there (#124).
    tasks: [
      { fields: ['title'], problem: (at) => taskTitleProblem(at('title'), taskLimits.title) },
      {
        fields: ['propertyId', 'assetId', 'roomId', 'buildingId', 'activityId'],
        problem: (at) =>
          taskTargetProblem({
            propertyId: at('propertyId'),
            assetId: at('assetId'),
            roomId: at('roomId'),
            buildingId: at('buildingId'),
            activityId: at('activityId'),
          }),
      },
    ],
  }
}

/**
 * The rules of the records with the kinds of the operator's own (#62): an
 * operation on an asset is held against the catalogue of its operator, which
 * only the transaction can read, so that a device takes stock of an asset of
 * an own kind with the values of its fields. Every other operation, and every
 * one of an operator that added nothing, is held against the rules of the
 * build as they are.
 */
export function ownKindRules<Sender>(
  shipped: Catalogue,
  rules: SyncCheck<Sender>,
): SyncCheck<Sender> {
  return async (context) => {
    if (context.table !== assets) {
      return rules(context)
    }

    const catalogue = await tenantCatalogue(context.tx, shipped)

    return catalogue === shipped
      ? rules(context)
      : recordRulesCheck<Sender>(recordRules(catalogue))(context)
  }
}

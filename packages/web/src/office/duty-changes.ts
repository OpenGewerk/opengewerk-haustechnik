/**
 * What differs from what a duty said as its form opened, field by field: a unit
 * that changed sends the interval under its own name, and the route lets the
 * other one go.
 *
 * Another firm, or nobody from outside, lets go of the note and the contract of
 * the one before, also of those somebody else wrote down meanwhile (#767). So
 * who performs it goes as a whole, and a firm chosen here is the one that does.
 * `contractId` is the contract that goes with it, where the form offers none.
 */
export function dutyChanges(
  was: Readonly<Record<string, unknown>>,
  now: Readonly<Record<string, unknown>>,
  contractId: unknown = now['contractId'] ?? null,
): Record<string, unknown> {
  const changed = Object.fromEntries(
    Object.entries(now).filter(([field, value]) => was[field] !== value),
  )

  if (!('performer' in changed) && !('contractorId' in changed)) {
    return changed
  }

  return {
    ...changed,
    performer: now['performer'],
    performerNote: now['performerNote'],
    contractorId: now['contractorId'],
    contractId,
  }
}

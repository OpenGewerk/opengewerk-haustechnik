/**
 * What a dialog sends when it changes a record (#671): only the fields whose
 * value differs from the state the dialog opened with. Until then a dialog
 * sent every field, and a field somebody else changed while it stood open
 * went back to the old value without a conflict.
 *
 * `together` names fields that make sense only as one, such as a class and
 * the day it sets: when one of them changed, all of them that `values` holds
 * go out.
 */
export function changedFields(
  values: Readonly<Record<string, unknown>>,
  before: Readonly<Record<string, unknown>>,
  together: readonly (readonly string[])[] = [],
): Record<string, unknown> {
  const changed = new Set(
    Object.keys(values).filter((field) => !sameValue(values[field], before[field])),
  )

  for (const group of together) {
    if (group.some((field) => changed.has(field))) {
      for (const field of group) {
        if (field in values) {
          changed.add(field)
        }
      }
    }
  }

  return Object.fromEntries(Object.entries(values).filter(([field]) => changed.has(field)))
}

/** Whether two values are the same to a dialog, objects and lists by what they hold. */
export function sameValue(one: unknown, other: unknown): boolean {
  return canonical(one) === canonical(other)
}

/** A value as it compares: objects by their keys in order, undefined like null. */
function canonical(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>).sort(([one], [other]) =>
            one < other ? -1 : one > other ? 1 : 0,
          ),
        )
      : inner,
  )
}

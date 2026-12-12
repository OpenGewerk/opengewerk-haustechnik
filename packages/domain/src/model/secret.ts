/**
 * What a tenant hands the instance to keep sealed: credentials of somebody
 * else, which the instance needs in order to act for the tenant.
 *
 * - `smtp_password`: the password of the mail server a tenant sends its mail
 *   through. Every tenant brings its own server; the instance has none.
 * - `place_access`: the code of a way into a property or a room (#654), a key
 *   safe or the panel of an alarm, under the id of its access.
 *
 * How a value is sealed, bound to the tenant and the purpose it was kept for,
 * and opened again is the foundation's (`secretStore`). What this application
 * says is which purposes there are. A further one is a further entry here and
 * a migration that adds it to the list in the database.
 */
export const secretPurposes = ['smtp_password', 'place_access'] as const

export type SecretPurpose = (typeof secretPurposes)[number]

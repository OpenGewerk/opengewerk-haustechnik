import type { SecretKey } from '@opengewerk/platform-server'

/**
 * The key the codes of the ways in are sealed with (#654), the one the
 * password of a mail server is sealed with. Null on an instance that is
 * closed, and in a test that is not about the codes: then a way in takes no
 * code and none is shown, and the office is told why.
 */
export const SEALING = Symbol('Sealing')

export type Sealing = SecretKey | null

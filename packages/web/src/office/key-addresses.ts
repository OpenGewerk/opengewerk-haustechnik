import type { KeyPage, LockingSystemEntry, LockingSystemPage } from '@opengewerk/haustechnik-domain'
import { request } from '@opengewerk/platform-web/sync'

/**
 * Where the locking systems stand in the office (#655, 4.13 of the concept):
 * the list of the systems, the page of one with its keys, and the page of a
 * key with its copies. Everything comes from the routes of the server, with a
 * connection; nothing of it is on a device.
 */
export const keyPlaces = {
  list: '/schluessel',
  system: (systemId: string) => `/schluessel/anlagen/${systemId}`,
  key: (keyId: string) => `/schluessel/${keyId}`,
} as const

/** Every key the locking systems are read under, so that a change has all of them read again. */
export const lockingSystemKey = ['locking-systems'] as const

export const lockingSystemListQuery = {
  queryKey: [...lockingSystemKey, 'list'],
  queryFn: () => request<LockingSystemEntry[]>('/locking-systems'),
} as const

export function lockingSystemQuery(systemId: string) {
  return {
    queryKey: [...lockingSystemKey, 'system', systemId],
    queryFn: () => request<LockingSystemPage>(`/locking-systems/${encodeURIComponent(systemId)}`),
  } as const
}

export function keyQuery(keyId: string) {
  return {
    queryKey: [...lockingSystemKey, 'key', keyId],
    queryFn: () => request<KeyPage>(`/keys/${encodeURIComponent(keyId)}`),
  } as const
}

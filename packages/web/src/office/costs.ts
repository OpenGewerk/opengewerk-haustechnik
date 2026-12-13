import { request } from '@opengewerk/platform-web/sync'
import { useQuery } from '@tanstack/react-query'

/** The key the switch of the view of costs is held under, for whoever changes it. */
export const costsKey = ['costs'] as const

/**
 * Whether the operator switched the view of costs on (#660). Every screen
 * with a field of it asks: switched off, the tab of the figures and the
 * fields of cost centre, amount and flat rate stay away. Without an answer,
 * as without a connection, it counts as off.
 */
export function useCostsEnabled(): boolean {
  const asked = useQuery({
    queryKey: costsKey,
    queryFn: () => request<{ readonly enabled: boolean }>('/costs'),
    staleTime: 5 * 60_000,
  })

  return asked.data?.enabled === true
}

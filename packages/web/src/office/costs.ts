import { request, RequestRefused } from '@opengewerk/platform-web/sync'
import { useQuery } from '@tanstack/react-query'

/** The key the switch of the view of costs is held under, for whoever changes it. */
export const costsKey = ['costs'] as const

/**
 * Whether the operator switched the view of costs on (#660). Every screen
 * with a field of it asks: switched off, the tab of the figures and the
 * fields of cost centre, amount and flat rate stay away. Until the first
 * answer it counts as off; an answer once had stays without a connection.
 */
export function useCostsEnabled(): boolean {
  const asked = useQuery({
    queryKey: costsKey,
    queryFn: () => request<{ readonly enabled: boolean }>('/costs'),
    staleTime: 5 * 60_000,
    // A refusal is an answer: asking again brings the same one.
    retry: (times, error) => !(error instanceof RequestRefused) && times < 2,
  })

  return asked.data?.enabled === true
}

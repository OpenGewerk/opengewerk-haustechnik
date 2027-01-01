import { type RoleKey, unattendedHeader } from '@opengewerk/haustechnik-domain'
import { accountQuery, queries, tenantsQuery } from '@opengewerk/platform-web/session'
import { type httpTransport, workingInHeaders } from '@opengewerk/platform-web/sync'

type Transport = typeof httpTransport

/** The role whose reads are written down, one by one (#339). */
const writtenDown: RoleKey = 'auditor'

/**
 * Whether nobody is at the page of somebody whose reads are written down. What
 * is written there is what somebody was shown, so such a page does not read
 * anew what others change until somebody is back at it (#767). Only what failed
 * on a trouble or a lost connection is fetched once that is over, as ever.
 */
export function readsForNobody(): boolean {
  const tenantId = queries.getQueryData(accountQuery.queryKey)?.tenantId
  const here = queries.getQueryData(tenantsQuery.queryKey)?.find((each) => each.id === tenantId)

  return here?.roles.includes(writtenDown) === true && unattendedHeader in workingInHeaders()
}

/**
 * The way to the server with one thing held back: while `away` says so, the
 * page goes on hearing how far the tenant had got when somebody was last at
 * it, and has no reason to read anything. The server repeats its word on the
 * line, and is asked every few seconds without one; the first after somebody
 * is back brings what was held.
 */
export function readBySomebody(transport: Transport, away = readsForNobody): Transport {
  const { mark, listen } = transport
  let last: string | null = null
  const passedOn = (said: string): string => {
    if (last === null || !away()) {
      last = said
    }

    return last
  }

  return {
    ...transport,
    ...(mark === undefined ? {} : { mark: async (account) => passedOn(await mark(account)) }),
    ...(listen === undefined
      ? {}
      : {
          listen: (heard, signal, account) =>
            listen(
              (said) => {
                heard(passedOn(said))
              },
              signal,
              account,
            ),
        }),
  }
}

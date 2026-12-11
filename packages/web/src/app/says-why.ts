import { AnsweredForAnotherAccount, RequestRefused } from '@opengewerk/platform-web/sync'

/**
 * Whether `error` brings a sentence of its own for the screen (#641, #673):
 * the refusal of the server, or an answer that came after another account
 * took the page over. Until then such a late answer read as no connection.
 */
export function saysWhy(error: unknown): error is RequestRefused | AnsweredForAnotherAccount {
  return error instanceof RequestRefused || error instanceof AnsweredForAnotherAccount
}

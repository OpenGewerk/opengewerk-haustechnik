import type { FileScanner } from '@opengewerk/platform-server'

/**
 * A virus scanner for the tests of the routes that take files (#723): it
 * finds every file that holds the word VIRUS and passes every other one.
 */
export const testScanner: FileScanner = {
  switchedOn: true,
  scan: (bytes) =>
    Promise.resolve(
      Buffer.from(bytes).toString('latin1').includes('VIRUS')
        ? { state: 'infected', signature: 'Probe-Signatur' }
        : { state: 'clean' },
    ),
  available: () => Promise.resolve(true),
}

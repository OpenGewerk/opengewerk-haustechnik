import type { FileScanner } from '@opengewerk/platform-server'

/**
 * A virus scanner for the tests of the routes that take files (#723): it
 * finds every file that holds the word VIRUS, cannot check one that holds
 * BUSY, as while it starts, holds one that holds SLOW until a test lets it
 * go, and passes every other one.
 */
/** What a file holding SLOW waits for before it comes back clean: a test opens it. */
export const slowScan: {
  until: Promise<void>
  open: () => void
  /** Settles once a file holding SLOW is with the scanner. */
  reached: Promise<void>
  entered: () => void
} = {
  until: Promise.resolve(),
  open: () => {},
  reached: Promise.resolve(),
  entered: () => {},
}

/** Holds every file holding SLOW until the test calls `open`. */
export function holdSlowScans(): void {
  slowScan.until = new Promise((resolve) => {
    slowScan.open = resolve
  })
  slowScan.reached = new Promise((resolve) => {
    slowScan.entered = resolve
  })
}

export const testScanner: FileScanner = {
  switchedOn: true,
  scan: (bytes) =>
    Buffer.from(bytes).toString('latin1').includes('SLOW')
      ? (slowScan.entered(), slowScan.until.then(() => ({ state: 'clean' as const })))
      : Promise.resolve(
          Buffer.from(bytes).toString('latin1').includes('VIRUS')
            ? { state: 'infected', signature: 'Probe-Signatur' }
            : Buffer.from(bytes).toString('latin1').includes('BUSY')
              ? { state: 'failed', reason: 'Der Virenscanner startet gerade.', reached: false }
              : { state: 'clean' },
        ),
  available: () => Promise.resolve(true),
}

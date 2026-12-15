import { PhotoTaker as FoundationPhotoTaker } from '@opengewerk/platform-web/forms'
import { useRight } from '@opengewerk/platform-web/session'
import { SiteText } from '@opengewerk/platform-web/site'
import { request } from '@opengewerk/platform-web/sync'
import { useQuery } from '@tanstack/react-query'
import type { ComponentProps } from 'react'

/** Whether files are checked for viruses on this instance (#723). */
interface ScannerState {
  readonly available: boolean
}

const scannerKey = ['files', 'scanner'] as const

/** The sentence every place that takes files says when nothing checks them (#723). */
export const uncheckedFiles =
  'Dateien werden nicht auf Viren geprüft: Auf dieser Instanz läuft kein Virenscanner.'

/**
 * Said where files come in, and only when the instance answers that no virus
 * scanner runs (#723). It is asked of whoever may file a document, the right
 * the store of files is behind. No answer, offline on site or refused, says
 * nothing: a scanner that is switched on and starting refuses files instead,
 * and says so with each.
 *
 * On site at the size of the boards, in the office at the size of a hint.
 */
export function UncheckedFiles({
  asks = true,
  site = false,
}: {
  readonly asks?: boolean
  readonly site?: boolean
}) {
  const stores = useRight('document.record')
  const enabled = asks && stores
  const scanner = useQuery({
    queryKey: scannerKey,
    queryFn: () => request<ScannerState>('/files/scanner'),
    enabled,
  })

  if (!enabled || scanner.data?.available !== false) {
    return null
  }

  return site ? (
    <SiteText muted size={15}>
      {uncheckedFiles}
    </SiteText>
  ) : (
    <p className="text-[13px] leading-[1.4] text-ink-muted">{uncheckedFiles}</p>
  )
}

/**
 * The photo field of the foundation with the sentence beneath it, for every
 * place on site that takes a photo: one name, so that no such place forgets
 * to say that nothing checks the file.
 */
export function PhotoTaker(props: ComponentProps<typeof FoundationPhotoTaker>) {
  return (
    <>
      <FoundationPhotoTaker {...props} />
      <UncheckedFiles site />
    </>
  )
}

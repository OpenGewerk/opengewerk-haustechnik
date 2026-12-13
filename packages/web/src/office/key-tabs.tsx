import { useRight } from '@opengewerk/platform-web/session'
import { Link } from '@tanstack/react-router'

import { keyPlaces } from './key-addresses.js'

/**
 * The two pages of "Schlüssel" as the boards draw them (#657): the copies
 * handed out, for whoever holds the overview, and the locking systems. Whoever
 * does not hold the overview sees no tabs, only the systems.
 */
export function KeyTabs({ current }: { readonly current: 'overview' | 'systems' }) {
  const overview = useRight('key.overview')

  if (!overview) {
    return null
  }

  const tab = (to: string, label: string, active: boolean) => (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      className={
        active
          ? 'border-b-2 border-copper pb-1.5 text-[14px] font-semibold text-ink'
          : 'border-b-2 border-transparent pb-1.5 text-[14px] text-ink-muted hover:text-ink'
      }
    >
      {label}
    </Link>
  )

  return (
    <nav aria-label="Schlüssel" className="flex gap-5 border-b border-line">
      {tab(keyPlaces.overview, 'Ausgegeben', current === 'overview')}
      {tab(keyPlaces.list, 'Schließanlagen', current === 'systems')}
    </nav>
  )
}

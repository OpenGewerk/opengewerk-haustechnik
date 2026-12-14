import { Body, Controller, Get, Put } from '@nestjs/common'
import {
  type CostSettings,
  costSettingsProblems,
  shippedCostSettings,
  type CostTrade,
} from '@opengewerk/haustechnik-domain'
import { CurrentIdentity, Database, RequiresMembership } from '@opengewerk/platform-server'

import { costSettings } from '../database/schema/index.js'
import { costSettingsOf } from '../figures/costs.js'
import { RequiresPermission } from './authorization.js'
import { type Asking, changedInEveryArea, refuse } from './places.js'

/**
 * Whether the view of costs is switched on (#660), for every screen that
 * shows a field of it: the cost centre of a building or an asset, the amount
 * at a work order of a contractor, the flat rate of a contract, and the view
 * itself. Switched off, none of them is offered; this says no more than that.
 */
@Controller('costs')
export class CostsController {
  constructor(private readonly database: Database) {}

  @Get()
  @RequiresMembership()
  async read(@CurrentIdentity() identity: Asking): Promise<{ readonly enabled: boolean }> {
    const settings = await this.database.forTenant(identity, (tx) => costSettingsOf(tx))

    return { enabled: settings.enabled }
  }
}

/**
 * The view of costs under "Einstellungen" (#660, section 4.16 of the
 * concept): switched off as shipped; switched on, a rate per hour for all
 * trades and one per trade where it differs. Never a rate per role or per
 * person. Seeing and changing it is what the settings take.
 */
@Controller('settings/costs')
export class CostSettingsController {
  constructor(private readonly database: Database) {}

  @Get()
  @RequiresPermission('settings.read')
  read(@CurrentIdentity() identity: Asking): Promise<CostSettings> {
    return this.database.forTenant(identity, (tx) => costSettingsOf(tx))
  }

  /**
   * Changes what the request names and keeps the rest: switching the view off
   * with `{ enabled: false }` alone keeps every rate, also one somebody else
   * saved meanwhile. It holds in every area, so only whoever sees every area
   * changes it.
   */
  @Put()
  @RequiresPermission('settings.write')
  set(@CurrentIdentity() identity: Asking, @Body() body: unknown): Promise<CostSettings> {
    const said = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>

    return this.database.forTenant(identity, async (tx) => {
      await changedInEveryArea(tx)

      // The row first, as shipped where there is none, then read under a lock:
      // two changes at once follow each other, also the very first two.
      await tx
        .insert(costSettings)
        .values({ tenantId: identity.tenantId, ...shippedCostSettings })
        .onConflictDoNothing({ target: [costSettings.tenantId] })

      const [held] = await tx.select().from(costSettings).for('update')
      const before = held ?? shippedCostSettings
      const values = {
        enabled: 'enabled' in said ? said['enabled'] : before.enabled,
        standardRateCents:
          'standardRateCents' in said
            ? (said['standardRateCents'] ?? null)
            : before.standardRateCents,
        tradeRatesCents:
          'tradeRatesCents' in said ? (said['tradeRatesCents'] ?? {}) : before.tradeRatesCents,
      }

      refuse(costSettingsProblems(values))

      const settings: CostSettings = {
        enabled: values.enabled as boolean,
        standardRateCents: values.standardRateCents as number | null,
        tradeRatesCents: values.tradeRatesCents as Partial<Record<CostTrade, number>>,
      }

      await tx
        .insert(costSettings)
        .values({ tenantId: identity.tenantId, ...settings })
        .onConflictDoUpdate({
          target: [costSettings.tenantId],
          set: { ...settings, updatedAt: new Date() },
        })

      return settings
    })
  }
}

import { Body, Controller, Get, Put } from '@nestjs/common'
import {
  type CostSettings,
  costSettingsProblems,
  type CostTrade,
} from '@opengewerk/haustechnik-domain'
import { CurrentIdentity, Database, RequiresMembership } from '@opengewerk/platform-server'

import { costSettings } from '../database/schema/index.js'
import { costSettingsOf } from '../figures/costs.js'
import { RequiresPermission } from './authorization.js'
import { type Asking, refuse } from './places.js'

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

  @Put()
  @RequiresPermission('settings.write')
  set(@CurrentIdentity() identity: Asking, @Body() body: unknown): Promise<CostSettings> {
    const said = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
    const values = {
      enabled: said['enabled'],
      standardRateCents: said['standardRateCents'] ?? null,
      tradeRatesCents: said['tradeRatesCents'] ?? {},
    }

    refuse(costSettingsProblems(values))

    const settings: CostSettings = {
      enabled: values.enabled as boolean,
      standardRateCents: values.standardRateCents as number | null,
      tradeRatesCents: values.tradeRatesCents as Partial<Record<CostTrade, number>>,
    }

    return this.database.forTenant(identity, async (tx) => {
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

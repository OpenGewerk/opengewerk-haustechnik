import { calendarFeedsSchema } from '@opengewerk/platform-server'

/**
 * The address the own calendar of a person subscribes to (#659), read only:
 * the building block of the foundation (`calendarFeedsSchema`). What stays
 * behind is the hash of the token in the address; the address is shown once,
 * a new one ends the one before it, and an ended one goes ninety days after
 * its end. All of a person go with the data of an access after its last day.
 */
export const calendarFeeds = calendarFeedsSchema()

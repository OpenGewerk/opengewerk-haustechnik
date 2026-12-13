-- Takes back 0134_calendar_feeds: the addresses of the own calendars go, and
-- every calendar subscribed to one finds nothing there any more.
DROP FUNCTION IF EXISTS "calendar_feed_for"(text);--> statement-breakpoint
DROP TABLE IF EXISTS "calendar_feeds";

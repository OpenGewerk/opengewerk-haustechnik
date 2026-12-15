-- A file the virus scanner refused, told by mail and by push to whoever
-- manages the accesses (#723, decided 15.12.2026).
--
-- - `mail_kind` gets `infected_file`, the mail of a finding, once per person
--   and day.
-- - `push_kind` gets the occasion `infected_file`, in front of the test
--   message like every occasion before it.

ALTER TYPE "public"."mail_kind" ADD VALUE IF NOT EXISTS 'infected_file';--> statement-breakpoint
ALTER TYPE "public"."push_kind" ADD VALUE IF NOT EXISTS 'infected_file' BEFORE 'test';

-- Takes back 0140 (#743). The prints it removed do not come back; they were
-- prints of evidence that went after its retention.
DROP FUNCTION IF EXISTS "refused_print_lets_go_of_its_file"(uuid, text);--> statement-breakpoint
DROP TRIGGER IF EXISTS "refuses_an_emptied_evidence" ON "evidence_signed_prints";--> statement-breakpoint
DROP TRIGGER IF EXISTS "refuses_an_emptied_evidence" ON "prints";--> statement-breakpoint
DROP FUNCTION IF EXISTS "refuses_an_emptied_evidence"();

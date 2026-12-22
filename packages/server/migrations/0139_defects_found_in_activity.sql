-- What was found at an activity (#734). The timeline sorts what was begun at a
-- place by the first thing that followed it at the same activity, a defect
-- among them, before it cuts its page. Without the index every begun activity
-- read all defects of the operator for it.
--
-- **Fits the version before it**: it reads and writes the same rows.
CREATE INDEX "defects_found_in_activity_idx" ON "defects" USING btree ("tenant_id","found_in_activity_id");

-- Takes the retention while the building stands out of the end of a retention
-- again, back to 0084 with the search path of 0117. Before 0142 such an
-- evidence would end with the next inspection and be proposed for deletion, so
-- the rollback stops while one is there. As owner under FORCE the count would
-- see no row. Run as the superuser, like every rollback.
ALTER TABLE "evidence" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM public.evidence e
		 WHERE e.emptied_at IS NULL AND e.state -> 'retention' ->> 'kind' = 'while_building_stands'
	) THEN
		RAISE EXCEPTION 'Nachweise bleiben hier, solange das Gebäude steht. Die Fassung davor würde sie mit der nächsten Prüfung zum Löschen vorschlagen; die Rücknahme hält deshalb an.'
			USING ERRCODE = 'check_violation';
	END IF;
END
$$;--> statement-breakpoint
ALTER TABLE "evidence" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "evidence_retention_ends"(p_evidence uuid) RETURNS date
	LANGUAGE sql
	STABLE
	SET search_path = pg_catalog, public, pg_temp
AS $$
	WITH e AS (
		SELECT e.duty_id, e.performed_on, e.state -> 'retention' AS r
		  FROM public.evidence e
		 WHERE e.id = p_evidence AND e.emptied_at IS NULL
	), rule AS (
		SELECT e.performed_on,
		       CASE
		         WHEN e.r ->> 'kind' = 'years'
		           THEN (e.performed_on + make_interval(years => (e.r ->> 'years')::int))::date
		         WHEN e.r ->> 'kind' = 'while_in_use' AND d.asset_id IS NOT NULL
		           THEN (SELECT (min(l.valid_from) + make_interval(years => coalesce((e.r ->> 'yearsAfter')::int, 0)))::date
		                   FROM public.asset_lifecycle l
		                  WHERE l.asset_id = d.asset_id AND l.state = 'removed' AND l.deleted_at IS NULL)
		         ELSE (SELECT min(n.performed_on) FROM public.evidence n
		                WHERE n.duty_id = e.duty_id AND n.performed_on > e.performed_on
		                  AND NOT EXISTS (SELECT 1 FROM public.evidence_voidings v WHERE v.evidence_id = n.id))
		       END AS day
		  FROM e
		  JOIN public.duties d ON d.id = e.duty_id
	)
	SELECT CASE
	         WHEN rule.day IS NULL THEN NULL
	         ELSE greatest(rule.day, (rule.performed_on + make_interval(years => coalesce(s.minimum_years, 0)))::date)
	       END
	  FROM rule
	  LEFT JOIN public.evidence_retention_settings s
	    ON s.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
$$;

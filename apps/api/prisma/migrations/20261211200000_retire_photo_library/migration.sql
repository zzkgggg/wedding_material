BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- The photo library is retired. Its code is gone; its data is removed by
-- scripts/cleanup/remove-photo-data.mjs before these tables may be dropped.
-- Two triggers on the shared asset table write into photo-only tables, so they
-- must go first: otherwise every asset write would fail once those tables are gone.
DROP TRIGGER IF EXISTS "photo_location_revision" ON "EagleAsset";
DROP TRIGGER IF EXISTS "photo_map_dirty" ON "EagleAsset";
-- Only the trigger above called this function. mark_photo_map_dirty() is different:
-- the photo-only tables carry triggers that call it too, so it may only go once they do.
DROP FUNCTION IF EXISTS invalidate_photo_location_revision();

-- Partial indexes that only served the photo library; no query reads them any more.
DROP INDEX IF EXISTS "EagleAsset_photo_active_order_idx";
DROP INDEX IF EXISTS "EagleAsset_photo_public_active_order_idx";

-- The change-notification trigger on every shared table runs one dynamic query that
-- joined the photo face and group-member tables. Replace it whether or not the photo
-- tables still exist: once they are gone, every write to a shared table would fail.
-- Triggers on the photo-only tables call the function by identity and keep working;
-- their rows are no longer announced, because nothing listens for them.
CREATE OR REPLACE FUNCTION notify_sekereagle_workspace_changes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE projection text; source text; visibility text; scope record;
BEGIN
  SELECT 'jsonb_build_object(' || string_agg(format('%L,r.%I', name, name), ',') || ')'
    INTO projection FROM unnest(string_to_array(TG_ARGV[1], ',')) name;
  IF TG_OP = 'UPDATE' THEN
    source := format('(SELECT %s AS d FROM changed r EXCEPT SELECT %s AS d FROM previous r)
      UNION (SELECT %s AS d FROM previous r EXCEPT SELECT %s AS d FROM changed r)', projection, projection, projection, projection);
  ELSE source := format('SELECT %s AS d FROM changed r', projection); END IF;
  IF TG_TABLE_NAME='EagleMediaJob' AND TG_OP='UPDATE' THEN
    -- Keep the original global-NOTIFY-lock exemption for forward claims and leases.
    source := 'WITH claims AS MATERIALIZED (
      SELECT n.id FROM changed n JOIN previous o ON o.id=n.id
      WHERE n.status=''PROCESSING'' AND o.status IN (''PENDING'',''PROCESSING'')
        AND n."lockedAt" IS NOT NULL AND (o."lockedAt" IS NULL OR n."lockedAt">=o."lockedAt")
        AND n."availableAt" IS NOT DISTINCT FROM o."availableAt"
        AND n."dependsOnJobId" IS NOT DISTINCT FROM o."dependsOnJobId"
    ), meaningful_new AS (SELECT * FROM changed WHERE id NOT IN (SELECT id FROM claims)),
       meaningful_old AS (SELECT * FROM previous WHERE id NOT IN (SELECT id FROM claims)) ' ||
       replace(replace(source,'FROM changed r','FROM meaningful_new r'),'FROM previous r','FROM meaningful_old r');
  END IF;
  visibility := CASE TG_ARGV[2]
    WHEN 'private' THEN 'false'
    WHEN 'asset' THEN 'NOT (d->>''isPrivate'')::boolean'
    WHEN 'relation' THEN 'a.id IS NOT NULL AND NOT a."isPrivate"'
    WHEN 'analysis' THEN 'a.id IS NOT NULL AND NOT a."isPrivate"'
    WHEN 'operation' THEN 'op.id IS NOT NULL AND NOT op."isPrivate"'
    ELSE 'NOT coalesce((d->>''isPrivate'')::boolean,false)' END;
  FOR scope IN EXECUTE format('
    WITH delta AS MATERIALIZED (%s)
    SELECT coalesce(d->>''ownerId'',d->>''uploaderId'') AS owner_id,
      d->>''libraryMode'' AS mode, bool_or(%s) AS public
    FROM delta
    LEFT JOIN "EagleAssetColorAnalysis" ca ON %L=''analysis'' AND ca.id=d->>''analysisId''
      AND ca."ownerId"=d->>''ownerId'' AND ca."libraryMode"::text=d->>''libraryMode''
    LEFT JOIN "EagleAssetOperation" op ON %L=''operation'' AND op.id=d->>''operationId''
      AND op."ownerId"=d->>''ownerId'' AND op."libraryMode"::text=d->>''libraryMode''
    LEFT JOIN "EagleAsset" a ON a.id=coalesce(d->>''assetId'',ca."assetId")
      AND a."ownerId"=d->>''ownerId'' AND a."libraryMode"::text=d->>''libraryMode''
    GROUP BY coalesce(d->>''ownerId'',d->>''uploaderId''),d->>''libraryMode''',
    source,visibility,TG_ARGV[2],TG_ARGV[2])
  LOOP
    IF scope.owner_id IS NOT NULL AND scope.mode = 'MATERIAL' THEN
      PERFORM pg_notify('sekereagle_workspace_changes',json_build_object(
        'ownerId',scope.owner_id,'libraryMode',scope.mode,
        'kinds',string_to_array(TG_ARGV[0],','),'public',scope.public)::text);
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- Drop the photo-only tables only once every one of them is empty. A database that
-- still holds photo data keeps them, untouched, until the cleanup tool has run.
DO $$
DECLARE
  photo_tables text[] := ARRAY[
    'EaglePhotoMetadata', 'EaglePhotoPerson', 'EaglePhotoFace', 'EaglePhotoGroup',
    'EaglePhotoGroupMember', 'EaglePhotoPersonSeparation', 'EaglePhotoAgentPreference',
    'EaglePhotoAgentTask', 'EaglePhotoAgentEvent', 'EaglePhotoAgentSuggestion',
    'EaglePhotoLocation', 'EaglePhotoMapState', 'EaglePhotoMapSnapshot', 'EaglePhotoMapPoint',
    'EaglePhotoMapCell', 'EagleLibraryTransfer', 'EagleAssetTransferFacts'
  ];
  name text;
  nonempty boolean;
  blocked boolean := false;
BEGIN
  FOREACH name IN ARRAY photo_tables LOOP
    -- to_regclass folds an unquoted name to lower case: quote it, or every table reads as missing.
    IF to_regclass(format('%I', name)) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I)', name) INTO nonempty;
    IF nonempty THEN
      RAISE NOTICE 'photo data still present in %; run scripts/cleanup/remove-photo-data.mjs first', name;
      blocked := true;
      EXIT;
    END IF;
  END LOOP;
  IF NOT blocked THEN
    FOREACH name IN ARRAY photo_tables LOOP
      EXECUTE format('DROP TABLE IF EXISTS %I CASCADE', name);
    END LOOP;
    -- No table carries a trigger that calls these functions any more.
    DROP FUNCTION IF EXISTS mark_photo_map_dirty();
    DROP FUNCTION IF EXISTS assign_photo_agent_number();
    DROP FUNCTION IF EXISTS prevent_photo_agent_event_mutation();
  END IF;
END $$;
COMMIT;

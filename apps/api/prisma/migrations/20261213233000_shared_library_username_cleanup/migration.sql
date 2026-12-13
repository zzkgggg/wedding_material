-- Drop PersonalAccessToken (Connections / PAT feature removed)
DROP TABLE IF EXISTS "PersonalAccessToken";

-- Add username to User (backfill from email prefix, default via trigger if omitted)
ALTER TABLE "User" ADD COLUMN "username" TEXT NOT NULL DEFAULT '';
UPDATE "User"
SET "username" = COALESCE(NULLIF(BTRIM(split_part("email", '@', 1)), ''), "email")
WHERE BTRIM("username") = '';

CREATE OR REPLACE FUNCTION default_user_username() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."username" IS NULL OR BTRIM(NEW."username") = '' THEN
    NEW."username" := COALESCE(NULLIF(BTRIM(split_part(NEW."email", '@', 1)), ''), NEW."email");
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER user_default_username
BEFORE INSERT ON "User"
FOR EACH ROW EXECUTE FUNCTION default_user_username();

-- Track actual uploader on EagleAsset (backfill from ownerId, default via trigger if omitted)
ALTER TABLE "EagleAsset" ADD COLUMN "uploadedById" TEXT;
UPDATE "EagleAsset" SET "uploadedById" = "ownerId" WHERE "uploadedById" IS NULL;
ALTER TABLE "EagleAsset"
  ADD CONSTRAINT "EagleAsset_uploadedById_fkey"
  FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "EagleAsset_ownerId_libraryMode_uploadedById_idx"
  ON "EagleAsset"("ownerId", "libraryMode", "uploadedById");

CREATE OR REPLACE FUNCTION default_eagle_asset_uploader() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."uploadedById" IS NULL THEN
    NEW."uploadedById" := NEW."ownerId";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER eagle_asset_default_uploader
BEFORE INSERT ON "EagleAsset"
FOR EACH ROW EXECUTE FUNCTION default_eagle_asset_uploader();

-- Track initiating actor on uploads, operations, and edit renders
ALTER TABLE "UploadSession" ADD COLUMN "createdByUserId" TEXT;
UPDATE "UploadSession" SET "createdByUserId" = "uploaderId" WHERE "createdByUserId" IS NULL;
ALTER TABLE "UploadSession"
  ADD CONSTRAINT "UploadSession_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EagleAssetOperation" ADD COLUMN "actorUserId" TEXT;
UPDATE "EagleAssetOperation" SET "actorUserId" = "ownerId" WHERE "actorUserId" IS NULL;
ALTER TABLE "EagleAssetOperation"
  ADD CONSTRAINT "EagleAssetOperation_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EagleEditRender" ADD COLUMN "createdByUserId" TEXT;
UPDATE "EagleEditRender" SET "createdByUserId" = "ownerId" WHERE "createdByUserId" IS NULL;
ALTER TABLE "EagleEditRender"
  ADD CONSTRAINT "EagleEditRender_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Establish canonical shared library owner and consolidate any existing multi-user MATERIAL rows
DO $$
DECLARE
  shared_owner_id TEXT;
  has_foreign_data BOOLEAN := FALSE;
BEGIN
  SELECT "value" INTO shared_owner_id
  FROM "AppDeploymentIdentity"
  WHERE "id" = 'shared-library-owner';

  IF shared_owner_id IS NULL THEN
    SELECT u."id" INTO shared_owner_id
    FROM "User" u
    LEFT JOIN (
      SELECT "ownerId", COUNT(*) AS asset_count
      FROM "EagleAsset"
      WHERE "libraryMode" = 'MATERIAL'
      GROUP BY "ownerId"
    ) a ON a."ownerId" = u."id"
    ORDER BY
      COALESCE(a.asset_count, 0) DESC,
      CASE WHEN u."role" = 'ADMIN' THEN 0 ELSE 1 END ASC,
      u."createdAt" ASC,
      u."id" ASC
    LIMIT 1;
  END IF;

  IF shared_owner_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO "AppDeploymentIdentity" ("id", "value")
  VALUES ('shared-library-owner', shared_owner_id)
  ON CONFLICT ("id") DO NOTHING;

  SELECT EXISTS (
    SELECT 1 FROM "EagleAsset" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id
    UNION ALL
    SELECT 1 FROM "EagleManualTag" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id
    UNION ALL
    SELECT 1 FROM "EagleManualTagGroup" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id
    UNION ALL
    SELECT 1 FROM "EagleSmartFolder" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id
  ) INTO has_foreign_data;

  IF NOT has_foreign_data THEN
    RETURN;
  END IF;

  -- Save cross-parent relationships for non-shared owners before moving assets and tags
  CREATE TEMP TABLE tmp_asset_manual_tag ON COMMIT DROP AS
  SELECT "assetId", "tagId", "assignedByUser", "assignmentProvenance", "createdAt"
  FROM "EagleAssetManualTag"
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;

  CREATE TEMP TABLE tmp_tag_group_membership ON COMMIT DROP AS
  SELECT "tagId", "groupId", "createdAt"
  FROM "EagleManualTagGroupMembership"
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;

  CREATE TEMP TABLE tmp_tag_primary_group ON COMMIT DROP AS
  SELECT "id" AS "tagId", "groupId"
  FROM "EagleManualTag"
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id AND "groupId" IS NOT NULL;

  CREATE TEMP TABLE tmp_smart_folder_tag_dep ON COMMIT DROP AS
  SELECT "smartFolderId", "manualTagId", "createdAt"
  FROM "EagleSmartFolderManualTagDependency"
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;

  CREATE TEMP TABLE tmp_smart_folder_parent ON COMMIT DROP AS
  SELECT "id", "parentId"
  FROM "EagleSmartFolder"
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id AND "parentId" IS NOT NULL;

  CREATE TEMP TABLE tmp_media_job_dep ON COMMIT DROP AS
  SELECT "id", "dependsOnJobId"
  FROM "EagleMediaJob"
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id AND "dependsOnJobId" IS NOT NULL;

  -- Clear derived/rebuildable caches and foreign-owner cross-parent rows
  DELETE FROM "EagleLibraryReadChange" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleLibraryReadState" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleDuplicateGroup" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleDuplicateDismissal" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleSmartFolderSemanticMatch" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleSmartFolderSemanticSnapshot" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleSmartFolderManualTagDependency" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleSmartFolderAiTagDependency" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleAssetManualTagIngestion" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleAssetManualTag" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleVectorTagSuggestion" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleTagMemberDistance" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleTagSemanticBuild" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleManualTagSemanticConfig" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleTagPrototype" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleTagPrototypeSnapshot" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleAssetAiTag" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleAiAnalysisRun" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleAiTag" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleManualTagGroupMembership" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "LibraryAgentRequestItem" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleProcessingSetting" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleTaskPolicy" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleWatermarkPreset" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;

  -- Detach foreign-owner references to EagleAsset before updating EagleAsset.ownerId
  UPDATE "EagleEditRender"
  SET "commandOperationId" = NULL
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleAssetOperationItem" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  DELETE FROM "EagleAssetOperation" WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;

  UPDATE "EagleImportRunItem"
  SET "assetId" = NULL, "activeUploadSessionId" = NULL
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  UPDATE "EagleExternalAsset"
  SET "assetId" = NULL
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  UPDATE "EagleBrowserCapture"
  SET "assetId" = NULL
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  UPDATE "EagleUploadSessionState"
  SET "assetId" = NULL, "replacementAssetId" = NULL
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  UPDATE "UploadSession"
  SET "eagleAssetId" = NULL
  WHERE "libraryMode" = 'MATERIAL' AND "uploaderId" <> shared_owner_id;
  UPDATE "EagleMediaJob"
  SET "dependsOnJobId" = NULL
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;
  UPDATE "EagleManualTag"
  SET "groupId" = NULL
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;

  -- Consolidate assets into shared_owner_id (child tables cascade via ON UPDATE CASCADE; uploadedById stays intact)
  UPDATE "EagleAsset"
  SET "ownerId" = shared_owner_id
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;

  -- Restore media job dependencies
  UPDATE "EagleMediaJob" j
  SET "dependsOnJobId" = d."dependsOnJobId"
  FROM tmp_media_job_dep d
  WHERE j."id" = d."id";

  -- Merge EagleManualTagGroup into shared_owner_id
  CREATE TEMP TABLE tmp_group_map (old_id TEXT PRIMARY KEY, new_id TEXT NOT NULL) ON COMMIT DROP;
  INSERT INTO tmp_group_map (old_id, new_id)
  SELECT src."id", COALESCE(dst."id", src."id")
  FROM "EagleManualTagGroup" src
  LEFT JOIN "EagleManualTagGroup" dst
    ON dst."ownerId" = shared_owner_id
   AND dst."libraryMode" = 'MATERIAL'
   AND dst."normalizedName" = src."normalizedName"
  WHERE src."libraryMode" = 'MATERIAL' AND src."ownerId" <> shared_owner_id;

  UPDATE tmp_group_map m
  SET new_id = keeper.keep_id
  FROM (
    SELECT g."id", FIRST_VALUE(g."id") OVER (
      PARTITION BY g."normalizedName" ORDER BY g."createdAt" ASC, g."id" ASC
    ) AS keep_id
    FROM "EagleManualTagGroup" g
    JOIN tmp_group_map gm ON gm.old_id = g."id" AND gm.old_id = gm.new_id
  ) keeper
  WHERE m.old_id = keeper."id" AND m.new_id = m.old_id AND keeper.keep_id <> m.old_id;

  DELETE FROM "EagleManualTagGroup" g
  USING tmp_group_map m
  WHERE g."id" = m.old_id AND m.old_id <> m.new_id;

  UPDATE "EagleManualTagGroup" g
  SET "ownerId" = shared_owner_id
  FROM tmp_group_map m
  WHERE g."id" = m.old_id AND m.old_id = m.new_id;

  -- Merge EagleManualTag into shared_owner_id (matching by systemKey first, then normalizedName)
  CREATE TEMP TABLE tmp_tag_map (old_id TEXT PRIMARY KEY, new_id TEXT NOT NULL) ON COMMIT DROP;
  INSERT INTO tmp_tag_map (old_id, new_id)
  SELECT
    src."id",
    COALESCE(dst_sys."id", dst_name."id", src."id")
  FROM "EagleManualTag" src
  LEFT JOIN "EagleManualTag" dst_sys
    ON src."systemKey" IS NOT NULL
   AND dst_sys."ownerId" = shared_owner_id
   AND dst_sys."libraryMode" = 'MATERIAL'
   AND dst_sys."systemKey" = src."systemKey"
  LEFT JOIN "EagleManualTag" dst_name
    ON dst_name."ownerId" = shared_owner_id
   AND dst_name."libraryMode" = 'MATERIAL'
   AND dst_name."normalizedName" = src."normalizedName"
  WHERE src."libraryMode" = 'MATERIAL' AND src."ownerId" <> shared_owner_id;

  -- Deduplicate among multiple foreign owners sharing the same normalizedName or systemKey
  UPDATE tmp_tag_map m
  SET new_id = keeper.keep_id
  FROM (
    SELECT t."id", FIRST_VALUE(t."id") OVER (
      PARTITION BY t."normalizedName" ORDER BY t."createdAt" ASC, t."id" ASC
    ) AS keep_id
    FROM "EagleManualTag" t
    JOIN tmp_tag_map tm ON tm.old_id = t."id" AND tm.old_id = tm.new_id
  ) keeper
  WHERE m.old_id = keeper."id" AND m.new_id = m.old_id AND keeper.keep_id <> m.old_id;

  DELETE FROM "EagleManualTag" t
  USING tmp_tag_map m
  WHERE t."id" = m.old_id AND m.old_id <> m.new_id;

  UPDATE "EagleManualTag" t
  SET "ownerId" = shared_owner_id
  FROM tmp_tag_map m
  WHERE t."id" = m.old_id AND m.old_id = m.new_id;

  -- Restore primary tag groups and memberships
  UPDATE "EagleManualTag" t
  SET "groupId" = gm.new_id
  FROM tmp_tag_primary_group pg
  JOIN tmp_tag_map tm ON tm.old_id = pg."tagId"
  JOIN tmp_group_map gm ON gm.old_id = pg."groupId"
  WHERE t."id" = tm.new_id AND t."groupId" IS NULL;

  INSERT INTO "EagleManualTagGroupMembership" ("libraryMode", "ownerId", "tagId", "groupId", "createdAt")
  SELECT 'MATERIAL'::"LibraryMode", shared_owner_id, tm.new_id, gm.new_id, src."createdAt"
  FROM tmp_tag_group_membership src
  JOIN tmp_tag_map tm ON tm.old_id = src."tagId"
  JOIN tmp_group_map gm ON gm.old_id = src."groupId"
  ON CONFLICT DO NOTHING;

  -- Restore asset-tag links
  INSERT INTO "EagleAssetManualTag" (
    "libraryMode", "ownerId", "assetId", "tagId", "assignedByUser", "assignmentProvenance", "createdAt"
  )
  SELECT
    'MATERIAL'::"LibraryMode",
    shared_owner_id,
    src."assetId",
    tm.new_id,
    src."assignedByUser",
    src."assignmentProvenance",
    src."createdAt"
  FROM tmp_asset_manual_tag src
  JOIN tmp_tag_map tm ON tm.old_id = src."tagId"
  ON CONFLICT DO NOTHING;

  -- Move smart folders (disambiguating any colliding normalizedName)
  UPDATE "EagleSmartFolder"
  SET "parentId" = NULL
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;

  UPDATE "EagleSmartFolder" sf
  SET
    "name" = sf."name" || ' (' || left(sf."id", 6) || ')',
    "normalizedName" = sf."normalizedName" || ' (' || left(sf."id", 6) || ')'
  WHERE sf."libraryMode" = 'MATERIAL'
    AND sf."ownerId" <> shared_owner_id
    AND EXISTS (
      SELECT 1 FROM "EagleSmartFolder" other
      WHERE other."libraryMode" = 'MATERIAL'
        AND other."normalizedName" = sf."normalizedName"
        AND other."id" <> sf."id"
    );

  UPDATE "EagleSmartFolder"
  SET "ownerId" = shared_owner_id
  WHERE "libraryMode" = 'MATERIAL' AND "ownerId" <> shared_owner_id;

  UPDATE "EagleSmartFolder" sf
  SET "parentId" = p."parentId"
  FROM tmp_smart_folder_parent p
  WHERE sf."id" = p."id";

  INSERT INTO "EagleSmartFolderManualTagDependency" ("libraryMode", "ownerId", "smartFolderId", "manualTagId", "createdAt")
  SELECT 'MATERIAL'::"LibraryMode", shared_owner_id, src."smartFolderId", tm.new_id, src."createdAt"
  FROM tmp_smart_folder_tag_dep src
  JOIN tmp_tag_map tm ON tm.old_id = src."manualTagId"
  ON CONFLICT DO NOTHING;

  -- Request library-reader rebuild for the shared owner if read state exists
  DELETE FROM "EagleLibraryReadChange" WHERE "ownerId" = shared_owner_id AND "libraryMode" = 'MATERIAL';
  DELETE FROM "EagleLibraryReadState" WHERE "ownerId" = shared_owner_id AND "libraryMode" = 'MATERIAL';
END $$;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- The library agent records requests for approval and an append-only history.
-- Every table is owner scoped and exists only in the material library.
CREATE TABLE "LibraryAgentPreference" (
 "ownerId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
 "libraryMode" "LibraryMode" NOT NULL DEFAULT 'MATERIAL',
 instructions TEXT NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 1,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 PRIMARY KEY ("ownerId", "libraryMode"),
 CONSTRAINT library_agent_preference_mode CHECK ("libraryMode"='MATERIAL'),
 CONSTRAINT library_agent_preference_revision CHECK (revision > 0),
 CONSTRAINT library_agent_preference_size CHECK (char_length(instructions) <= 8000)
);
CREATE TRIGGER library_mode_immutable BEFORE UPDATE OF "libraryMode" ON "LibraryAgentPreference" FOR EACH ROW EXECUTE FUNCTION enforce_library_mode_immutable();

CREATE TABLE "LibraryAgentRequest" (
 "id" TEXT PRIMARY KEY,
 "number" INTEGER NOT NULL,
 "ownerId" TEXT NOT NULL,
 "libraryMode" "LibraryMode" NOT NULL DEFAULT 'MATERIAL',
 "kind" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'OPEN',
 "title" TEXT NOT NULL,
 "rationale" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT library_agent_request_mode CHECK ("libraryMode"='MATERIAL'),
 CONSTRAINT library_agent_request_number CHECK ("number" > 0),
 -- Kinds are registered in code; the database only guards the shape of the name.
 CONSTRAINT library_agent_request_kind CHECK (kind ~ '^[a-z][a-z0-9_]{0,63}$'),
 CONSTRAINT library_agent_request_status CHECK (status IN ('OPEN','CANCELLED')),
 CONSTRAINT library_agent_request_title CHECK (char_length(title) BETWEEN 1 AND 200)
);
CREATE UNIQUE INDEX "LibraryAgentRequest_ownerId_libraryMode_id_key" ON "LibraryAgentRequest"("ownerId","libraryMode","id");
CREATE UNIQUE INDEX "LibraryAgentRequest_ownerId_libraryMode_number_key" ON "LibraryAgentRequest"("ownerId","libraryMode","number");
CREATE INDEX "LibraryAgentRequest_ownerId_libraryMode_createdAt_id_idx" ON "LibraryAgentRequest"("ownerId","libraryMode","createdAt","id");
CREATE TRIGGER library_mode_immutable BEFORE UPDATE OF "libraryMode" ON "LibraryAgentRequest" FOR EACH ROW EXECUTE FUNCTION enforce_library_mode_immutable();
CREATE FUNCTION keep_library_agent_request_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId" THEN
  RAISE EXCEPTION 'library agent request reference is immutable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER library_agent_request_reference BEFORE UPDATE OF "number","ownerId" ON "LibraryAgentRequest" FOR EACH ROW EXECUTE FUNCTION keep_library_agent_request_reference();

CREATE TABLE "LibraryAgentRequestItem" (
 "id" TEXT PRIMARY KEY,
 "number" INTEGER NOT NULL,
 "ownerId" TEXT NOT NULL,
 "libraryMode" "LibraryMode" NOT NULL DEFAULT 'MATERIAL',
 "requestId" TEXT NOT NULL,
 "assetId" TEXT NOT NULL,
 "assetRevision" INTEGER NOT NULL,
 "assetRowVersion" INTEGER NOT NULL,
 "value" JSONB NOT NULL,
 "rationale" TEXT,
 "status" TEXT NOT NULL DEFAULT 'PENDING',
 "operation" JSONB,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "reviewedAt" TIMESTAMP(3),
 CONSTRAINT library_agent_item_mode CHECK ("libraryMode"='MATERIAL'),
 CONSTRAINT library_agent_item_number CHECK ("number" > 0),
 CONSTRAINT library_agent_item_status CHECK (status IN ('PENDING','APPLYING','FAILED','ACCEPTED','REJECTED','UNDONE')),
 CONSTRAINT "LibraryAgentRequestItem_ownerId_libraryMode_requestId_fkey" FOREIGN KEY ("ownerId","libraryMode","requestId") REFERENCES "LibraryAgentRequest"("ownerId","libraryMode","id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "LibraryAgentRequestItem_ownerId_libraryMode_assetId_fkey" FOREIGN KEY ("ownerId","libraryMode","assetId") REFERENCES "EagleAsset"("ownerId","libraryMode","id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "LibraryAgentRequestItem_requestId_number_key" ON "LibraryAgentRequestItem"("requestId","number");
CREATE INDEX "LibraryAgentRequestItem_ownerId_libraryMode_assetId_asset_idx" ON "LibraryAgentRequestItem"("ownerId","libraryMode","assetId","assetRevision","status");
-- One open item per asset revision, so two agents cannot queue competing changes for the same asset.
CREATE UNIQUE INDEX library_agent_open_item ON "LibraryAgentRequestItem"("ownerId","libraryMode","assetId","assetRevision") WHERE status IN ('PENDING','APPLYING','FAILED');
CREATE TRIGGER library_mode_immutable BEFORE UPDATE OF "libraryMode" ON "LibraryAgentRequestItem" FOR EACH ROW EXECUTE FUNCTION enforce_library_mode_immutable();
CREATE FUNCTION keep_library_agent_item_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."number" IS DISTINCT FROM OLD."number" OR NEW."requestId" IS DISTINCT FROM OLD."requestId"
  OR NEW."assetId" IS DISTINCT FROM OLD."assetId" OR NEW."assetRevision" IS DISTINCT FROM OLD."assetRevision"
  OR NEW."assetRowVersion" IS DISTINCT FROM OLD."assetRowVersion" OR NEW.value IS DISTINCT FROM OLD.value THEN
  RAISE EXCEPTION 'library agent item proposal is immutable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER library_agent_item_snapshot BEFORE UPDATE OF "number","requestId","assetId","assetRevision","assetRowVersion",value ON "LibraryAgentRequestItem" FOR EACH ROW EXECUTE FUNCTION keep_library_agent_item_snapshot();

CREATE TABLE "LibraryAgentEvent" (
 "id" TEXT PRIMARY KEY,
 "ownerId" TEXT NOT NULL,
 "libraryMode" "LibraryMode" NOT NULL DEFAULT 'MATERIAL',
 "requestId" TEXT NOT NULL,
 "itemId" TEXT,
 "assetId" TEXT,
 "actor" TEXT NOT NULL CHECK ("actor" IN ('AGENT','HUMAN','SYSTEM')),
 "action" TEXT NOT NULL CHECK ("action" IN ('SUBMITTED','EXECUTION_STARTED','EXECUTED','EXECUTION_FAILED','REJECTED','UNDONE','CANCELLED','REVIEW_FAILED','UNDO_FAILED')),
 "details" JSONB NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT library_agent_event_request FOREIGN KEY ("ownerId","libraryMode","requestId") REFERENCES "LibraryAgentRequest"("ownerId","libraryMode","id") ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT library_agent_event_mode CHECK ("libraryMode"='MATERIAL')
);
CREATE INDEX "LibraryAgentEvent_scope_created_idx" ON "LibraryAgentEvent"("ownerId","libraryMode","requestId","createdAt","id");
CREATE TRIGGER library_mode_immutable BEFORE UPDATE OF "libraryMode" ON "LibraryAgentEvent" FOR EACH ROW EXECUTE FUNCTION enforce_library_mode_immutable();
CREATE FUNCTION prevent_library_agent_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Library agent history is append-only'; END;
$$;
CREATE TRIGGER library_agent_event_append_only BEFORE UPDATE OR DELETE ON "LibraryAgentEvent" FOR EACH ROW EXECUTE FUNCTION prevent_library_agent_event_mutation();
COMMIT;

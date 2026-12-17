ALTER TABLE "WeddingProject" ADD COLUMN "consents" JSONB NOT NULL DEFAULT '[]', ADD COLUMN "consentEpoch" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "WeddingOutline" ADD COLUMN "preparation" JSONB;
ALTER TABLE "WeddingQuestionnaire" ADD COLUMN "seat" INTEGER NOT NULL DEFAULT 0;
WITH ranked AS (SELECT id, row_number() OVER (PARTITION BY "projectId" ORDER BY id)-1 AS seat FROM "WeddingQuestionnaire" WHERE "projectId" IS NOT NULL)
UPDATE "WeddingQuestionnaire" q SET seat = r.seat FROM ranked r WHERE r.id=q.id;
CREATE TABLE "WeddingAnnotation" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "projectId" TEXT NOT NULL REFERENCES "WeddingProject"("id") ON UPDATE CASCADE,
 "anchor" TEXT NOT NULL, "version" INTEGER NOT NULL, "parentId" TEXT,
 "authorId" TEXT NOT NULL, "author" TEXT NOT NULL, "body" TEXT NOT NULL,
 "resolved" BOOLEAN NOT NULL DEFAULT false, "revision" INTEGER NOT NULL DEFAULT 1,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "WeddingAnnotation_projectId_createdAt_idx" ON "WeddingAnnotation"("projectId","createdAt");

-- CreateTable
CREATE TABLE "WeddingAccessGrant" (
    "ownerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "WeddingAccessGrant_pkey" PRIMARY KEY ("ownerId","userId")
);

-- CreateTable
CREATE TABLE "WeddingAgentSettings" (
    "ownerId" TEXT NOT NULL,
    "providers" JSONB NOT NULL DEFAULT '[]',
    "workerAt" TIMESTAMP(3),
    "codexOnline" BOOLEAN NOT NULL DEFAULT false,
    "syncReady" BOOLEAN NOT NULL DEFAULT false,
    "compatibleReady" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "WeddingAgentSettings_pkey" PRIMARY KEY ("ownerId")
);

-- CreateTable
CREATE TABLE "WeddingProject" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeddingProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeddingQuestionnaire" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "submission" TEXT NOT NULL,
    "etag" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL,
    "attachmentCount" INTEGER NOT NULL,
    "revision" TEXT NOT NULL,
    "projectId" TEXT,

    CONSTRAINT "WeddingQuestionnaire_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeddingSnapshot" (
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "etag" TEXT NOT NULL,
    "archive" TEXT NOT NULL,
    "answers" JSONB NOT NULL,

    CONSTRAINT "WeddingSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeddingAttachment" (
    "id" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "offset" INTEGER NOT NULL,
    "size" INTEGER NOT NULL,
    "allowed" BOOLEAN NOT NULL,
    "image" BOOLEAN NOT NULL,
    "preview" TEXT,

    CONSTRAINT "WeddingAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeddingOutline" (
    "projectId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "basis" TEXT NOT NULL,
    "provider" JSONB NOT NULL,
    "tree" JSONB NOT NULL,
    "evidence" JSONB NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WeddingOutline_pkey" PRIMARY KEY ("projectId","version")
);

-- CreateTable
CREATE TABLE "WeddingRun" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "authVersion" INTEGER NOT NULL,
    "projectId" TEXT,
    "nodeId" TEXT,
    "kind" TEXT NOT NULL,
    "workflow" TEXT NOT NULL DEFAULT 'interview-v1',
    "state" TEXT NOT NULL DEFAULT 'QUEUED',
    "stage" TEXT NOT NULL DEFAULT '排队中',
    "lockKey" TEXT,
    "lease" TEXT,
    "expiresAt" TIMESTAMP(3),
    "baseVersion" INTEGER NOT NULL DEFAULT 0,
    "basis" TEXT NOT NULL DEFAULT '',
    "provider" JSONB NOT NULL DEFAULT '{}',
    "message" TEXT,
    "checkpoint" JSONB NOT NULL DEFAULT '{}',
    "result" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,
    "appliedVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeddingRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WeddingProject_ownerId_updatedAt_idx" ON "WeddingProject"("ownerId", "updatedAt");

-- CreateIndex
CREATE INDEX "WeddingQuestionnaire_ownerId_submittedAt_idx" ON "WeddingQuestionnaire"("ownerId", "submittedAt");

-- CreateIndex
CREATE INDEX "WeddingQuestionnaire_projectId_idx" ON "WeddingQuestionnaire"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "WeddingQuestionnaire_ownerId_key_key" ON "WeddingQuestionnaire"("ownerId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "WeddingQuestionnaire_ownerId_submission_key" ON "WeddingQuestionnaire"("ownerId", "submission");

-- CreateIndex
CREATE INDEX "WeddingSnapshot_surveyId_idx" ON "WeddingSnapshot"("surveyId");

-- CreateIndex
CREATE INDEX "WeddingAttachment_snapshotId_idx" ON "WeddingAttachment"("snapshotId");

-- CreateIndex
CREATE UNIQUE INDEX "WeddingRun_lockKey_key" ON "WeddingRun"("lockKey");

-- CreateIndex
CREATE INDEX "WeddingRun_state_expiresAt_createdAt_idx" ON "WeddingRun"("state", "expiresAt", "createdAt");

-- CreateIndex
CREATE INDEX "WeddingRun_ownerId_kind_createdAt_idx" ON "WeddingRun"("ownerId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "WeddingRun_projectId_nodeId_createdAt_idx" ON "WeddingRun"("projectId", "nodeId", "createdAt");

-- AddForeignKey
ALTER TABLE "WeddingQuestionnaire" ADD CONSTRAINT "WeddingQuestionnaire_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "WeddingProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeddingSnapshot" ADD CONSTRAINT "WeddingSnapshot_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "WeddingQuestionnaire"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeddingAttachment" ADD CONSTRAINT "WeddingAttachment_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "WeddingSnapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeddingOutline" ADD CONSTRAINT "WeddingOutline_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "WeddingProject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeddingRun" ADD CONSTRAINT "WeddingRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "WeddingProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;

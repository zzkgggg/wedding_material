/** Non-shared domains. Shared library models belong to library-capabilities.ts only. */
export const PERSISTED_MODEL_OWNERS = [
  { id: 'authentication', tables: ['User', 'RefreshToken'] },
  { id: 'deployment', tables: ['AppDeploymentIdentity'] },
  {
    id: 'wedding',
    tables: [
      'WeddingAccessGrant',
      'WeddingAgentSettings',
      'WeddingProject',
      'WeddingQuestionnaire',
      'WeddingSnapshot',
      'WeddingAttachment',
      'WeddingOutline',
      'WeddingRun',
      'WeddingAnnotation',
    ],
  },
] as const;

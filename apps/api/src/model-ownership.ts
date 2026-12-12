/** Non-shared domains. Shared library models belong to library-capabilities.ts only. */
export const PERSISTED_MODEL_OWNERS = [
  { id: 'authentication', tables: ['User', 'RefreshToken', 'PersonalAccessToken'] },
  { id: 'deployment', tables: ['AppDeploymentIdentity'] },
] as const;

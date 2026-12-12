import type { OperationResponse } from './accepted-operation';
import type { AssetOperationSummary } from '@sekereagle/library-core';
import { request } from './api-client';
import { libraryApiPath } from './library-api-scope';

const base = '/api/eagle/agent';

export interface LibraryAgentKind {
  kind: string;
  label: string;
}

export interface LibraryAgentInstructionsValue {
  instructions: string;
  revision: number;
  updatedAt: string | null;
}

export interface LibraryAgentAsset {
  id: string;
  name: string;
  originalName: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  deletedAt: string | null;
  previewId: string | null;
  lifecycleStatus: string;
  mediaRevision: number;
  rowVersion: number;
  rating: number | null;
  createdAt: string;
}

export type LibraryAgentRequestStatus = 'OPEN' | 'CANCELLED';
export type LibraryAgentItemStatus = 'PENDING' | 'FAILED' | 'ACCEPTED' | 'REJECTED' | 'UNDONE';

export interface LibraryAgentRequestSummary {
  id: string;
  number: number;
  kind: string;
  status: LibraryAgentRequestStatus;
  title: string;
  rationale: string | null;
  createdAt: string;
  assetCount: number;
  pendingCount: number;
  acceptedCount: number;
  retryCount: number;
  rejectedCount: number;
  coverIds: string[];
}

export interface LibraryAgentRequestItem {
  id: string;
  number: number;
  assetId: string;
  assetRevision: number;
  assetRowVersion: number;
  value: object;
  rationale: string | null;
  status: LibraryAgentItemStatus;
  operation: object | null;
  createdAt: string;
  reviewedAt: string | null;
  asset: {
    id: string;
    name: string;
    originalName: string;
    mimeType: string;
    width: number | null;
    height: number | null;
    deletedAt: string | null;
    previewId: string | null;
  } | null;
}

export interface LibraryAgentRequest {
  id: string;
  number: number;
  kind: string;
  status: LibraryAgentRequestStatus;
  title: string;
  rationale: string | null;
  createdAt: string;
  items: LibraryAgentRequestItem[];
}

export type LibraryAgentActor = 'AGENT' | 'HUMAN' | 'SYSTEM';
export type LibraryAgentEventAction =
  | 'SUBMITTED'
  | 'EXECUTED'
  | 'EXECUTION_FAILED'
  | 'REJECTED'
  | 'UNDONE'
  | 'CANCELLED'
  | 'REVIEW_FAILED'
  | 'UNDO_FAILED';

export interface LibraryAgentEvent {
  id: string;
  requestId: string;
  itemId: string | null;
  assetId: string | null;
  actor: LibraryAgentActor;
  action: LibraryAgentEventAction;
  details: object;
  createdAt: string;
}

export type LibraryAgentReviewAction = 'ACCEPT' | 'REJECT';

/** Asset previews are bytes served under the material library scope. */
export function libraryAgentPreviewUrl(assetId: string): string {
  return libraryApiPath(`${base}/assets/${encodeURIComponent(assetId)}/preview`, 'MATERIAL');
}

export function listLibraryAgentKinds(signal?: AbortSignal) {
  return request<{ items: LibraryAgentKind[] }>(`${base}/kinds`, { signal });
}

export function getLibraryAgentInstructions(signal?: AbortSignal) {
  return request<LibraryAgentInstructionsValue>(`${base}/instructions`, { signal });
}

export function saveLibraryAgentInstructions(
  input: Pick<LibraryAgentInstructionsValue, 'instructions' | 'revision'>,
) {
  return request<LibraryAgentInstructionsValue>(`${base}/instructions`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function listLibraryAgentAssets(after?: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: '100' });
  if (after) query.set('after', after);
  return request<{ items: LibraryAgentAsset[]; next: string | null }>(`${base}/assets?${query}`, {
    signal,
  });
}

export function listLibraryAgentRequests(after?: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: '20' });
  if (after) query.set('after', after);
  return request<{ items: LibraryAgentRequestSummary[]; next: string | null }>(
    `${base}/requests?${query}`,
    { signal },
  );
}

export function getLibraryAgentRequest(idOrNumber: string, signal?: AbortSignal) {
  const path = /^\d+$/u.test(idOrNumber)
    ? `requests/by-number/${encodeURIComponent(idOrNumber)}`
    : `requests/${encodeURIComponent(idOrNumber)}`;
  return request<LibraryAgentRequest>(`${base}/${path}`, { signal });
}

export function getLibraryAgentRequestHistory(
  requestId: string,
  after?: string,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ limit: '20' });
  if (after) query.set('after', after);
  return request<{ items: LibraryAgentEvent[]; next: string | null }>(
    `${base}/requests/${encodeURIComponent(requestId)}/history?${query}`,
    { signal },
  );
}

export function reviewLibraryAgentRequest(
  requestId: string,
  itemIds: string[],
  action: LibraryAgentReviewAction,
) {
  return request<OperationResponse<AssetOperationSummary>>(
    `${base}/requests/${encodeURIComponent(requestId)}/review`,
    { method: 'POST', body: JSON.stringify({ itemIds, action }) },
  );
}

export function reviewLibraryAgentRequestItem(
  requestId: string,
  itemId: string,
  action: LibraryAgentReviewAction,
) {
  return request<OperationResponse<AssetOperationSummary>>(
    `${base}/requests/${encodeURIComponent(requestId)}/items/${encodeURIComponent(itemId)}/review`,
    { method: 'POST', body: JSON.stringify({ action }) },
  );
}

export function undoLibraryAgentRequestItem(requestId: string, itemId: string) {
  return request<OperationResponse<AssetOperationSummary>>(
    `${base}/requests/${encodeURIComponent(requestId)}/items/${encodeURIComponent(itemId)}/undo`,
    { method: 'POST', body: '{}' },
  );
}

export function cancelLibraryAgentRequest(requestId: string) {
  return request<{ id: string; status: 'CANCELLED' }>(
    `${base}/requests/${encodeURIComponent(requestId)}/cancel`,
    { method: 'POST', body: '{}' },
  );
}

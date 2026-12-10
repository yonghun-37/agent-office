import {adminRequest} from '../admin-request.ts';
import { emptyOverlay, mergeLayout, placedItems, rememberSavedRoomNames, validateLayout, type Overlay } from './model.ts';
import type { Manifest, TeamRoster } from '../types';
import { withTeamDesks } from './team-desks.ts';

export interface LayoutResponse {
  overlay: Overlay;
  etag: string | null;
  editable: boolean;
  error?: string;
}
export async function fetchLayout(base: Manifest, known?: LayoutResponse): Promise<LayoutResponse> {
  const response = await fetch('/office/layout', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw Error('배치 저장소에 연결할 수 없습니다.');
  const etag = response.headers.get('etag');
  const editable = response.headers.get('X-Office-Editable') !== '0';
  if (known && etag && etag === known.etag) return { overlay: known.overlay, etag, editable };
  const overlay = await response.json();
  if (overlay && typeof overlay === 'object') rememberSavedRoomNames(base, overlay);
  const problem = validateLayout(base, overlay);
  if (problem) throw Error(problem);
  return { overlay, etag, editable };
}
export function loadLayout(base: Manifest) {
  return fetchLayout(base).catch((error: unknown) => ({
    overlay: emptyOverlay(),
    etag: null,
    editable: false,
    error: error instanceof Error ? error.message : '배치를 불러오지 못했습니다.',
  }));
}
export async function putLayout(overlay: Overlay, etag: string | null): Promise<LayoutResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (etag) headers['If-Match'] = etag;
  const response = await adminRequest('/office/layout', { method: 'PUT', headers, body: JSON.stringify(overlay) });
  if (response.status === 412)
    throw Error('다른 화면에서 배치를 저장했습니다. 현재 배치를 내보낸 뒤 최신 배치를 불러오세요.');
  if (response.status === 403) throw Error('이 현장은 읽기 전용입니다.');
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw Error(typeof body?.detail === 'string' ? body.detail : '배치를 저장하지 못했습니다.');
  }
  return { overlay: await response.json(), etag: response.headers.get('etag'), editable: true };
}

export function resolveTeamLayout(base: Manifest, draft: Overlay, roster?: TeamRoster) {
  try {
    return { overlay: withTeamDesks(base, draft, roster), issue: '' };
  } catch (error) {
    // Keep a customized office editable so the user can restore the work room or place desks.
    return { overlay: draft, issue: error instanceof Error ? error.message : '팀 책상을 배치할 수 없습니다.' };
  }
}

// A custom manifest may include scenery outside the editable floor. Keep its live
// viewer available even if the editor cannot derive a safe route to that scenery.
export function initialViewerLayout(base: Manifest, saved: LayoutResponse, roster?: TeamRoster) {
  try {
    const {overlay, issue} = resolveTeamLayout(base, saved.overlay, roster);
    return {
      overlay,
      manifest: mergeLayout(base, overlay),
      items: placedItems(base, overlay),
      editorAvailable: true,
      issue,
    };
  } catch (error) {
    return {
      overlay: saved.overlay,
      manifest: base,
      items: [],
      editorAvailable: false,
      issue: error instanceof Error ? error.message : '편집용 이동 경로를 구성할 수 없습니다.',
    };
  }
}

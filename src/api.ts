import type {
  McpDocsJson,
  ProjectAsset,
  ProjectDetail,
  ProjectSummary,
  RobloxObject,
  TreeNode,
  ValidationReport,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || `Request failed (${res.status})` };
  }
  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(message);
  }
  return data as T;
}

export const api = {
  getMeta: () =>
    request<{
      serverInfo: { name: string; version: string };
      protocolVersion: string;
      baseUrl: string;
      toolCount: number;
      tools: McpDocsJson['sections']['tools'];
      services: string[];
      starterPlayerSubservices: string[];
      assetTypes: string[];
      extensionMap: Record<string, string>;
    }>('/api/meta'),

  listProjects: () => request<{ count: number; projects: ProjectSummary[] }>('/api/projects'),

  createProject: (payload: { project_name: string; project_id?: string; description?: string }) =>
    request<{ success: boolean; project: ProjectSummary }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getProjectDetail: (projectId: string) =>
    request<ProjectDetail>(`/api/projects/${encodeURIComponent(projectId)}`),

  deleteProject: (projectId: string) =>
    request<{ deleted: boolean }>(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    }),

  listObjects: (projectId: string) =>
    request<{ count: number; objects: RobloxObject[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/objects`
    ),

  getObject: (projectId: string, objectId: string) =>
    request<{ object: RobloxObject; xmlPreview: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/objects/${encodeURIComponent(objectId)}`
    ),

  createObject: (
    projectId: string,
    payload: { filename: string; object_data: Record<string, unknown> }
  ) =>
    request<{ success: boolean; createdCount: number; object: RobloxObject }>(
      `/api/projects/${encodeURIComponent(projectId)}/objects`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateObject: (projectId: string, objectId: string, updates: Record<string, unknown>) =>
    request<{ success: boolean; object: RobloxObject }>(
      `/api/projects/${encodeURIComponent(projectId)}/objects/${encodeURIComponent(objectId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ updates }),
      }
    ),

  deleteObject: (projectId: string, objectId: string, cascade = false) =>
    request<{ deleted: boolean; deletedCount?: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/objects/${encodeURIComponent(objectId)}?cascade=${cascade}`,
      { method: 'DELETE' }
    ),

  getTree: (projectId: string) =>
    request<{
      objectCount: number;
      orphanCount: number;
      orphans: Array<{ id: string; Name: string; ClassName: string; Parent: string | null }>;
      tree: TreeNode;
    }>(`/api/projects/${encodeURIComponent(projectId)}/tree`),

  listAssets: (projectId: string) =>
    request<{ assets: ProjectAsset[] }>(`/api/projects/${encodeURIComponent(projectId)}/assets`),

  addAsset: (
    projectId: string,
    payload: {
      name: string;
      asset_type: string;
      asset_id?: string;
      url?: string;
      description?: string;
    }
  ) =>
    request<{ success: boolean; asset: ProjectAsset }>(
      `/api/projects/${encodeURIComponent(projectId)}/assets`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  deleteAsset: (projectId: string, assetId: string) =>
    request<{ deleted: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}`,
      { method: 'DELETE' }
    ),

  validateProject: (projectId: string) =>
    request<ValidationReport>(`/api/projects/${encodeURIComponent(projectId)}/validate`, {
      method: 'POST',
    }),

  compileProject: (projectId: string, output_filename?: string, strict = false) =>
    request<{
      success: boolean;
      filename: string;
      sizeBytes: number;
      sha256: string;
      totalXmlItems: number;
      objectCount: number;
      downloadUrl: string;
      message: string;
      validation: ValidationReport;
    }>(`/api/projects/${encodeURIComponent(projectId)}/compile`, {
      method: 'POST',
      body: JSON.stringify({ output_filename, strict }),
    }),

  previewBuildXml: (projectId: string, filename: string) =>
    request<{ filename: string; sizeBytes: number; xml: string; truncated: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/builds/${encodeURIComponent(filename)}/preview`
    ),

  getDocsJson: () => request<McpDocsJson>('/mcp-docs.json'),

  callMcpRpc: (method: string, params?: Record<string, unknown>) =>
    request<Record<string, unknown>>('/mcp', {
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params: params || {},
      }),
    }),
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

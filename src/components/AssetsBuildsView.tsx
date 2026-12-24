import { useState } from 'react';
import { Code2, Copy, Download, Plus, Trash2, Wrench, X } from 'lucide-react';
import type { BuildRecord, ProjectAsset } from '../types';
import { api, formatBytes, formatRelativeTime } from '../api';

interface AssetsBuildsViewProps {
  projectId: string | null;
  builds: BuildRecord[];
  assets: ProjectAsset[];
  assetTypes: string[];
  onCompile: (outputFilename?: string) => Promise<void>;
  onAddAsset: (payload: {
    name: string;
    asset_type: string;
    asset_id?: string;
    url?: string;
    description?: string;
  }) => Promise<void>;
  onDeleteAsset: (assetId: string) => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function AssetsBuildsView({
  projectId,
  builds,
  assets,
  assetTypes,
  onCompile,
  onAddAsset,
  onDeleteAsset,
  onNotify,
}: AssetsBuildsViewProps) {
  const [outputName, setOutputName] = useState('');
  const [compiling, setCompiling] = useState(false);

  const [assetName, setAssetName] = useState('');
  const [assetType, setAssetType] = useState('image');
  const [assetId, setAssetId] = useState('');
  const [assetDesc, setAssetDesc] = useState('');

  const [previewXml, setPreviewXml] = useState<{ filename: string; xml: string; truncated: boolean } | null>(null);

  if (!projectId) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-ink-muted">
        Select a project to manage compiled builds and asset references.
      </div>
    );
  }

  async function handleCompile(e: React.FormEvent) {
    e.preventDefault();
    setCompiling(true);
    try {
      await onCompile(outputName.trim() || undefined);
      setOutputName('');
    } finally {
      setCompiling(false);
    }
  }

  async function handleAddAsset(e: React.FormEvent) {
    e.preventDefault();
    if (!assetName.trim()) return;
    await onAddAsset({
      name: assetName.trim(),
      asset_type: assetType,
      asset_id: assetId.trim() || undefined,
      description: assetDesc.trim() || undefined,
    });
    setAssetName('');
    setAssetId('');
    setAssetDesc('');
  }

  async function openXmlPreview(filename: string) {
    if (!projectId) return;
    try {
      const data = await api.previewBuildXml(projectId, filename);
      setPreviewXml(data);
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-10 px-6 py-8">
      {/* Compiled Builds Section */}
      <section>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Builds &amp; Assets</h1>
            <p className="mt-1 text-sm text-ink-muted">
              Download genuine Roblox Studio XML (.rbxlx) builds and manage project asset references.
            </p>
          </div>
          <form onSubmit={handleCompile} className="flex items-center gap-2">
            <input
              type="text"
              value={outputName}
              onChange={(e) => setOutputName(e.target.value)}
              placeholder="MyPlace.rbxlx (optional)"
              className="w-52 rounded-md border border-line-strong bg-panel px-3 py-2 font-mono text-xs text-ink placeholder:text-ink-subtle"
            />
            <button
              type="submit"
              disabled={compiling}
              className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wrench size={15} />
              {compiling ? 'Compiling...' : 'Compile .rbxlx'}
            </button>
          </form>
        </div>

        <div className="mt-5 overflow-x-auto rounded-lg border border-line bg-panel">
          {builds.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-ink-muted">
              No compiled builds yet. Run Compile .rbxlx to generate your downloadable Roblox place file.
            </div>
          ) : (
            <table className="w-full min-w-[740px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-panel-elevated text-xs font-medium text-ink-muted">
                  <th className="px-5 py-3">File</th>
                  <th className="px-4 py-3 text-right">Size</th>
                  <th className="px-4 py-3 text-right">XML Items</th>
                  <th className="px-4 py-3">SHA-256</th>
                  <th className="px-4 py-3">Compiled</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {builds.map((b) => (
                  <tr key={b.filename} className="hover:bg-panel-hover/50">
                    <td className="px-5 py-3.5 font-mono text-xs font-medium text-ink">
                      {b.filename}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs text-ink-muted tabular-nums">
                      {formatBytes(b.sizeBytes)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs text-ink-muted tabular-nums">
                      {b.totalItems}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-[11px] text-ink-subtle">
                      {b.sha256.slice(0, 14)}...
                    </td>
                    <td className="px-4 py-3.5 text-xs text-ink-muted tabular-nums whitespace-nowrap">
                      {formatRelativeTime(b.createdAt)}
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => openXmlPreview(b.filename)}
                          className="inline-flex items-center gap-1 rounded border border-line-strong bg-panel-elevated px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-panel-hover cursor-pointer"
                        >
                          <Code2 size={13} />
                          Inspect XML
                        </button>
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(b.downloadUrl);
                            onNotify('Download URL copied.', 'info');
                          }}
                          className="inline-flex items-center justify-center rounded border border-line-strong bg-panel-elevated p-1.5 text-ink-muted hover:text-ink cursor-pointer"
                          title="Copy download URL"
                        >
                          <Copy size={13} />
                        </button>
                        <a
                          href={`/downloads/${encodeURIComponent(projectId)}/${encodeURIComponent(b.filename)}`}
                          download={b.filename}
                          className="inline-flex items-center gap-1.5 rounded bg-accent px-2.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                        >
                          <Download size={13} />
                          Download
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Asset Registry Section */}
      <section>
        <h2 className="text-lg font-semibold text-ink">Asset References</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Track Roblox meshes, audio, images, decals, and animations used across this project.
        </p>

        <form
          onSubmit={handleAddAsset}
          className="mt-4 grid grid-cols-1 gap-3 rounded-lg border border-line bg-panel p-4 sm:grid-cols-12"
        >
          <input
            type="text"
            required
            value={assetName}
            onChange={(e) => setAssetName(e.target.value)}
            placeholder="Asset name (e.g. Sword Slash SFX)"
            className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-subtle sm:col-span-3"
          />
          <select
            value={assetType}
            onChange={(e) => setAssetType(e.target.value)}
            className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink sm:col-span-2"
          >
            {assetTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={assetId}
            onChange={(e) => setAssetId(e.target.value)}
            placeholder="Asset ID or rbxassetid://..."
            className="rounded-md border border-line-strong bg-canvas px-3 py-2 font-mono text-xs text-ink placeholder:text-ink-subtle sm:col-span-3"
          />
          <input
            type="text"
            value={assetDesc}
            onChange={(e) => setAssetDesc(e.target.value)}
            placeholder="Notes (optional)"
            className="rounded-md border border-line-strong bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-subtle sm:col-span-2"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-panel-elevated border border-line-strong px-3 py-2 text-xs font-medium text-ink hover:bg-panel-hover sm:col-span-2 cursor-pointer whitespace-nowrap"
          >
            <Plus size={14} />
            Add Asset
          </button>
        </form>

        <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-panel">
          {assets.length === 0 ? (
            <div className="px-6 py-8 text-center text-sm text-ink-muted">
              No asset references registered yet.
            </div>
          ) : (
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-panel-elevated text-xs font-medium text-ink-muted">
                  <th className="px-5 py-3">Name</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">URI</th>
                  <th className="px-4 py-3">Notes</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {assets.map((a) => (
                  <tr key={a.id} className="hover:bg-panel-hover/50">
                    <td className="px-5 py-3 text-xs font-medium text-ink">{a.name}</td>
                    <td className="px-4 py-3 text-xs text-ink-muted capitalize">{a.asset_type}</td>
                    <td className="px-4 py-3 font-mono text-xs text-sky-300">{a.url || '—'}</td>
                    <td className="px-4 py-3 text-xs text-ink-muted">{a.description || '—'}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        onClick={() => onDeleteAsset(a.id)}
                        className="rounded p-1 text-ink-subtle hover:text-rose-400 cursor-pointer"
                        title="Remove asset"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* XML Preview Modal */}
      {previewXml && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-lg border border-line-strong bg-panel">
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <div>
                <h3 className="font-mono text-sm font-semibold text-ink">{previewXml.filename}</h3>
                {previewXml.truncated && (
                  <p className="text-[11px] text-amber-400">Preview truncated to first 250 KB.</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(previewXml.xml);
                    onNotify('Compiled XML copied.', 'info');
                  }}
                  className="inline-flex items-center gap-1.5 rounded border border-line-strong px-2.5 py-1.5 text-xs text-ink-muted hover:text-ink cursor-pointer"
                >
                  <Copy size={13} />
                  Copy
                </button>
                <button
                  onClick={() => setPreviewXml(null)}
                  className="rounded p-1 text-ink-subtle hover:bg-panel-hover hover:text-ink cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto bg-canvas p-5 font-mono text-xs leading-relaxed text-sky-200">
              {previewXml.xml}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

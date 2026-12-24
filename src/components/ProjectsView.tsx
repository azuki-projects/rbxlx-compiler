import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderOpen,
  Plus,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { ProjectSummary } from '../types';
import { formatBytes, formatRelativeTime } from '../api';

interface ProjectsViewProps {
  projects: ProjectSummary[];
  activeProjectId: string | null;
  loading: boolean;
  onSelectProject: (projectId: string) => void;
  onOpenExplorer: (projectId: string) => void;
  onCreateProject: (payload: {
    project_name: string;
    project_id?: string;
    description?: string;
  }) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onCompileProject: (projectId: string) => Promise<void>;
}

export function ProjectsView({
  projects,
  activeProjectId,
  loading,
  onSelectProject,
  onOpenExplorer,
  onCreateProject,
  onDeleteProject,
  onCompileProject,
}: ProjectsViewProps) {
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [customId, setCustomId] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
    );
  }, [projects, search]);

  const stats = useMemo(() => {
    const totalObjects = projects.reduce((sum, p) => sum + (p.objectCount || 0), 0);
    const totalScripts = projects.reduce((sum, p) => sum + (p.scriptCount || 0), 0);
    const compiledCount = projects.filter((p) => Boolean(p.latestBuild)).length;
    return { totalObjects, totalScripts, compiledCount };
  }, [projects]);

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Project name is required.');
      return;
    }
    setSubmitting(true);
    setFormError('');
    try {
      await onCreateProject({
        project_name: name.trim(),
        project_id: customId.trim() || undefined,
        description: description.trim() || undefined,
      });
      setName('');
      setCustomId('');
      setDescription('');
      setCreateOpen(false);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Projects</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Isolated Roblox Studio workspaces compiled to genuine .rbxlx XML v4 place files.
          </p>
        </div>
        <button
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus size={16} />
          New Project
        </button>
      </div>

      {/* Compact single-row KPI summary */}
      <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
        <div className="bg-panel px-5 py-4">
          <div className="text-xs font-medium text-ink-muted">Total Projects</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
            {projects.length}
          </div>
        </div>
        <div className="bg-panel px-5 py-4">
          <div className="text-xs font-medium text-ink-muted">Total Objects</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
            {stats.totalObjects}
          </div>
        </div>
        <div className="bg-panel px-5 py-4">
          <div className="text-xs font-medium text-ink-muted">Luau Scripts</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
            {stats.totalScripts}
          </div>
        </div>
        <div className="bg-panel px-5 py-4">
          <div className="text-xs font-medium text-ink-muted">Compiled Places</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
            {stats.compiledCount}
          </div>
        </div>
      </div>

      {/* Search bar */}
      <div className="mt-6 flex items-center justify-between gap-4">
        <div className="relative w-full max-w-sm">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter projects by name or ID..."
            className="w-full rounded-md border border-line bg-panel py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink-subtle focus:border-accent"
          />
        </div>
        <div className="text-xs text-ink-subtle tabular-nums whitespace-nowrap shrink-0">
          {filtered.length} {filtered.length === 1 ? 'project' : 'projects'}
        </div>
      </div>

      {/* Project table */}
      <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-panel">
        {loading ? (
          <div className="divide-y divide-line">
            {[1, 2, 3].map((row) => (
              <div key={row} className="flex h-16 items-center justify-between px-5">
                <div className="h-4 w-48 rounded bg-panel-elevated" />
                <div className="h-4 w-24 rounded bg-panel-elevated" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-ink">
              {projects.length === 0 ? 'No projects yet' : 'No projects match your search'}
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              {projects.length === 0
                ? 'Create a new project here or send project_create via the MCP endpoint.'
                : 'Try clearing the filter or searching with another term.'}
            </p>
            {projects.length === 0 && (
              <button
                onClick={() => setCreateOpen(true)}
                className="mt-4 inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover cursor-pointer"
              >
                <Plus size={15} />
                Create First Project
              </button>
            )}
          </div>
        ) : (
          <table className="w-full min-w-[780px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-line bg-panel-elevated text-xs font-medium text-ink-muted">
                <th className="px-5 py-3">Project</th>
                <th className="px-4 py-3 text-right">Objects</th>
                <th className="px-4 py-3 text-right">Scripts</th>
                <th className="px-4 py-3">Validation</th>
                <th className="px-4 py-3">Latest Build</th>
                <th className="px-4 py-3">Updated</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.map((project) => {
                const isActive = project.id === activeProjectId;
                const val = project.lastValidation;
                return (
                  <tr
                    key={project.id}
                    onClick={() => onSelectProject(project.id)}
                    className={`transition-colors cursor-pointer ${
                      isActive ? 'bg-panel-elevated/80' : 'hover:bg-panel-hover/60'
                    }`}
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-ink">{project.name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-subtle font-mono">
                        <span>{project.id}</span>
                        {project.description ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans truncate max-w-[260px] text-ink-muted">
                              {project.description}
                            </span>
                          </>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-ink tabular-nums">
                      {project.objectCount}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-ink-muted tabular-nums">
                      {project.scriptCount}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      {!val ? (
                        <span className="text-xs text-ink-subtle">Not validated</span>
                      ) : val.errorCount > 0 ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-rose-400">
                          <AlertTriangle size={13} />
                          <span className="tabular-nums">{val.errorCount} errors</span>
                        </span>
                      ) : val.warningCount > 0 ? (
                        <span className="inline-flex items-center gap-1.5 text-xs text-amber-400">
                          <AlertTriangle size={13} />
                          <span className="tabular-nums">{val.warningCount} warnings</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
                          <CheckCircle2 size={13} />
                          <span>Valid</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      {project.latestBuild ? (
                        <div className="text-xs">
                          <div className="font-mono text-ink">{project.latestBuild.filename}</div>
                          <div className="text-ink-subtle tabular-nums">
                            {formatBytes(project.latestBuild.sizeBytes)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-ink-subtle">Not compiled</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-ink-muted whitespace-nowrap tabular-nums">
                      {formatRelativeTime(project.updatedAt)}
                    </td>
                    <td
                      className="px-5 py-3.5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => onOpenExplorer(project.id)}
                          className="inline-flex items-center gap-1.5 rounded border border-line-strong bg-panel-elevated px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-panel-hover cursor-pointer whitespace-nowrap shrink-0"
                          title="Open in Explorer"
                        >
                          <FolderOpen size={13} />
                          Open
                        </button>
                        <button
                          onClick={() => onCompileProject(project.id)}
                          className="inline-flex items-center gap-1.5 rounded border border-line-strong bg-panel-elevated px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-panel-hover cursor-pointer whitespace-nowrap shrink-0"
                          title="Compile .rbxlx"
                        >
                          <Wrench size={13} />
                          Compile
                        </button>
                        {project.latestBuild && (
                          <a
                            href={`/downloads/${encodeURIComponent(project.id)}/${encodeURIComponent(
                              project.latestBuild.filename
                            )}`}
                            download={project.latestBuild.filename}
                            className="inline-flex items-center justify-center rounded border border-line-strong bg-panel-elevated p-1.5 text-sky-400 hover:bg-panel-hover"
                            title="Download .rbxlx"
                          >
                            <Download size={13} />
                          </a>
                        )}
                        {confirmDeleteId === project.id ? (
                          <button
                            onClick={async () => {
                              await onDeleteProject(project.id);
                              setConfirmDeleteId(null);
                            }}
                            className="inline-flex items-center rounded bg-rose-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-rose-500 cursor-pointer whitespace-nowrap"
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            onClick={() => setConfirmDeleteId(project.id)}
                            className="inline-flex items-center justify-center rounded border border-line p-1.5 text-ink-subtle hover:border-rose-500/50 hover:text-rose-400 cursor-pointer"
                            title="Delete project"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Create Project Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-lg border border-line-strong bg-panel p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-ink">Create Roblox Project</h2>
              <button
                onClick={() => setCreateOpen(false)}
                className="rounded p-1 text-ink-subtle hover:bg-panel-hover hover:text-ink cursor-pointer"
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateSubmit} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-ink-muted">Project Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Sword Fighting Arena"
                  className="mt-1.5 w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-subtle"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-muted">
                  Project ID (optional)
                </label>
                <input
                  type="text"
                  value={customId}
                  onChange={(e) => setCustomId(e.target.value)}
                  placeholder="sword-fighting-arena"
                  className="mt-1.5 w-full rounded-md border border-line-strong bg-canvas px-3 py-2 font-mono text-sm text-ink placeholder:text-ink-subtle"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-muted">
                  Description (optional)
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Arena map with spawn locations, leaderstats, and melee tool."
                  className="mt-1.5 w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-sm text-ink placeholder:text-ink-subtle"
                />
              </div>
              {formError && <p className="text-xs text-rose-400">{formError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-md border border-line-strong px-4 py-2 text-sm font-medium text-ink-muted hover:bg-panel-hover hover:text-ink cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Creating...' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

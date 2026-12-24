import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Wrench, XCircle } from 'lucide-react';
import type {
  BuildRecord,
  ProjectAsset,
  ProjectDetail,
  ProjectSummary,
  RobloxObject,
  TreeNode,
  ValidationReport,
} from './types';
import { api } from './api';
import { ProjectsView } from './components/ProjectsView';
import { ExplorerView } from './components/ExplorerView';
import { ValidationView } from './components/ValidationView';
import { AssetsBuildsView } from './components/AssetsBuildsView';
import { McpDocsView } from './components/McpDocsView';

type ActiveTab = 'projects' | 'explorer' | 'validation' | 'builds' | 'docs';

export default function App() {
  const [tab, setTab] = useState<ActiveTab>('projects');
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  const [projectDetail, setProjectDetail] = useState<ProjectDetail | null>(null);
  const [objects, setObjects] = useState<RobloxObject[]>([]);
  const [tree, setTree] = useState<TreeNode | null>(null);
  const [assets, setAssets] = useState<ProjectAsset[]>([]);
  const [assetTypes, setAssetTypes] = useState<string[]>([
    'image',
    'decal',
    'mesh',
    'audio',
    'animation',
    'model',
    'texture',
    'video',
    'other',
  ]);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [selectedObjectXml, setSelectedObjectXml] = useState('');
  const [validationReport, setValidationReport] = useState<ValidationReport | null>(null);
  const [validating, setValidating] = useState(false);
  const [compiling, setCompiling] = useState(false);

  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const notify = useCallback((msg: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ msg, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadProjects = useCallback(async () => {
    try {
      const res = await api.listProjects();
      setProjects(res.projects);
      setActiveProjectId((prev) => {
        if (prev && res.projects.some((p) => p.id === prev)) return prev;
        return res.projects[0]?.id || null;
      });
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setLoadingProjects(false);
    }
  }, [notify]);

  const loadActiveProjectData = useCallback(
    async (projectId: string | null) => {
      if (!projectId) {
        setProjectDetail(null);
        setObjects([]);
        setTree(null);
        setAssets([]);
        setValidationReport(null);
        setSelectedObjectId(null);
        setSelectedObjectXml('');
        return;
      }
      try {
        const [detail, objRes, treeRes, assetRes] = await Promise.all([
          api.getProjectDetail(projectId),
          api.listObjects(projectId),
          api.getTree(projectId),
          api.listAssets(projectId),
        ]);
        setProjectDetail(detail);
        setObjects(objRes.objects);
        setTree(treeRes.tree);
        setAssets(assetRes.assets);
        setSelectedObjectId((prev) => {
          if (prev && objRes.objects.some((o) => o.id === prev)) return prev;
          return objRes.objects[0]?.id || null;
        });
      } catch (err) {
        notify((err as Error).message, 'error');
      }
    },
    [notify]
  );

  useEffect(() => {
    api
      .getMeta()
      .then((m) => {
        if (m.assetTypes?.length) setAssetTypes(m.assetTypes);
      })
      .catch(() => undefined);
    loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    setValidationReport(null);
    loadActiveProjectData(activeProjectId);
  }, [activeProjectId, loadActiveProjectData]);

  useEffect(() => {
    if (!activeProjectId || !selectedObjectId) {
      setSelectedObjectXml('');
      return;
    }
    let alive = true;
    api
      .getObject(activeProjectId, selectedObjectId)
      .then((res) => {
        if (alive) setSelectedObjectXml(res.xmlPreview || '');
      })
      .catch(() => {
        if (alive) setSelectedObjectXml('');
      });
    return () => {
      alive = false;
    };
  }, [activeProjectId, selectedObjectId, objects]);

  async function handleCreateProject(payload: {
    project_name: string;
    project_id?: string;
    description?: string;
  }) {
    const res = await api.createProject(payload);
    await loadProjects();
    setActiveProjectId(res.project.id);
    notify(`Created project "${res.project.name}".`, 'success');
  }

  async function handleDeleteProject(projectId: string) {
    await api.deleteProject(projectId);
    await loadProjects();
    notify(`Deleted project "${projectId}".`, 'info');
  }

  async function handleCreateObject(filename: string, objectData: Record<string, unknown>) {
    if (!activeProjectId) return;
    const res = await api.createObject(activeProjectId, {
      filename,
      object_data: objectData,
    });
    await Promise.all([loadProjects(), loadActiveProjectData(activeProjectId)]);
    setSelectedObjectId(res.object.id);
    notify(`Created ${res.object.Name} (${res.object.ClassName}).`, 'success');
  }

  async function handleUpdateObject(objectId: string, updates: Record<string, unknown>) {
    if (!activeProjectId) return;
    await api.updateObject(activeProjectId, objectId, updates);
    await Promise.all([loadProjects(), loadActiveProjectData(activeProjectId)]);
  }

  async function handleDeleteObject(objectId: string, cascade: boolean) {
    if (!activeProjectId) return;
    await api.deleteObject(activeProjectId, objectId, cascade);
    setSelectedObjectId(null);
    await Promise.all([loadProjects(), loadActiveProjectData(activeProjectId)]);
    notify('Object removed from project.', 'info');
  }

  async function handleValidate() {
    if (!activeProjectId) return;
    setValidating(true);
    try {
      const report = await api.validateProject(activeProjectId);
      setValidationReport(report);
      await loadProjects();
      notify(report.summary, report.valid ? 'success' : 'error');
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setValidating(false);
    }
  }

  async function handleCompile(projectId?: string, outputFilename?: string) {
    const targetId = projectId || activeProjectId;
    if (!targetId) return;
    setCompiling(true);
    try {
      const res = await api.compileProject(targetId, outputFilename);
      if (targetId === activeProjectId) {
        setValidationReport(res.validation);
      }
      await Promise.all([loadProjects(), loadActiveProjectData(activeProjectId)]);
      notify(`Compiled ${res.filename} successfully.`, 'success');
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setCompiling(false);
    }
  }

  async function handleAddAsset(payload: {
    name: string;
    asset_type: string;
    asset_id?: string;
    url?: string;
    description?: string;
  }) {
    if (!activeProjectId) return;
    try {
      await api.addAsset(activeProjectId, payload);
      await Promise.all([loadProjects(), loadActiveProjectData(activeProjectId)]);
      notify(`Added asset "${payload.name}".`, 'success');
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  async function handleDeleteAsset(assetId: string) {
    if (!activeProjectId) return;
    try {
      await api.deleteAsset(activeProjectId, assetId);
      await Promise.all([loadProjects(), loadActiveProjectData(activeProjectId)]);
      notify('Asset reference deleted.', 'info');
    } catch (err) {
      notify((err as Error).message, 'error');
    }
  }

  const activeProject = projects.find((p) => p.id === activeProjectId) || null;
  const builds: BuildRecord[] = projectDetail?.builds || [];

  const navTabs: Array<{ id: ActiveTab; label: string }> = [
    { id: 'projects', label: 'Projects' },
    { id: 'explorer', label: 'Explorer' },
    { id: 'validation', label: 'Validation' },
    { id: 'builds', label: 'Builds' },
    { id: 'docs', label: 'MCP Docs' },
  ];

  return (
    <div className="flex h-full flex-col bg-canvas text-ink">
      {/* Strict 3-zone Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-line bg-panel px-6">
        <button
          onClick={() => setTab('projects')}
          className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          RBXLX Maker
        </button>

        <nav className="flex items-center gap-6 overflow-x-auto text-sm font-medium">
          {navTabs.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`relative py-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id
                  ? 'text-white after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-accent'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <button
          onClick={() => handleCompile()}
          disabled={!activeProjectId || compiling}
          className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Wrench size={14} />
          {compiling ? 'Compiling...' : 'Compile .rbxlx'}
        </button>
      </header>

      {/* Secondary Contextual Toolbar (active project selector + quick download) */}
      {tab !== 'projects' && tab !== 'docs' && (
        <div className="flex h-10 shrink-0 items-center justify-between gap-4 border-b border-line bg-canvas px-6 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-ink-subtle shrink-0">Active Project</span>
            <span aria-hidden="true" className="text-ink-subtle">/</span>
            <select
              value={activeProjectId || ''}
              onChange={(e) => setActiveProjectId(e.target.value || null)}
              className="max-w-[260px] rounded border border-line bg-panel px-2 py-1 text-xs font-medium text-ink"
            >
              {projects.length === 0 && <option value="">No projects</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.objectCount})
                </option>
              ))}
            </select>
            {activeProject && (
              <span className="hidden font-mono text-[11px] text-ink-subtle sm:inline truncate">
                {activeProject.id}
              </span>
            )}
          </div>

          {activeProject?.latestBuild && (
            <a
              href={`/downloads/${encodeURIComponent(activeProject.id)}/${encodeURIComponent(
                activeProject.latestBuild.filename
              )}`}
              download={activeProject.latestBuild.filename}
              className="inline-flex items-center gap-1.5 font-medium text-sky-400 hover:underline whitespace-nowrap shrink-0"
            >
              <Download size={13} />
              {activeProject.latestBuild.filename}
            </a>
          )}
        </div>
      )}

      {/* Main Viewport */}
      <main className={`min-h-0 flex-1 ${tab === 'explorer' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
        {tab === 'projects' && (
          <ProjectsView
            projects={projects}
            activeProjectId={activeProjectId}
            loading={loadingProjects}
            onSelectProject={setActiveProjectId}
            onOpenExplorer={(pid) => {
              setActiveProjectId(pid);
              setTab('explorer');
            }}
            onCreateProject={handleCreateProject}
            onDeleteProject={handleDeleteProject}
            onCompileProject={(pid) => handleCompile(pid)}
          />
        )}

        {tab === 'explorer' && (
          <ExplorerView
            projectId={activeProjectId}
            tree={tree}
            objects={objects}
            selectedObjectId={selectedObjectId}
            selectedObjectXml={selectedObjectXml}
            onSelectObject={setSelectedObjectId}
            onCreateObject={handleCreateObject}
            onUpdateObject={handleUpdateObject}
            onDeleteObject={handleDeleteObject}
            onNotify={notify}
          />
        )}

        {tab === 'validation' && (
          <ValidationView
            projectId={activeProjectId}
            report={validationReport}
            validating={validating}
            onRunValidation={handleValidate}
            onJumpToObject={(objId) => {
              setSelectedObjectId(objId);
              setTab('explorer');
            }}
          />
        )}

        {tab === 'builds' && (
          <AssetsBuildsView
            projectId={activeProjectId}
            builds={builds}
            assets={assets}
            assetTypes={assetTypes}
            onCompile={(filename) => handleCompile(activeProjectId || undefined, filename)}
            onAddAsset={handleAddAsset}
            onDeleteAsset={handleDeleteAsset}
            onNotify={notify}
          />
        )}

        {tab === 'docs' && (
          <McpDocsView
            activeProjectId={activeProjectId}
            onNotify={notify}
            onAfterRpcMutation={async () => {
              await Promise.all([loadProjects(), loadActiveProjectData(activeProjectId)]);
            }}
          />
        )}
      </main>

      {/* Lightweight Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-2 rounded-md border px-4 py-2.5 text-xs font-medium shadow-lg ${
            toast.tone === 'success'
              ? 'border-emerald-500/40 bg-panel-elevated text-emerald-300'
              : toast.tone === 'error'
                ? 'border-rose-500/40 bg-panel-elevated text-rose-300'
                : 'border-line-strong bg-panel-elevated text-ink'
          }`}
        >
          {toast.tone === 'success' && <CheckCircle2 size={14} className="shrink-0" />}
          {toast.tone === 'error' && <XCircle size={14} className="shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}

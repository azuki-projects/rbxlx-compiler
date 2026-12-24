import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FilePlus2,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { RobloxObject, TreeNode } from '../types';
import { ClassIcon } from './ClassIcon';

interface ExplorerViewProps {
  projectId: string | null;
  tree: TreeNode | null;
  objects: RobloxObject[];
  selectedObjectId: string | null;
  selectedObjectXml: string;
  onSelectObject: (objectId: string | null) => void;
  onCreateObject: (filename: string, objectData: Record<string, unknown>) => Promise<void>;
  onUpdateObject: (objectId: string, updates: Record<string, unknown>) => Promise<void>;
  onDeleteObject: (objectId: string, cascade: boolean) => Promise<void>;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const SCRIPT_CLASSES = new Set(['Script', 'LocalScript', 'ModuleScript']);

const QUICK_TEMPLATES: Array<{
  label: string;
  filename: string;
  data: Record<string, unknown>;
}> = [
  {
    label: 'Part',
    filename: 'NewPart.part',
    data: {
      Name: 'NewPart',
      ClassName: 'Part',
      Parent: 'Workspace',
      Properties: {
        Anchored: true,
        Size: [6, 1, 6],
        Position: [0, 4, 0],
        Color: '#3B82F6',
        Material: 'SmoothPlastic',
      },
    },
  },
  {
    label: 'Model',
    filename: 'NewModel.model',
    data: { Name: 'NewModel', ClassName: 'Model', Parent: 'Workspace' },
  },
  {
    label: 'Folder',
    filename: 'NewFolder.folder',
    data: { Name: 'NewFolder', ClassName: 'Folder', Parent: 'Workspace' },
  },
  {
    label: 'Tool',
    filename: 'NewTool.tool',
    data: {
      Name: 'NewTool',
      ClassName: 'Tool',
      Parent: 'StarterPack',
      Properties: { RequiresHandle: true, ToolTip: 'Custom tool' },
      Children: [
        {
          Name: 'Handle',
          ClassName: 'Part',
          Properties: { Anchored: false, CanCollide: false, Size: [1, 1, 3], Color: '#94A3B8', Material: 'Metal' },
        },
      ],
    },
  },
  {
    label: 'Script',
    filename: 'NewScript.script',
    data: {
      Name: 'NewScript',
      ClassName: 'Script',
      Parent: 'ServerScriptService',
      Source: '-- Server Script\nprint("Hello from server!")\n',
    },
  },
  {
    label: 'LocalScript',
    filename: 'NewLocalScript.localscript',
    data: {
      Name: 'NewLocalScript',
      ClassName: 'LocalScript',
      Parent: 'StarterPlayerScripts',
      Source: '-- Client LocalScript\nprint("Hello from client!")\n',
    },
  },
  {
    label: 'ModuleScript',
    filename: 'NewModule.modulescript',
    data: {
      Name: 'NewModule',
      ClassName: 'ModuleScript',
      Parent: 'ReplicatedStorage',
      Source: 'local Module = {}\n\nreturn Module\n',
    },
  },
  {
    label: 'ScreenGui',
    filename: 'NewGui.screengui',
    data: {
      Name: 'NewGui',
      ClassName: 'ScreenGui',
      Parent: 'StarterGui',
      Properties: { ResetOnSpawn: false, ZIndexBehavior: 'Sibling' },
    },
  },
];

type InspectorTab = 'properties' | 'source' | 'json' | 'xml';

export function ExplorerView({
  projectId,
  tree,
  objects,
  selectedObjectId,
  selectedObjectXml,
  onSelectObject,
  onCreateObject,
  onUpdateObject,
  onDeleteObject,
  onNotify,
}: ExplorerViewProps) {
  const [treeSearch, setTreeSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(
    () =>
      new Set([
        'service_Workspace',
        'service_Lighting',
        'service_ReplicatedStorage',
        'service_ServerScriptService',
        'service_StarterGui',
        'service_StarterPack',
        'service_StarterPlayer',
      ])
  );
  const [tab, setTab] = useState<InspectorTab>('properties');
  const [addOpen, setAddOpen] = useState(false);
  const [newFilename, setNewFilename] = useState('NewPart.part');
  const [newJson, setNewJson] = useState(JSON.stringify(QUICK_TEMPLATES[0].data, null, 2));
  const [addError, setAddError] = useState('');

  // Editable inspector buffers
  const selectedObject = useMemo(
    () => objects.find((o) => o.id === selectedObjectId) || null,
    [objects, selectedObjectId]
  );

  const [editName, setEditName] = useState('');
  const [editParent, setEditParent] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editPropsText, setEditPropsText] = useState('{}');
  const [editAttrsText, setEditAttrsText] = useState('{}');
  const [editRefsText, setEditRefsText] = useState('{}');
  const [editSource, setEditSource] = useState('');
  const [editRawJson, setEditRawJson] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setConfirmDelete(false);
    if (!selectedObject) return;
    setEditName(selectedObject.Name);
    setEditParent(selectedObject.Parent || '');
    setEditTags((selectedObject.Tags || []).join(', '));
    setEditPropsText(JSON.stringify(selectedObject.Properties || {}, null, 2));
    setEditAttrsText(JSON.stringify(selectedObject.Attributes || {}, null, 2));
    setEditRefsText(JSON.stringify(selectedObject.ObjectReferences || {}, null, 2));
    setEditSource(selectedObject.Source || '');
    setEditRawJson(JSON.stringify(selectedObject, null, 2));

    if (SCRIPT_CLASSES.has(selectedObject.ClassName) && tab === 'properties') {
      // Keep user's preferred tab unless switching away from source on a non-script
    } else if (!SCRIPT_CLASSES.has(selectedObject.ClassName) && tab === 'source') {
      setTab('properties');
    }
  }, [selectedObject?.id, selectedObject?.updatedAt]);

  function toggleNode(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function expandAll() {
    if (!tree) return;
    const all = new Set<string>();
    const walk = (n: TreeNode) => {
      if (n.children && n.children.length > 0) {
        all.add(n.id);
        n.children.forEach(walk);
      }
    };
    tree.children.forEach(walk);
    setExpanded(all);
  }

  function collapseAll() {
    setExpanded(new Set(['service_Workspace']));
  }

  function filterMatches(node: TreeNode, query: string): boolean {
    if (!query) return true;
    if (
      node.Name.toLowerCase().includes(query) ||
      node.ClassName.toLowerCase().includes(query) ||
      (node.filename || '').toLowerCase().includes(query)
    ) {
      return true;
    }
    return (node.children || []).some((child) => filterMatches(child, query));
  }

  function renderNode(node: TreeNode, depth: number) {
    const query = treeSearch.trim().toLowerCase();
    if (!filterMatches(node, query)) return null;

    const hasChildren = node.children && node.children.length > 0;
    const isExpanded = query ? true : expanded.has(node.id);
    const selectableId = node.isService ? node.sourceObjectId || null : node.id;
    const isSelected = Boolean(selectableId && selectableId === selectedObjectId);

    return (
      <div key={node.id}>
        <div
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          className={`flex h-7 items-center gap-1.5 pr-2 text-xs select-none transition-colors cursor-pointer ${
            isSelected
              ? 'bg-accent/20 text-white'
              : selectableId
                ? 'text-ink hover:bg-panel-hover'
                : 'text-ink-muted hover:bg-panel-hover/50'
          }`}
          onClick={() => {
            if (selectableId) onSelectObject(selectableId);
            else if (hasChildren) toggleNode(node.id);
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (hasChildren) toggleNode(node.id);
            }}
            className="flex h-4 w-4 items-center justify-center text-ink-subtle hover:text-ink shrink-0 cursor-pointer"
            aria-label={isExpanded ? 'Collapse' : 'Expand'}
          >
            {hasChildren ? (
              isExpanded ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )
            ) : null}
          </button>
          <ClassIcon className={node.ClassName} size={14} />
          <span className="truncate font-medium">{node.Name}</span>
          {!node.isService && (
            <span className="ml-auto truncate pl-2 font-mono text-[10px] text-ink-subtle">
              {node.ClassName}
            </span>
          )}
          {node.isService && hasChildren && (
            <span className="ml-auto font-mono text-[10px] text-ink-subtle tabular-nums">
              {node.children.length}
            </span>
          )}
        </div>
        {hasChildren && isExpanded && (
          <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  }

  async function handleSaveProperties() {
    if (!selectedObject) return;
    setSaving(true);
    try {
      const parsedProps = JSON.parse(editPropsText || '{}');
      const parsedAttrs = JSON.parse(editAttrsText || '{}');
      const parsedRefs = JSON.parse(editRefsText || '{}');
      const tags = editTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      await onUpdateObject(selectedObject.id, {
        Name: editName.trim() || selectedObject.Name,
        Parent: editParent.trim() || null,
        Properties: parsedProps,
        Attributes: parsedAttrs,
        ObjectReferences: parsedRefs,
        Tags: tags,
      });
      onNotify(`Saved changes to ${editName || selectedObject.Name}.`, 'success');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSource() {
    if (!selectedObject) return;
    setSaving(true);
    try {
      await onUpdateObject(selectedObject.id, { Source: editSource });
      onNotify(`Saved Luau source for ${selectedObject.Name}.`, 'success');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveRawJson() {
    if (!selectedObject) return;
    setSaving(true);
    try {
      const parsed = JSON.parse(editRawJson);
      await onUpdateObject(selectedObject.id, parsed);
      onNotify(`Updated ${selectedObject.Name} from JSON.`, 'success');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAddError('');
    try {
      const parsed = JSON.parse(newJson);
      await onCreateObject(newFilename.trim(), parsed);
      setAddOpen(false);
    } catch (err) {
      setAddError((err as Error).message);
    }
  }

  function copyText(text: string, label: string) {
    navigator.clipboard.writeText(text);
    onNotify(`${label} copied.`, 'info');
  }

  if (!projectId) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-ink-muted">
        Select or create a project in Projects to inspect its Roblox hierarchy.
      </div>
    );
  }

  const isScript = selectedObject ? SCRIPT_CLASSES.has(selectedObject.ClassName) : false;

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      {/* Left Hierarchy Tree Pane */}
      <aside className="flex w-full flex-col border-b border-line bg-panel md:w-[300px] md:border-b-0 md:border-r lg:w-[320px] shrink-0 max-h-[45vh] md:max-h-none">
        <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-ink">Explorer</span>
            <span className="font-mono text-[11px] text-ink-subtle tabular-nums">
              {objects.length}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={expandAll}
              className="rounded px-1.5 py-1 text-[11px] text-ink-muted hover:bg-panel-hover hover:text-ink cursor-pointer whitespace-nowrap"
              title="Expand all"
            >
              Expand
            </button>
            <button
              onClick={collapseAll}
              className="rounded px-1.5 py-1 text-[11px] text-ink-muted hover:bg-panel-hover hover:text-ink cursor-pointer whitespace-nowrap"
              title="Collapse all"
            >
              Collapse
            </button>
            <button
              onClick={() => {
                setAddError('');
                if (selectedObject) {
                  setNewFilename('ChildPart.part');
                  setNewJson(
                    JSON.stringify(
                      {
                        Name: 'ChildPart',
                        ClassName: 'Part',
                        Parent: selectedObject.Name,
                        Properties: { Anchored: true, Size: [4, 1, 4], Position: [0, 2, 0], Color: '#38BDF8', Material: 'SmoothPlastic' },
                      },
                      null,
                      2
                    )
                  );
                }
                setAddOpen(true);
              }}
              className="ml-1 inline-flex items-center justify-center rounded bg-accent p-1 text-white hover:bg-accent-hover cursor-pointer"
              title="Add object"
            >
              <FilePlus2 size={14} />
            </button>
          </div>
        </div>

        <div className="border-b border-line px-2.5 py-2">
          <div className="relative">
            <Search
              size={13}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-subtle"
            />
            <input
              type="text"
              value={treeSearch}
              onChange={(e) => setTreeSearch(e.target.value)}
              placeholder="Filter hierarchy..."
              className="w-full rounded border border-line bg-canvas py-1.5 pl-8 pr-2.5 text-xs text-ink placeholder:text-ink-subtle focus:border-accent"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-1.5">
          {tree?.children.map((svc) => renderNode(svc, 0))}
        </div>
      </aside>

      {/* Center Inspector Pane */}
      <section className="flex min-w-0 flex-1 flex-col bg-canvas">
        {!selectedObject ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <p className="text-sm font-medium text-ink">Select an object in the Explorer</p>
            <p className="mt-1 max-w-md text-xs text-ink-muted">
              Inspect and edit Properties, Attributes, Tags, Object References, Luau Source code, and live generated .rbxlx XML.
            </p>
            <button
              onClick={() => setAddOpen(true)}
              className="mt-4 inline-flex items-center gap-2 rounded-md border border-line-strong bg-panel px-3.5 py-2 text-xs font-medium text-ink hover:bg-panel-hover cursor-pointer"
            >
              <FilePlus2 size={14} />
              Add Object
            </button>
          </div>
        ) : (
          <>
            {/* Selected Object Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-panel px-5 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <ClassIcon className={selectedObject.ClassName} size={18} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-sm font-semibold text-ink">
                      {selectedObject.Name}
                    </h2>
                    <span className="font-mono text-xs text-ink-subtle">
                      {selectedObject.ClassName}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-ink-subtle">
                    <span className="truncate">{selectedObject.filename}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">Parent: {selectedObject.Parent || 'DataModel'}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {confirmDelete ? (
                  <>
                    <button
                      onClick={() => onDeleteObject(selectedObject.id, false)}
                      className="rounded bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 cursor-pointer whitespace-nowrap"
                    >
                      Delete Only
                    </button>
                    <button
                      onClick={() => onDeleteObject(selectedObject.id, true)}
                      className="rounded border border-rose-500/50 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/10 cursor-pointer whitespace-nowrap"
                    >
                      Cascade
                    </button>
                    <button
                      onClick={() => setConfirmDelete(false)}
                      className="rounded px-2 py-1.5 text-xs text-ink-muted hover:text-ink cursor-pointer"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded border border-line-strong px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:border-rose-500/50 hover:text-rose-400 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 size={13} />
                    Delete
                  </button>
                )}
              </div>
            </div>

            {/* Inspector Segmented Tabs */}
            <div className="flex items-center justify-between border-b border-line bg-panel px-5">
              <div className="flex items-center gap-1">
                {(['properties', ...(isScript ? ['source'] : []), 'json', 'xml'] as InspectorTab[]).map(
                  (t) => (
                    <button
                      key={t}
                      onClick={() => setTab(t)}
                      className={`relative px-3 py-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap capitalize ${
                        tab === t
                          ? 'text-white after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-accent'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {t === 'source' ? 'Luau Source' : t === 'json' ? 'Raw JSON' : t === 'xml' ? 'XML Preview' : 'Properties'}
                    </button>
                  )
                )}
              </div>
              <div className="font-mono text-[11px] text-ink-subtle truncate max-w-[200px]">
                {selectedObject.id}
              </div>
            </div>

            {/* Tab Content */}
            <div className="flex-1 overflow-y-auto p-5">
              {tab === 'properties' && (
                <div className="mx-auto max-w-3xl space-y-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-ink-muted">Name</label>
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="mt-1.5 w-full rounded-md border border-line-strong bg-panel px-3 py-2 text-sm text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-muted">
                        Parent (Service, ID, Name, or Path)
                      </label>
                      <input
                        type="text"
                        value={editParent}
                        onChange={(e) => setEditParent(e.target.value)}
                        className="mt-1.5 w-full rounded-md border border-line-strong bg-panel px-3 py-2 font-mono text-sm text-ink"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-ink-muted">
                      CollectionService Tags (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={editTags}
                      onChange={(e) => setEditTags(e.target.value)}
                      placeholder="Collectible, Interactive, Checkpoint"
                      className="mt-1.5 w-full rounded-md border border-line-strong bg-panel px-3 py-2 font-mono text-xs text-ink placeholder:text-ink-subtle"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-ink-muted">
                        Properties (JSON)
                      </label>
                      <span className="text-[11px] text-ink-subtle">
                        Supports Vector3, Color3, CFrame, UDim2, Enum, BrickColor, Content
                      </span>
                    </div>
                    <textarea
                      rows={10}
                      value={editPropsText}
                      onChange={(e) => setEditPropsText(e.target.value)}
                      spellCheck={false}
                      className="mt-1.5 w-full rounded-md border border-line-strong bg-panel p-3 font-mono text-xs leading-relaxed text-ink"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-ink-muted">
                        Attributes (JSON)
                      </label>
                      <textarea
                        rows={5}
                        value={editAttrsText}
                        onChange={(e) => setEditAttrsText(e.target.value)}
                        spellCheck={false}
                        className="mt-1.5 w-full rounded-md border border-line-strong bg-panel p-3 font-mono text-xs leading-relaxed text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-ink-muted">
                        Object References (JSON)
                      </label>
                      <textarea
                        rows={5}
                        value={editRefsText}
                        onChange={(e) => setEditRefsText(e.target.value)}
                        spellCheck={false}
                        className="mt-1.5 w-full rounded-md border border-line-strong bg-panel p-3 font-mono text-xs leading-relaxed text-ink"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      onClick={handleSaveProperties}
                      disabled={saving}
                      className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                    >
                      <Save size={15} />
                      {saving ? 'Saving...' : 'Save Properties'}
                    </button>
                  </div>
                </div>
              )}

              {tab === 'source' && (
                <div className="flex h-full min-h-[420px] flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-ink-muted">
                      Stored verbatim inside <code className="font-mono text-sky-300">&lt;ProtectedString name="Source"&gt;</code>. Never executed on the Node.js server.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => copyText(editSource, 'Source')}
                        className="inline-flex items-center gap-1.5 rounded border border-line-strong px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-ink cursor-pointer"
                      >
                        <Copy size={13} />
                        Copy
                      </button>
                      <button
                        onClick={handleSaveSource}
                        disabled={saving}
                        className="inline-flex items-center gap-1.5 rounded bg-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                      >
                        <Save size={13} />
                        {saving ? 'Saving...' : 'Save Source'}
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={editSource}
                    onChange={(e) => setEditSource(e.target.value)}
                    spellCheck={false}
                    className="flex-1 rounded-md border border-line-strong bg-panel p-4 font-mono text-[13px] leading-relaxed text-emerald-100"
                  />
                </div>
              )}

              {tab === 'json' && (
                <div className="flex h-full min-h-[420px] flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-ink-muted">
                      Full persisted object JSON definition stored on disk.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => copyText(editRawJson, 'Object JSON')}
                        className="inline-flex items-center gap-1.5 rounded border border-line-strong px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-ink cursor-pointer"
                      >
                        <Copy size={13} />
                        Copy
                      </button>
                      <button
                        onClick={handleSaveRawJson}
                        disabled={saving}
                        className="inline-flex items-center gap-1.5 rounded bg-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                      >
                        <Save size={13} />
                        Apply JSON
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={editRawJson}
                    onChange={(e) => setEditRawJson(e.target.value)}
                    spellCheck={false}
                    className="flex-1 rounded-md border border-line-strong bg-panel p-4 font-mono text-xs leading-relaxed text-ink"
                  />
                </div>
              )}

              {tab === 'xml' && (
                <div className="flex h-full min-h-[420px] flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-ink-muted">
                      Live Roblox Studio XML v4 snippet produced by the compiler for this instance.
                    </span>
                    <button
                      onClick={() => copyText(selectedObjectXml, 'XML snippet')}
                      className="inline-flex items-center gap-1.5 rounded border border-line-strong px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-ink cursor-pointer"
                    >
                      <Copy size={13} />
                      Copy XML
                    </button>
                  </div>
                  <pre className="flex-1 overflow-auto rounded-md border border-line-strong bg-panel p-4 font-mono text-xs leading-relaxed text-sky-200">
                    {selectedObjectXml || '<!-- Loading XML preview... -->'}
                  </pre>
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* Add Object Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-2xl rounded-lg border border-line-strong bg-panel p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-ink">Create Roblox Object</h2>
              <button
                onClick={() => setAddOpen(false)}
                className="rounded p-1 text-ink-subtle hover:bg-panel-hover hover:text-ink cursor-pointer"
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mt-4 flex flex-wrap gap-1.5">
              {QUICK_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    setNewFilename(tpl.filename);
                    setNewJson(JSON.stringify(tpl.data, null, 2));
                  }}
                  className="rounded border border-line-strong bg-panel-elevated px-2.5 py-1 text-xs font-medium text-ink-muted hover:bg-panel-hover hover:text-ink cursor-pointer"
                >
                  {tpl.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-ink-muted">
                  Object Filename (extension defines Roblox ClassName)
                </label>
                <input
                  type="text"
                  required
                  value={newFilename}
                  onChange={(e) => setNewFilename(e.target.value)}
                  placeholder="Baseplate.part"
                  className="mt-1.5 w-full rounded-md border border-line-strong bg-canvas px-3 py-2 font-mono text-sm text-ink"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-muted">
                  Object Definition (JSON)
                </label>
                <textarea
                  rows={12}
                  required
                  value={newJson}
                  onChange={(e) => setNewJson(e.target.value)}
                  spellCheck={false}
                  className="mt-1.5 w-full rounded-md border border-line-strong bg-canvas p-3 font-mono text-xs leading-relaxed text-ink"
                />
              </div>
              {addError && <p className="text-xs text-rose-400">{addError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="rounded-md border border-line-strong px-4 py-2 text-sm font-medium text-ink-muted hover:bg-panel-hover hover:text-ink cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover cursor-pointer"
                >
                  Create Object
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

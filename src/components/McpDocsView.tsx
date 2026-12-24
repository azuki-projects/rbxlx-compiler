import { useEffect, useState } from 'react';
import { Copy, ExternalLink, Play } from 'lucide-react';
import type { McpDocsJson } from '../types';
import { api } from '../api';

interface McpDocsViewProps {
  activeProjectId: string | null;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onAfterRpcMutation: () => Promise<void>;
}

type DocSection = 'overview' | 'tools' | 'naming' | 'datatypes' | 'recipes' | 'example' | 'console';

export function McpDocsView({ activeProjectId, onNotify, onAfterRpcMutation }: McpDocsViewProps) {
  const [docs, setDocs] = useState<McpDocsJson | null>(null);
  const [section, setSection] = useState<DocSection>('overview');
  const [loading, setLoading] = useState(true);

  // Live MCP Tool Console state
  const [selectedTool, setSelectedTool] = useState('project_status');
  const [argsJson, setArgsJson] = useState(
    JSON.stringify({ project_id: activeProjectId || 'obby-starter-arena' }, null, 2)
  );
  const [rpcOutput, setRpcOutput] = useState('');
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .getDocsJson()
      .then((d) => {
        if (alive) setDocs(d);
      })
      .catch((err) => {
        if (alive) onNotify((err as Error).message, 'error');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  function copy(text: string, label: string) {
    navigator.clipboard.writeText(text);
    onNotify(`${label} copied.`, 'info');
  }

  function loadToolTemplate(toolName: string) {
    setSelectedTool(toolName);
    const pid = activeProjectId || 'obby-starter-arena';
    const defaults: Record<string, Record<string, unknown>> = {
      mcp_docs_get: {},
      project_list: {},
      project_create: { project_name: 'My New Game', project_id: 'my-new-game' },
      project_status: { project_id: pid },
      project_tree: { project_id: pid },
      project_validate: { project_id: pid },
      project_compile: { project_id: pid, output_filename: `${pid}.rbxlx` },
      project_download: { project_id: pid },
      object_list: { project_id: pid },
      object_get: { project_id: pid, filename: 'Baseplate.part' },
      object_create: {
        project_id: pid,
        filename: 'Beacon.part',
        object_data: {
          Name: 'Beacon',
          ClassName: 'Part',
          Parent: 'Workspace',
          Properties: { Anchored: true, Size: [4, 10, 4], Position: [14, 5, 0], Color: '#38BDF8', Material: 'Neon' },
        },
      },
      object_update: {
        project_id: pid,
        filename: 'Baseplate.part',
        updates: { Properties: { Material: 'Slate' } },
      },
      object_delete: { project_id: pid, filename: 'Beacon.part' },
      asset_add: {
        project_id: pid,
        name: 'Victory Chime',
        asset_type: 'audio',
        asset_id: '138081509',
      },
      project_delete: { project_id: 'replace-with-id' },
    };
    setArgsJson(JSON.stringify(defaults[toolName] || { project_id: pid }, null, 2));
  }

  async function runRpcTool() {
    setRunning(true);
    try {
      const parsed = JSON.parse(argsJson || '{}');
      const reply = await api.callMcpRpc('tools/call', {
        name: selectedTool,
        arguments: parsed,
      });
      setRpcOutput(JSON.stringify(reply, null, 2));
      if (
        ['project_create', 'project_delete', 'object_create', 'object_update', 'object_delete', 'asset_add', 'project_compile', 'project_validate'].includes(
          selectedTool
        )
      ) {
        await onAfterRpcMutation();
      }
    } catch (err) {
      setRpcOutput(JSON.stringify({ error: (err as Error).message }, null, 2));
    } finally {
      setRunning(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-6 py-10 text-sm text-ink-muted">
        Loading MCP documentation...
      </div>
    );
  }

  if (!docs) {
    return (
      <div className="mx-auto max-w-6xl px-6 py-10 text-sm text-rose-400">
        Failed to load /mcp-docs.json.
      </div>
    );
  }

  const navItems: Array<{ id: DocSection; label: string }> = [
    { id: 'overview', label: 'Overview & Workflow' },
    { id: 'tools', label: `MCP Tools (${docs.sections.tools.length})` },
    { id: 'naming', label: 'Files & Classes' },
    { id: 'datatypes', label: 'Data Types' },
    { id: 'recipes', label: 'Object Recipes' },
    { id: 'example', label: 'Full Game Example' },
    { id: 'console', label: 'Live Tool Console' },
  ];

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-6 py-8 lg:flex-row">
      {/* Sidebar navigation */}
      <aside className="w-full shrink-0 lg:w-56">
        <div className="space-y-0.5">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setSection(item.id)}
              className={`block w-full rounded-md px-3 py-2 text-left text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                section === item.id
                  ? 'bg-panel-elevated text-white'
                  : 'text-ink-muted hover:bg-panel hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-6 space-y-2 border-t border-line pt-4 text-xs">
          <a
            href="/mcp-docs"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between text-sky-400 hover:underline"
          >
            <span>/mcp-docs (HTML)</span>
            <ExternalLink size={12} />
          </a>
          <a
            href="/mcp-docs.json"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between text-sky-400 hover:underline"
          >
            <span>/mcp-docs.json</span>
            <ExternalLink size={12} />
          </a>
          <a
            href="/mcp-docs.md"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between text-sky-400 hover:underline"
          >
            <span>/mcp-docs.md</span>
            <ExternalLink size={12} />
          </a>
        </div>
      </aside>

      {/* Main Content */}
      <div className="min-w-0 flex-1 space-y-6">
        {section === 'overview' && (
          <>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-ink">{docs.title}</h1>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-muted">
                {docs.important_instruction_for_ai}
              </p>
            </div>

            <div className="overflow-x-auto rounded-lg border border-line bg-panel">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-panel-elevated text-ink-muted">
                    <th className="px-4 py-2.5">Endpoint</th>
                    <th className="px-4 py-2.5">URL / Command</th>
                    <th className="px-4 py-2.5 text-right">Copy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {Object.entries(docs.endpoints).map(([key, value]) => (
                    <tr key={key}>
                      <td className="px-4 py-2.5 font-mono text-ink-muted">{key}</td>
                      <td className="px-4 py-2.5 font-mono text-sky-300">{value}</td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => copy(value, key)}
                          className="rounded p-1 text-ink-subtle hover:text-ink cursor-pointer"
                          title="Copy endpoint"
                        >
                          <Copy size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <h2 className="text-base font-semibold text-ink">Required AI Workflow</h2>
              <ol className="mt-3 divide-y divide-line rounded-lg border border-line bg-panel">
                {docs.workflow.map((s) => (
                  <li key={s.step} className="flex gap-4 px-5 py-3.5 text-sm">
                    <span className="font-mono text-xs text-sky-400 tabular-nums pt-0.5">
                      0{s.step}.
                    </span>
                    <div>
                      <div className="font-medium text-ink">{s.name}</div>
                      <div className="mt-0.5 text-xs leading-relaxed text-ink-muted">{s.action}</div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div>
              <h2 className="text-base font-semibold text-ink">Hierarchy Rules</h2>
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-ink-muted">
                {docs.sections.hierarchy_rules.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>

            <div>
              <h2 className="text-base font-semibold text-ink">Troubleshooting</h2>
              <div className="mt-3 overflow-x-auto rounded-lg border border-line bg-panel">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-line bg-panel-elevated text-ink-muted">
                      <th className="px-4 py-2.5">Code</th>
                      <th className="px-4 py-2.5">Cause</th>
                      <th className="px-4 py-2.5">Fix</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {docs.sections.errors.map((e) => (
                      <tr key={e.code}>
                        <td className="px-4 py-2.5 font-mono text-rose-300">{e.code}</td>
                        <td className="px-4 py-2.5 text-ink-muted">{e.cause}</td>
                        <td className="px-4 py-2.5 text-ink">{e.fix}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {section === 'tools' && (
          <div className="space-y-4">
            <h1 className="text-2xl font-semibold text-ink">MCP Tools Reference</h1>
            {docs.sections.tools.map((tool) => (
              <div key={tool.name} className="rounded-lg border border-line bg-panel p-5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-mono text-sm font-semibold text-sky-300">{tool.name}</h2>
                  <button
                    onClick={() => {
                      loadToolTemplate(tool.name);
                      setSection('console');
                    }}
                    className="inline-flex items-center gap-1 rounded border border-line-strong px-2.5 py-1 text-xs text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <Play size={11} />
                    Try in Console
                  </button>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{tool.description}</p>
                <pre className="mt-3 overflow-x-auto rounded border border-line bg-canvas p-3 font-mono text-[11px] leading-relaxed text-ink">
                  {JSON.stringify(tool.inputSchema, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        )}

        {section === 'naming' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-semibold text-ink">Object Files &amp; Dynamic Classes</h1>
              <p className="mt-2 text-sm text-ink-muted">
                {docs.sections.naming_conventions.rule}{' '}
                {docs.sections.naming_conventions.dynamic_extension_support}
              </p>
            </div>
            <div className="overflow-x-auto rounded-lg border border-line bg-panel">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-panel-elevated text-ink-muted">
                    <th className="px-4 py-2.5">Filename</th>
                    <th className="px-4 py-2.5">ClassName</th>
                    <th className="px-4 py-2.5">Role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {docs.sections.naming_conventions.examples.map((ex) => (
                    <tr key={ex.filename}>
                      <td className="px-4 py-2.5 font-mono text-sky-300">{ex.filename}</td>
                      <td className="px-4 py-2.5 font-mono text-ink">{ex.className}</td>
                      <td className="px-4 py-2.5 text-ink-muted">{ex.defaultRole}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h2 className="text-base font-semibold text-ink">Object JSON Schema Template</h2>
              <pre className="mt-3 overflow-x-auto rounded-lg border border-line bg-panel p-4 font-mono text-xs leading-relaxed text-ink">
                {JSON.stringify(docs.sections.object_schema.template, null, 2)}
              </pre>
            </div>
          </div>
        )}

        {section === 'datatypes' && (
          <div className="space-y-4">
            <h1 className="text-2xl font-semibold text-ink">Property Data Types</h1>
            <div className="overflow-x-auto rounded-lg border border-line bg-panel">
              <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-panel-elevated text-ink-muted">
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5">XML Element</th>
                    <th className="px-4 py-2.5">JSON Example</th>
                    <th className="px-4 py-2.5">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {docs.sections.data_types.map((dt) => (
                    <tr key={dt.type}>
                      <td className="px-4 py-3 font-medium text-ink whitespace-nowrap">{dt.type}</td>
                      <td className="px-4 py-3 font-mono text-sky-300 whitespace-nowrap">{dt.xmlTag}</td>
                      <td className="px-4 py-3 font-mono text-emerald-200">{JSON.stringify(dt.example)}</td>
                      <td className="px-4 py-3 text-ink-muted">{dt.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {section === 'recipes' && (
          <div className="space-y-5">
            <h1 className="text-2xl font-semibold text-ink">Object Construction Recipes</h1>
            {Object.entries(docs.sections.recipes).map(([key, payload]) => (
              <div key={key} className="rounded-lg border border-line bg-panel p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold capitalize text-ink">
                    {key.replace(/_/g, ' ')}
                  </h2>
                  <button
                    onClick={() => copy(JSON.stringify(payload, null, 2), key)}
                    className="inline-flex items-center gap-1 rounded border border-line-strong px-2.5 py-1 text-xs text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <Copy size={12} />
                    Copy
                  </button>
                </div>
                <pre className="mt-3 overflow-x-auto rounded border border-line bg-canvas p-3 font-mono text-xs leading-relaxed text-ink">
                  {JSON.stringify(payload, null, 2)}
                </pre>
              </div>
            ))}
          </div>
        )}

        {section === 'example' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-semibold text-ink">Complete Game Example</h1>
              <button
                onClick={() =>
                  copy(JSON.stringify(docs.sections.examples.complete_game_sequence, null, 2), 'Example')
                }
                className="inline-flex items-center gap-1.5 rounded border border-line-strong px-3 py-1.5 text-xs text-ink-muted hover:text-ink cursor-pointer"
              >
                <Copy size={13} />
                Copy Sequence
              </button>
            </div>
            <p className="text-sm text-ink-muted">
              End-to-end tool call sequence for building, validating, compiling, and downloading a Coin Collector Arena place.
            </p>
            <pre className="overflow-x-auto rounded-lg border border-line bg-panel p-5 font-mono text-xs leading-relaxed text-ink">
              {JSON.stringify(docs.sections.examples.complete_game_sequence, null, 2)}
            </pre>
          </div>
        )}

        {section === 'console' && (
          <div className="space-y-4">
            <div>
              <h1 className="text-2xl font-semibold text-ink">Live MCP Tool Console</h1>
              <p className="mt-1 text-sm text-ink-muted">
                Invokes <code className="font-mono text-sky-300">POST /mcp</code> directly using JSON-RPC 2.0 <code className="font-mono text-sky-300">tools/call</code>.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 rounded-lg border border-line bg-panel p-5 lg:grid-cols-2">
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Tool Name</label>
                  <select
                    value={selectedTool}
                    onChange={(e) => loadToolTemplate(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-line-strong bg-canvas px-3 py-2 font-mono text-xs text-ink"
                  >
                    {docs.sections.tools.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Arguments (JSON)</label>
                  <textarea
                    rows={14}
                    value={argsJson}
                    onChange={(e) => setArgsJson(e.target.value)}
                    spellCheck={false}
                    className="mt-1.5 w-full rounded-md border border-line-strong bg-canvas p-3 font-mono text-xs leading-relaxed text-ink"
                  />
                </div>
                <button
                  onClick={runRpcTool}
                  disabled={running}
                  className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
                >
                  <Play size={14} />
                  {running ? 'Running...' : 'Execute MCP Call'}
                </button>
              </div>

              <div className="flex flex-col">
                <label className="block text-xs font-medium text-ink-muted">
                  JSON-RPC 2.0 Response
                </label>
                <pre className="mt-1.5 flex-1 min-h-[340px] max-h-[480px] overflow-auto rounded-md border border-line-strong bg-canvas p-3 font-mono text-xs leading-relaxed text-emerald-100">
                  {rpcOutput || '// Response payload will appear here'}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

(function () {
  'use strict';

  const SCRIPT_CLASSES = new Set(['Script', 'LocalScript', 'ModuleScript']);

  const CLASS_COLORS = {
    Workspace: '#38bdf8',
    Players: '#a5b4fc',
    Lighting: '#fbbf24',
    Atmosphere: '#fbbf24',
    BloomEffect: '#fbbf24',
    PointLight: '#fbbf24',
    ServerScriptService: '#cbd5e1',
    ServerStorage: '#c4b5fd',
    ReplicatedStorage: '#c4b5fd',
    ReplicatedFirst: '#c4b5fd',
    StarterGui: '#2dd4bf',
    ScreenGui: '#2dd4bf',
    Frame: '#94a3b8',
    TextLabel: '#bae6fd',
    TextButton: '#bae6fd',
    UICorner: '#94a3b8',
    StarterPack: '#fdba74',
    Tool: '#fcd34d',
    StarterPlayer: '#93c5fd',
    StarterPlayerScripts: '#93c5fd',
    StarterCharacterScripts: '#93c5fd',
    SoundService: '#f9a8d4',
    Folder: '#64748b',
    Model: '#7dd3fc',
    Part: '#3b82f6',
    SpawnLocation: '#60a5fa',
    MeshPart: '#3b82f6',
    Script: '#34d399',
    LocalScript: '#22d3ee',
    ModuleScript: '#818cf8',
    RemoteEvent: '#fde047',
    ProximityPrompt: '#fbbf24',
    WeldConstraint: '#fb923c',
  };

  const QUICK_TEMPLATES = [
    {
      label: 'Part',
      filename: 'NewPart.part',
      data: {
        Name: 'NewPart',
        ClassName: 'Part',
        Parent: 'Workspace',
        Properties: { Anchored: true, Size: [6, 1, 6], Position: [0, 4, 0], Color: '#3B82F6', Material: 'SmoothPlastic' },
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
          { Name: 'Handle', ClassName: 'Part', Properties: { Anchored: false, CanCollide: false, Size: [1, 1, 3], Color: '#94A3B8', Material: 'Metal' } },
        ],
      },
    },
    {
      label: 'Script',
      filename: 'NewScript.script',
      data: { Name: 'NewScript', ClassName: 'Script', Parent: 'ServerScriptService', Source: 'print("Hello from server!")\n' },
    },
    {
      label: 'LocalScript',
      filename: 'NewLocalScript.localscript',
      data: { Name: 'NewLocalScript', ClassName: 'LocalScript', Parent: 'StarterPlayerScripts', Source: 'print("Hello from client!")\n' },
    },
    {
      label: 'ModuleScript',
      filename: 'NewModule.modulescript',
      data: { Name: 'NewModule', ClassName: 'ModuleScript', Parent: 'ReplicatedStorage', Source: 'local Module = {}\nreturn Module\n' },
    },
    {
      label: 'ScreenGui',
      filename: 'NewGui.screengui',
      data: { Name: 'NewGui', ClassName: 'ScreenGui', Parent: 'StarterGui', Properties: { ResetOnSpawn: false, ZIndexBehavior: 'Sibling' } },
    },
  ];

  const state = {
    tab: 'projects',
    projects: [],
    loadingProjects: true,
    activeProjectId: null,
    projectDetail: null,
    objects: [],
    tree: null,
    assets: [],
    assetTypes: ['image', 'decal', 'mesh', 'audio', 'animation', 'model', 'texture', 'video', 'other'],
    selectedObjectId: null,
    selectedObjectXml: '',
    inspectorTab: 'properties',
    expandedNodes: new Set([
      'service_Workspace',
      'service_Lighting',
      'service_ReplicatedStorage',
      'service_ServerScriptService',
      'service_StarterGui',
      'service_StarterPack',
      'service_StarterPlayer',
    ]),
    projectSearch: '',
    treeSearch: '',
    validationReport: null,
    docs: null,
    docSection: 'overview',
    rpcTool: 'project_status',
    rpcArgs: '',
    rpcOutput: '',
    confirmDeleteProjectId: null,
    confirmDeleteAllProjects: false,
    confirmDeleteObject: false,
    confirmClearObjects: false,
    confirmDeleteBuild: null,
    storageStatus: null,
    toastTimer: null,
  };

  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatRelative(iso) {
    if (!iso) return 'Never';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Unknown';
    const diff = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diff < 60) return 'Just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function notify(msg, tone) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = `toast ${tone || ''}`;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.add('hidden'), 4000);
  }

  async function apiRequest(url, options) {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options && options.headers ? options.headers : {}),
      },
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { error: text || `HTTP ${res.status}` };
    }
    if (!res.ok) {
      throw new Error((data && data.error) || `HTTP ${res.status}`);
    }
    return data;
  }

  function copyText(text, label) {
    navigator.clipboard.writeText(text).then(
      () => notify(`${label} copied.`, 'success'),
      () => notify('Could not copy to clipboard.', 'error')
    );
  }

  function closeModal() {
    const root = document.getElementById('modal-root');
    root.classList.add('hidden');
    root.innerHTML = '';
  }

  function openModal(html, wide) {
    const root = document.getElementById('modal-root');
    root.innerHTML = `<div class="modal-card${wide ? ' wide' : ''}">${html}</div>`;
    root.classList.remove('hidden');
    root.onclick = (e) => {
      if (e.target === root) closeModal();
    };
  }

  async function loadProjects() {
    try {
      const data = await apiRequest('/api/projects');
      state.projects = data.projects || [];
      if (data.storage) state.storageStatus = data.storage;
      if (!state.activeProjectId || !state.projects.some((p) => p.id === state.activeProjectId)) {
        state.activeProjectId = state.projects[0] ? state.projects[0].id : null;
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      state.loadingProjects = false;
    }
  }

  async function loadActiveProject() {
    const pid = state.activeProjectId;
    if (!pid) {
      state.projectDetail = null;
      state.objects = [];
      state.tree = null;
      state.assets = [];
      state.selectedObjectId = null;
      state.selectedObjectXml = '';
      return;
    }
    try {
      const [detail, objs, treeRes, assetsRes] = await Promise.all([
        apiRequest(`/api/projects/${encodeURIComponent(pid)}`),
        apiRequest(`/api/projects/${encodeURIComponent(pid)}/objects`),
        apiRequest(`/api/projects/${encodeURIComponent(pid)}/tree`),
        apiRequest(`/api/projects/${encodeURIComponent(pid)}/assets`),
      ]);
      state.projectDetail = detail;
      state.objects = objs.objects || [];
      state.tree = treeRes.tree || null;
      state.assets = assetsRes.assets || [];
      if (!state.selectedObjectId || !state.objects.some((o) => o.id === state.selectedObjectId)) {
        state.selectedObjectId = state.objects[0] ? state.objects[0].id : null;
      }
      await loadSelectedXml();
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  async function loadSelectedXml() {
    if (!state.activeProjectId || !state.selectedObjectId) {
      state.selectedObjectXml = '';
      return;
    }
    try {
      const res = await apiRequest(
        `/api/projects/${encodeURIComponent(state.activeProjectId)}/objects/${encodeURIComponent(state.selectedObjectId)}`
      );
      state.selectedObjectXml = res.xmlPreview || '';
    } catch {
      state.selectedObjectXml = '';
    }
  }

  async function loadDocs() {
    if (state.docs) return;
    try {
      state.docs = await apiRequest('/mcp-docs.json');
      if (!state.rpcArgs) {
        state.rpcArgs = JSON.stringify({ project_id: state.activeProjectId || 'obby-starter-arena' }, null, 2);
      }
    } catch (err) {
      notify(err.message, 'error');
    }
  }

  function updateChrome() {
    document.querySelectorAll('.nav-link').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.tab);
    });

    const compileBtn = document.getElementById('top-compile-btn');
    compileBtn.disabled = !state.activeProjectId;

    const ctxBar = document.getElementById('context-bar');
    const showCtx = state.tab !== 'projects' && state.tab !== 'docs';
    ctxBar.classList.toggle('hidden', !showCtx);

    if (showCtx) {
      const switcher = document.getElementById('project-switcher');
      switcher.innerHTML = state.projects.length
        ? state.projects
            .map(
              (p) =>
                `<option value="${esc(p.id)}"${p.id === state.activeProjectId ? ' selected' : ''}>${esc(p.name)} (${p.objectCount})</option>`
            )
            .join('')
        : '<option value="">No projects</option>';

      const idSpan = document.getElementById('active-project-id');
      idSpan.textContent = state.activeProjectId || '';

      const dl = document.getElementById('context-download-link');
      const active = state.projects.find((p) => p.id === state.activeProjectId);
      if (active && active.latestBuild) {
        dl.href = `/downloads/${encodeURIComponent(active.id)}/${encodeURIComponent(active.latestBuild.filename)}`;
        dl.setAttribute('download', active.latestBuild.filename);
        dl.textContent = `Download ${active.latestBuild.filename}`;
        dl.classList.remove('hidden');
      } else {
        dl.classList.add('hidden');
      }
    }

    const main = document.getElementById('main-content');
    main.classList.toggle('explorer-mode', state.tab === 'explorer');
  }

  async function compileProject(projectId, outputFilename) {
    const pid = projectId || state.activeProjectId;
    if (!pid) return;
    const btn = document.getElementById('top-compile-btn');
    btn.disabled = true;
    btn.textContent = 'Compiling...';
    try {
      const res = await apiRequest(`/api/projects/${encodeURIComponent(pid)}/compile`, {
        method: 'POST',
        body: JSON.stringify({ output_filename: outputFilename || undefined }),
      });
      if (pid === state.activeProjectId) {
        state.validationReport = res.validation;
      }
      await loadProjects();
      await loadActiveProject();
      notify(`Compiled ${res.filename} (${formatBytes(res.sizeBytes)}).`, 'success');
      render();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      btn.textContent = 'Compile .rbxlx';
      btn.disabled = !state.activeProjectId;
    }
  }

  function openNewProjectModal() {
    openModal(`
      <div class="modal-head">
        <h2>Create Roblox Project</h2>
        <button type="button" class="btn btn-ghost btn-xs" id="modal-close">Close</button>
      </div>
      <form id="create-project-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="field">
          <label for="np-name">Project Name</label>
          <input id="np-name" class="input input-canvas" required placeholder="Sword Fighting Arena" />
        </div>
        <div class="field">
          <label for="np-id">Project ID (optional)</label>
          <input id="np-id" class="input input-canvas mono" placeholder="sword-fighting-arena" />
        </div>
        <div class="field">
          <label for="np-desc">Description (optional)</label>
          <textarea id="np-desc" class="textarea input-canvas" rows="2" placeholder="Arena map with spawns, tools, and scripts."></textarea>
        </div>
        <p id="np-err" class="state-err hidden" style="font-size:12px;"></p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Project</button>
        </div>
      </form>
    `);
    document.getElementById('modal-close').onclick = closeModal;
    document.getElementById('modal-cancel').onclick = closeModal;
    document.getElementById('create-project-form').onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('np-err');
      errEl.classList.add('hidden');
      try {
        const res = await apiRequest('/api/projects', {
          method: 'POST',
          body: JSON.stringify({
            project_name: document.getElementById('np-name').value.trim(),
            project_id: document.getElementById('np-id').value.trim() || undefined,
            description: document.getElementById('np-desc').value.trim() || undefined,
          }),
        });
        await loadProjects();
        state.activeProjectId = res.project.id;
        await loadActiveProject();
        closeModal();
        notify(`Created project "${res.project.name}".`, 'success');
        render();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    };
  }

  function openEditProjectModal(project) {
    if (!project) return;
    openModal(`
      <div class="modal-head">
        <h2>Edit Project</h2>
        <button type="button" class="btn btn-ghost btn-xs" id="modal-close">Close</button>
      </div>
      <form id="edit-project-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="field">
          <label>Project ID</label>
          <input class="input input-canvas mono" value="${esc(project.id)}" disabled />
        </div>
        <div class="field">
          <label for="ep-name">Project Name</label>
          <input id="ep-name" class="input input-canvas" required value="${esc(project.name)}" />
        </div>
        <div class="field">
          <label for="ep-desc">Description</label>
          <textarea id="ep-desc" class="textarea input-canvas" rows="3">${esc(project.description || '')}</textarea>
        </div>
        <p id="ep-err" class="state-err hidden" style="font-size:12px;"></p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Save Changes</button>
        </div>
      </form>
    `);
    document.getElementById('modal-close').onclick = closeModal;
    document.getElementById('modal-cancel').onclick = closeModal;
    document.getElementById('edit-project-form').onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('ep-err');
      errEl.classList.add('hidden');
      try {
        await apiRequest(`/api/projects/${encodeURIComponent(project.id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            project_name: document.getElementById('ep-name').value.trim(),
            description: document.getElementById('ep-desc').value.trim(),
          }),
        });
        await loadProjects();
        await loadActiveProject();
        closeModal();
        notify('Project updated.', 'success');
        render();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    };
  }

  function renderXmlValidationHtml(report) {
    if (!report) return '';
    const stats = report.stats || {};
    const errors = Array.isArray(report.errors) ? report.errors : [];
    const warnings = Array.isArray(report.warnings) ? report.warnings : [];
    const clsEntries = stats.classBreakdown ? Object.entries(stats.classBreakdown).slice(0, 8) : [];
    const clsSummary = clsEntries.map(([k, v]) => `${esc(k)}: ${Number(v)}`).join(' · ');
    const servicesText = Array.isArray(stats.services) && stats.services.length
      ? stats.services.map((s) => esc(s)).join(', ')
      : 'None';

    return `
      <div class="xml-val-box ${report.valid ? 'ok' : 'err'}">
        <div class="xml-val-head">
          <span class="${report.valid ? 'state-ok' : 'state-err'}">
            ${report.valid ? 'XML Validated — Ready to Uncompile' : `XML Validation Failed (${errors.length} ${errors.length === 1 ? 'error' : 'errors'})`}
          </span>
          ${warnings.length > 0 ? `<span class="state-warn tabular" style="font-weight:500;font-size:12px;">${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}</span>` : ''}
        </div>
        <div class="xml-val-stats">
          <span>Items: <strong>${Number(stats.itemCount || 0)}</strong></span>
          <span>Scripts: <strong>${Number(stats.scriptCount || 0)}</strong></span>
          <span>Referents: <strong>${Number(stats.referentCount || 0)}</strong></span>
          <span>Services: <strong>${servicesText}</strong></span>
        </div>
        ${clsSummary ? `<div class="subtle mono" style="font-size:11px;margin-bottom:6px;">${clsSummary}</div>` : ''}
        ${
          errors.length > 0
            ? `<ul class="xml-val-list">${errors
                .map((e) => {
                  const loc = e.line ? `L${Number(e.line)}${e.column ? `:${Number(e.column)}` : ''} ` : '';
                  return `<li class="is-err">${esc(loc)}${esc(e.code ? `[${e.code}] ` : '')}${esc(e.message || String(e))}</li>`;
                })
                .join('')}</ul>`
            : ''
        }
        ${
          warnings.length > 0
            ? `<ul class="xml-val-list">${warnings
                .map((w) => {
                  const loc = w.line ? `L${Number(w.line)}${w.column ? `:${Number(w.column)}` : ''} ` : '';
                  return `<li class="is-warn">${esc(loc)}${esc(w.code ? `[${w.code}] ` : '')}${esc(w.message || String(w))}</li>`;
                })
                .join('')}</ul>`
            : ''
        }
      </div>
    `;
  }

  function openImportXmlModal() {
    let mode = 'new';
    let selectedFile = null;
    let activeXhr = null;
    let pollTimer = null;
    let currentUploadId = null;
    let canceled = false;

    const projectOptions = state.projects
      .map(
        (p) => `<option value="${esc(p.id)}"${p.id === state.activeProjectId ? ' selected' : ''}>${esc(p.name)} (${esc(p.id)})</option>`
      )
      .join('');

    openModal(
      `
      <div class="modal-head">
        <h2>Import .rbxlx / .xml</h2>
        <button type="button" class="btn btn-ghost btn-xs" id="modal-close">Close</button>
      </div>

      <div id="imp-form-view" style="display:flex;flex-direction:column;gap:14px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div class="mode-switch" role="tablist">
            <button type="button" id="imp-mode-new" class="active">New Project</button>
            <button type="button" id="imp-mode-merge"${state.projects.length === 0 ? ' disabled' : ''}>Merge into Existing</button>
          </div>
          <span class="subtle" style="font-size:12px;">Chunked upload — supports 50–500 MB+ files safely.</span>
        </div>

        <div id="imp-dropzone" class="dropzone" tabindex="0">
          <div class="dropzone-title">Drop a .rbxlx or .xml file here, or click to browse</div>
          <div class="dropzone-sub">Binary .rbxl and DOCTYPE/ENTITY declarations are rejected.</div>
          <input id="imp-file" type="file" accept=".rbxlx,.xml,application/xml,text/xml" class="hidden" />
        </div>

        <div id="imp-file-summary" class="file-summary hidden">
          <div class="file-summary-meta">
            <span class="file-summary-name" id="imp-file-name"></span>
            <span class="file-summary-size" id="imp-file-size"></span>
          </div>
          <button type="button" class="btn btn-ghost btn-xs" id="imp-file-clear">Change</button>
        </div>

        <div id="imp-new-fields" class="field-row">
          <div class="field">
            <label for="imp-name">Project Name</label>
            <input id="imp-name" class="input input-canvas" placeholder="Imported Roblox Place" />
          </div>
          <div class="field">
            <label for="imp-id">Project ID (optional)</label>
            <input id="imp-id" class="input input-canvas mono" placeholder="imported-place" />
          </div>
        </div>

        <div id="imp-merge-fields" class="field hidden">
          <label for="imp-target">Target Project</label>
          <select id="imp-target" class="select input-canvas">${projectOptions}</select>
        </div>

        <div id="imp-val-container"></div>
        <p id="imp-err" class="state-err hidden" style="font-size:12px;"></p>

        <div class="modal-actions" style="justify-content:space-between;">
          <button type="button" class="btn btn-secondary hidden" id="imp-fix-tokens-btn">Convert string → token &amp; Uncompile</button>
          <div class="actions-inline" style="margin-left:auto;">
            <button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button>
            <button type="button" class="btn btn-primary" id="imp-submit-btn" disabled>Upload &amp; Uncompile</button>
          </div>
        </div>
      </div>

      <div id="imp-progress-view" class="hidden" style="display:flex;flex-direction:column;gap:14px;">
        <div class="upload-screen">
          <div class="upload-screen-head">
            <div class="upload-stage-title" id="imp-stage-title">Uploading file...</div>
            <div class="upload-percent" id="imp-percent">0%</div>
          </div>
          <div class="upload-track">
            <div class="upload-fill" id="imp-bar"></div>
          </div>
          <div class="upload-bytes">
            <span class="mono" id="imp-bytes">0 B / 0 B</span>
            <span class="mono subtle" id="imp-progress-file"></span>
          </div>
          <div class="upload-steps">
            <span class="upload-step active" id="imp-step-upload">01 Uploading</span>
            <span class="upload-step" id="imp-step-validate">02 Validating XML</span>
            <span class="upload-step" id="imp-step-uncompile">03 Uncompiling</span>
          </div>
        </div>
        <div class="modal-actions" style="margin-top:0;">
          <button type="button" class="btn btn-ghost" id="imp-abort-btn">Cancel Upload</button>
        </div>
      </div>
    `
    );

    const closeBtn = document.getElementById('modal-close');
    const cancelBtn = document.getElementById('modal-cancel');
    const abortBtn = document.getElementById('imp-abort-btn');
    const formView = document.getElementById('imp-form-view');
    const progressView = document.getElementById('imp-progress-view');
    const modeNewBtn = document.getElementById('imp-mode-new');
    const modeMergeBtn = document.getElementById('imp-mode-merge');
    const newFields = document.getElementById('imp-new-fields');
    const mergeFields = document.getElementById('imp-merge-fields');
    const dropzone = document.getElementById('imp-dropzone');
    const fileInput = document.getElementById('imp-file');
    const fileSummary = document.getElementById('imp-file-summary');
    const fileNameEl = document.getElementById('imp-file-name');
    const fileSizeEl = document.getElementById('imp-file-size');
    const fileClearBtn = document.getElementById('imp-file-clear');
    const nameInput = document.getElementById('imp-name');
    const idInput = document.getElementById('imp-id');
    const targetSelect = document.getElementById('imp-target');
    const valContainer = document.getElementById('imp-val-container');
    const errEl = document.getElementById('imp-err');
    const fixTokensBtn = document.getElementById('imp-fix-tokens-btn');
    const submitBtn = document.getElementById('imp-submit-btn');

    const stageTitle = document.getElementById('imp-stage-title');
    const percentEl = document.getElementById('imp-percent');
    const barEl = document.getElementById('imp-bar');
    const bytesEl = document.getElementById('imp-bytes');
    const progressFileEl = document.getElementById('imp-progress-file');
    const stepUpload = document.getElementById('imp-step-upload');
    const stepValidate = document.getElementById('imp-step-validate');
    const stepUncompile = document.getElementById('imp-step-uncompile');

    function stopPolling() {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    }

    function discardUploadSession(uploadId) {
      if (!uploadId) return;
      fetch(`/api/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }).catch(() => {});
    }

    function safeClose() {
      canceled = true;
      stopPolling();
      if (activeXhr) {
        activeXhr.abort();
        activeXhr = null;
      }
      if (currentUploadId) {
        discardUploadSession(currentUploadId);
        currentUploadId = null;
      }
      closeModal();
    }

    closeBtn.onclick = safeClose;
    cancelBtn.onclick = safeClose;

    abortBtn.onclick = () => {
      canceled = true;
      stopPolling();
      if (activeXhr) {
        activeXhr.abort();
        activeXhr = null;
      }
      if (currentUploadId) {
        discardUploadSession(currentUploadId);
        currentUploadId = null;
      }
      showFormView();
      errEl.textContent = 'Upload canceled.';
      errEl.classList.remove('hidden');
    };

    function showFormView() {
      progressView.classList.add('hidden');
      formView.classList.remove('hidden');
      closeBtn.disabled = false;
    }

    function showProgressView(file) {
      formView.classList.add('hidden');
      progressView.classList.remove('hidden');
      stageTitle.textContent = 'Uploading file...';
      percentEl.textContent = '0%';
      barEl.classList.remove('indeterminate');
      barEl.style.width = '0%';
      bytesEl.textContent = `0 B / ${formatBytes(file.size)}`;
      progressFileEl.textContent = file.name || 'upload.rbxlx';
      stepUpload.className = 'upload-step active';
      stepValidate.className = 'upload-step';
      stepUncompile.className = 'upload-step';
      abortBtn.disabled = false;
    }

    function clearErrors() {
      valContainer.innerHTML = '';
      errEl.classList.add('hidden');
      fixTokensBtn.classList.add('hidden');
    }

    function setMode(next) {
      mode = next;
      modeNewBtn.classList.toggle('active', mode === 'new');
      modeMergeBtn.classList.toggle('active', mode === 'merge');
      newFields.classList.toggle('hidden', mode !== 'new');
      mergeFields.classList.toggle('hidden', mode !== 'merge');
    }

    modeNewBtn.onclick = () => setMode('new');
    modeMergeBtn.onclick = () => {
      if (state.projects.length > 0) setMode('merge');
    };

    function selectFile(file) {
      if (!file) return;
      if (currentUploadId) {
        discardUploadSession(currentUploadId);
        currentUploadId = null;
      }
      selectedFile = file;
      fileNameEl.textContent = file.name || 'upload.rbxlx';
      fileSizeEl.textContent = formatBytes(file.size);
      dropzone.classList.add('hidden');
      fileSummary.classList.remove('hidden');
      if (!nameInput.value.trim()) {
        nameInput.value = (file.name || '').replace(/\.(rbxlx|xml)$/i, '');
      }
      clearErrors();
      submitBtn.disabled = false;
    }

    fileClearBtn.onclick = () => {
      if (currentUploadId) {
        discardUploadSession(currentUploadId);
        currentUploadId = null;
      }
      selectedFile = null;
      fileInput.value = '';
      fileSummary.classList.add('hidden');
      dropzone.classList.remove('hidden');
      submitBtn.disabled = true;
      clearErrors();
    };

    dropzone.onclick = () => fileInput.click();
    dropzone.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    };
    dropzone.ondragover = (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    };
    dropzone.ondragleave = () => dropzone.classList.remove('dragover');
    dropzone.ondrop = (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        selectFile(e.dataTransfer.files[0]);
      }
    };
    fileInput.onchange = () => {
      if (fileInput.files && fileInput.files[0]) selectFile(fileInput.files[0]);
    };

    function buildImportMeta() {
      if (mode === 'merge') {
        return {
          merge_into_project_id: targetSelect.value,
        };
      }
      return {
        project_name: nameInput.value.trim() || undefined,
        project_id: idInput.value.trim() || undefined,
      };
    }

    function uploadChunk(uploadId, blob, offset, totalBytes) {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        activeXhr = xhr;
        xhr.open('POST', `/api/uploads/${encodeURIComponent(uploadId)}/chunk?offset=${offset}`, true);
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');

        xhr.upload.onprogress = (e) => {
          if (!e.lengthComputable || canceled) return;
          const uploaded = Math.min(totalBytes, offset + e.loaded);
          const pct = totalBytes > 0 ? Math.min(100, Math.round((uploaded / totalBytes) * 100)) : 100;
          percentEl.textContent = `${pct}%`;
          barEl.style.width = `${pct}%`;
          bytesEl.textContent = `${formatBytes(uploaded)} / ${formatBytes(totalBytes)}`;
        };

        xhr.onload = () => {
          activeXhr = null;
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            let msg = `Chunk upload failed (HTTP ${xhr.status}).`;
            try {
              const parsed = JSON.parse(xhr.responseText);
              if (parsed && parsed.error) msg = parsed.error;
            } catch {}
            reject(new Error(msg));
          }
        };

        xhr.onerror = () => {
          activeXhr = null;
          reject(new Error('Network error while uploading chunk.'));
        };

        xhr.onabort = () => {
          activeXhr = null;
          reject(new Error('ABORTED'));
        };

        xhr.send(blob);
      });
    }

    function handleValidationFailure(data) {
      showFormView();
      if (data && data.validation) {
        valContainer.innerHTML = renderXmlValidationHtml(data.validation);
        const hasFixableEnumIssue =
          Array.isArray(data.validation.errors) &&
          data.validation.errors.some((e) => e.code === 'enum_wrong_xml_tag' || e.code === 'invalid_token_value');
        fixTokensBtn.classList.toggle('hidden', !hasFixableEnumIssue);
      }
      errEl.textContent = (data && data.error) || 'XML validation failed.';
      errEl.classList.remove('hidden');
    }

    async function pollProcessing(uploadId) {
      if (canceled) return;
      try {
        const res = await fetch(`/api/uploads/${encodeURIComponent(uploadId)}/status`);
        const s = await res.json();
        if (canceled) return;

        if (!res.ok) {
          throw new Error((s && s.error) || `Status check failed (HTTP ${res.status}).`);
        }

        if (s.status === 'processing') {
          barEl.classList.remove('indeterminate');
          const pct = Math.max(0, Math.min(99, Number(s.percent) || 0));
          percentEl.textContent = `${pct}%`;
          barEl.style.width = `${pct}%`;
          stepUpload.className = 'upload-step done';

          if (s.phase === 'fixing_tokens') {
            stageTitle.textContent = 'Converting string → token tags...';
            bytesEl.textContent = `${formatBytes(s.bytesRead || 0)} / ${formatBytes(s.totalBytes || 0)}`;
            stepValidate.className = 'upload-step active';
            stepUncompile.className = 'upload-step';
          } else if (s.phase === 'saving') {
            stageTitle.textContent = `Saving ${s.savedTotal || 0} object(s)...`;
            bytesEl.textContent = `${s.savedCount || 0} / ${s.savedTotal || 0} objects`;
            stepValidate.className = 'upload-step done';
            stepUncompile.className = 'upload-step active';
          } else {
            stageTitle.textContent = 'Validating & uncompiling...';
            bytesEl.textContent = `${formatBytes(s.bytesRead || 0)} / ${formatBytes(s.totalBytes || 0)} · ${s.objectCount || 0} objects`;
            stepValidate.className = 'upload-step active';
            stepUncompile.className = 'upload-step active';
          }

          abortBtn.disabled = true;
          pollTimer = setTimeout(() => pollProcessing(uploadId), 350);
          return;
        }

        if (s.status === 'completed' && s.result && s.result.success) {
          const data = s.result;
          currentUploadId = null;
          stepUpload.className = 'upload-step done';
          stepValidate.className = 'upload-step done';
          stepUncompile.className = 'upload-step done';
          stageTitle.textContent = `Uncompiled ${data.importedObjectCount} object(s)`;
          percentEl.textContent = '100%';
          barEl.classList.remove('indeterminate');
          barEl.style.width = '100%';
          await loadProjects();
          if (data.project && data.project.id) state.activeProjectId = data.project.id;
          await loadActiveProject();
          closeModal();
          notify(
            `Uncompiled ${data.importedObjectCount} object(s) into "${data.project ? data.project.name : state.activeProjectId}".`,
            'success'
          );
          state.tab = 'explorer';
          render();
          return;
        }

        if (s.status === 'validation_failed') {
          // Keep currentUploadId so Convert string → token runs instantly without re-upload
          handleValidationFailure(s);
          return;
        }

        // Generic failure
        currentUploadId = null;
        showFormView();
        errEl.textContent = s.error || 'Import failed.';
        errEl.classList.remove('hidden');
      } catch (err) {
        if (canceled) return;
        showFormView();
        errEl.textContent = (err && err.message) || 'Lost connection while processing file.';
        errEl.classList.remove('hidden');
      }
    }

    async function triggerServerComplete(uploadId, autoFixTokens) {
      stepUpload.className = 'upload-step done';
      stepValidate.className = 'upload-step active';
      stepUncompile.className = autoFixTokens ? 'upload-step' : 'upload-step active';
      stageTitle.textContent = autoFixTokens ? 'Converting string → token tags...' : 'Starting validation & uncompile...';
      percentEl.textContent = '0%';
      barEl.style.width = '0%';
      barEl.classList.add('indeterminate');
      abortBtn.disabled = true;

      const meta = buildImportMeta();
      const res = await fetch(`/api/uploads/${encodeURIComponent(uploadId)}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...meta, auto_fix_tokens: Boolean(autoFixTokens) }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error((data && data.error) || `Failed to start processing (HTTP ${res.status}).`);
      }
      pollProcessing(uploadId);
    }

    async function startUpload(autoFixTokens) {
      if (!selectedFile && !currentUploadId) {
        errEl.textContent = 'Select a .rbxlx or .xml file first.';
        errEl.classList.remove('hidden');
        return;
      }

      canceled = false;
      stopPolling();
      clearErrors();
      showProgressView(selectedFile || { name: 'upload.rbxlx', size: 0 });

      try {
        // Reuse already-uploaded file on server when fixing string → token tags
        if (autoFixTokens && currentUploadId) {
          await triggerServerComplete(currentUploadId, true);
          return;
        }

        const meta = buildImportMeta();
        const initRes = await fetch('/api/uploads/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...meta,
            filename: selectedFile.name || 'upload.rbxlx',
            totalBytes: selectedFile.size,
          }),
        });
        const initData = await initRes.json();
        if (!initRes.ok || !initData.uploadId) {
          throw new Error((initData && initData.error) || `Could not initialize upload (HTTP ${initRes.status}).`);
        }

        const uploadId = initData.uploadId;
        const chunkSize = initData.chunkSize || 4 * 1024 * 1024;
        currentUploadId = uploadId;

        for (let offset = 0; offset < selectedFile.size; offset += chunkSize) {
          if (canceled) return;
          const end = Math.min(selectedFile.size, offset + chunkSize);
          const slice = selectedFile.slice(offset, end);
          try {
            await uploadChunk(uploadId, slice, offset, selectedFile.size);
          } catch (chunkErr) {
            if (canceled || chunkErr.message === 'ABORTED') return;
            // One automatic retry on transient chunk glitch
            await uploadChunk(uploadId, slice, offset, selectedFile.size);
          }
        }

        if (canceled) return;
        bytesEl.textContent = `${formatBytes(selectedFile.size)} / ${formatBytes(selectedFile.size)}`;
        await triggerServerComplete(uploadId, autoFixTokens);
      } catch (err) {
        if (canceled || (err && err.message === 'ABORTED')) return;
        if (currentUploadId) {
          discardUploadSession(currentUploadId);
          currentUploadId = null;
        }
        showFormView();
        errEl.textContent = (err && err.message) || 'Upload failed.';
        errEl.classList.remove('hidden');
      }
    }

    submitBtn.onclick = () => startUpload(false);
    fixTokensBtn.onclick = () => startUpload(true);
  }

  function openNewObjectModal() {
    if (!state.activeProjectId) return;
    const activeObj = state.objects.find((o) => o.id === state.selectedObjectId);
    const defaultData = activeObj
      ? {
          Name: 'ChildPart',
          ClassName: 'Part',
          Parent: activeObj.Name,
          Properties: { Anchored: true, Size: [4, 1, 4], Position: [0, 2, 0], Color: '#38BDF8', Material: 'SmoothPlastic' },
        }
      : QUICK_TEMPLATES[0].data;
    const defaultFile = activeObj ? 'ChildPart.part' : QUICK_TEMPLATES[0].filename;

    openModal(
      `
      <div class="modal-head">
        <h2>Create Roblox Object</h2>
        <button type="button" class="btn btn-ghost btn-xs" id="modal-close">Close</button>
      </div>
      <div class="template-bar">
        ${QUICK_TEMPLATES.map((t, i) => `<button type="button" class="btn btn-secondary btn-xs tpl-btn" data-tpl="${i}">${esc(t.label)}</button>`).join('')}
      </div>
      <form id="create-obj-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="field">
          <label for="no-file">Object Filename (extension defines Roblox ClassName)</label>
          <input id="no-file" class="input input-canvas mono" required value="${esc(defaultFile)}" />
        </div>
        <div class="field">
          <label for="no-json">Object Definition (JSON)</label>
          <textarea id="no-json" class="textarea input-canvas mono" rows="13" spellcheck="false">${esc(JSON.stringify(defaultData, null, 2))}</textarea>
        </div>
        <p id="no-err" class="state-err hidden" style="font-size:12px;"></p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Object</button>
        </div>
      </form>
    `,
      true
    );

    document.getElementById('modal-close').onclick = closeModal;
    document.getElementById('modal-cancel').onclick = closeModal;
    document.querySelectorAll('.tpl-btn').forEach((btn) => {
      btn.onclick = () => {
        const tpl = QUICK_TEMPLATES[Number(btn.dataset.tpl)];
        document.getElementById('no-file').value = tpl.filename;
        document.getElementById('no-json').value = JSON.stringify(tpl.data, null, 2);
      };
    });
    document.getElementById('create-obj-form').onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('no-err');
      errEl.classList.add('hidden');
      try {
        const parsed = JSON.parse(document.getElementById('no-json').value);
        const res = await apiRequest(
          `/api/projects/${encodeURIComponent(state.activeProjectId)}/objects`,
          {
            method: 'POST',
            body: JSON.stringify({
              filename: document.getElementById('no-file').value.trim(),
              object_data: parsed,
            }),
          }
        );
        state.selectedObjectId = res.object.id;
        await loadProjects();
        await loadActiveProject();
        closeModal();
        notify(`Created ${res.object.Name} (${res.object.ClassName}).`, 'success');
        render();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
      }
    };
  }

  function renderProjects(main) {
    const q = state.projectSearch.trim().toLowerCase();
    const filtered = q
      ? state.projects.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q) ||
            (p.description || '').toLowerCase().includes(q)
        )
      : state.projects;

    const totalObjects = state.projects.reduce((s, p) => s + (p.objectCount || 0), 0);
    const totalScripts = state.projects.reduce((s, p) => s + (p.scriptCount || 0), 0);
    const compiledCount = state.projects.filter((p) => Boolean(p.latestBuild)).length;

    const rows = filtered
      .map((p) => {
        const val = p.lastValidation;
        const valHtml = !val
          ? '<span class="subtle">Not validated</span>'
          : val.errorCount > 0
            ? `<span class="state-err tabular">${val.errorCount} errors</span>`
            : val.warningCount > 0
              ? `<span class="state-warn tabular">${val.warningCount} warnings</span>`
              : '<span class="state-ok">Valid</span>';
        const buildHtml = p.latestBuild
          ? `<div class="mono" style="font-size:12px;">${esc(p.latestBuild.filename)}</div><div class="subtle tabular" style="font-size:11px;">${formatBytes(p.latestBuild.sizeBytes)}</div>`
          : '<span class="subtle">Not compiled</span>';
        const dlBtn = p.latestBuild
          ? `<a class="btn btn-secondary btn-xs" href="/downloads/${encodeURIComponent(p.id)}/${encodeURIComponent(p.latestBuild.filename)}" download="${esc(p.latestBuild.filename)}">Download</a>`
          : '';
        const delBtn =
          state.confirmDeleteProjectId === p.id
            ? `<button type="button" class="btn btn-danger btn-xs proj-del-confirm" data-id="${esc(p.id)}">Confirm</button>`
            : `<button type="button" class="btn btn-ghost btn-xs proj-del" data-id="${esc(p.id)}">Delete</button>`;

        return `
          <tr class="proj-row${p.id === state.activeProjectId ? ' selected' : ''}" data-id="${esc(p.id)}">
            <td>
              <div style="font-weight:500;">${esc(p.name)}</div>
              <div class="meta-line">
                <span class="mono">${esc(p.id)}</span>
                ${p.description ? `<span aria-hidden="true">·</span><span class="muted truncate" style="max-width:260px;">${esc(p.description)}</span>` : ''}
              </div>
            </td>
            <td class="text-right mono tabular">${p.objectCount}</td>
            <td class="text-right mono tabular muted">${p.scriptCount}</td>
            <td>${valHtml}</td>
            <td>${buildHtml}</td>
            <td class="muted tabular" style="font-size:12px;white-space:nowrap;">${formatRelative(p.updatedAt)}</td>
            <td class="text-right" style="white-space:nowrap;">
              <div class="actions-inline">
                <button type="button" class="btn btn-secondary btn-xs proj-open" data-id="${esc(p.id)}">Open</button>
                <button type="button" class="btn btn-secondary btn-xs proj-compile" data-id="${esc(p.id)}">Compile</button>
                ${dlBtn}
                <button type="button" class="btn btn-ghost btn-xs proj-edit" data-id="${esc(p.id)}">Edit</button>
                <button type="button" class="btn btn-ghost btn-xs proj-dup" data-id="${esc(p.id)}">Duplicate</button>
                ${delBtn}
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    const st = state.storageStatus;
    const isMongo = Boolean(st && st.backend === 'mongodb');
    const storageText = isMongo
      ? `Storage: <strong>MongoDB</strong>${st.host ? ` <span class="mono subtle">(${esc(st.host)})</span>` : ''}${st.database ? ` · <span class="mono subtle">${esc(st.database)}</span>` : ''}`
      : st && st.configured && !st.connected
        ? `Storage: <strong>Local filesystem</strong> <span class="state-warn">(MongoDB configured via DB env var, currently unreachable)</span>`
        : `Storage: <strong>Local filesystem</strong> <span class="subtle">(set DB env var for MongoDB saving)</span>`;
    const syncBtn =
      st && st.configured && st.connected
        ? `<button type="button" class="btn btn-secondary btn-xs" id="sync-mongo-btn">Sync to MongoDB</button>`
        : '';

    const deleteAllBtn =
      state.projects.length > 0
        ? state.confirmDeleteAllProjects
          ? `<div class="actions-inline">
               <button type="button" class="btn btn-danger btn-xs" id="del-all-confirm">Confirm Delete All (${state.projects.length})</button>
               <button type="button" class="btn btn-ghost btn-xs" id="del-all-cancel">Cancel</button>
             </div>`
          : `<button type="button" class="btn btn-ghost btn-xs danger-text" id="del-all-start">Delete All Projects</button>`
        : '';

    main.innerHTML = `
      <div class="container">
        <div class="page-header">
          <div>
            <h1>Projects</h1>
            <p class="page-subtitle">Isolated Roblox Studio workspaces compiled to and uncompiled from genuine .rbxlx XML v4 place files.</p>
          </div>
          <div class="header-actions">
            <button type="button" class="btn btn-secondary" id="import-xml-btn">Import .rbxlx / .xml</button>
            <button type="button" class="btn btn-primary" id="new-project-btn">New Project</button>
          </div>
        </div>

        <div class="storage-bar">
          <div class="storage-detail">${storageText}</div>
          <div class="actions-inline">${syncBtn}</div>
        </div>

        <div class="kpi-strip">
          <div class="kpi-cell"><div class="kpi-label">Total Projects</div><div class="kpi-value">${state.projects.length}</div></div>
          <div class="kpi-cell"><div class="kpi-label">Total Objects</div><div class="kpi-value">${totalObjects}</div></div>
          <div class="kpi-cell"><div class="kpi-label">Luau Scripts</div><div class="kpi-value">${totalScripts}</div></div>
          <div class="kpi-cell"><div class="kpi-label">Compiled Places</div><div class="kpi-value">${compiledCount}</div></div>
        </div>

        <div class="toolbar-row" style="justify-content:space-between;flex-wrap:wrap;">
          <div class="actions-inline" style="gap:12px;">
            <input id="proj-search" class="input input-search" placeholder="Filter projects by name or ID..." value="${esc(state.projectSearch)}" />
            <span class="subtle tabular" style="font-size:12px;">${filtered.length} ${filtered.length === 1 ? 'project' : 'projects'}</span>
          </div>
          ${deleteAllBtn}
        </div>

        <div class="table-wrap">
          ${
            state.loadingProjects
              ? '<div class="empty-state"><p>Loading projects...</p></div>'
              : filtered.length === 0
                ? `<div class="empty-state"><h3>${state.projects.length === 0 ? 'No projects yet' : 'No matching projects'}</h3><p>${state.projects.length === 0 ? 'Create a project, import an existing .rbxlx/.xml file, or call project_create through /mcp.' : 'Try clearing the filter.'}</p></div>`
                : `<table class="data-table">
                    <thead>
                      <tr>
                        <th>Project</th>
                        <th class="text-right">Objects</th>
                        <th class="text-right">Scripts</th>
                        <th>Validation</th>
                        <th>Latest Build</th>
                        <th>Updated</th>
                        <th class="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>${rows}</tbody>
                  </table>`
          }
        </div>
      </div>
    `;

    document.getElementById('new-project-btn').onclick = openNewProjectModal;
    document.getElementById('import-xml-btn').onclick = openImportXmlModal;

    const syncMongoBtn = document.getElementById('sync-mongo-btn');
    if (syncMongoBtn) {
      syncMongoBtn.onclick = async () => {
        syncMongoBtn.disabled = true;
        syncMongoBtn.textContent = 'Syncing...';
        try {
          const res = await apiRequest('/api/storage/sync-to-mongo', { method: 'POST' });
          if (res.status) state.storageStatus = res.status;
          notify(`Synced ${res.syncedProjects || 0} project(s) to MongoDB.`, 'success');
          renderProjects(main);
        } catch (err) {
          notify(err.message, 'error');
          syncMongoBtn.disabled = false;
          syncMongoBtn.textContent = 'Sync to MongoDB';
        }
      };
    }

    const delAllStart = document.getElementById('del-all-start');
    if (delAllStart) {
      delAllStart.onclick = () => {
        state.confirmDeleteAllProjects = true;
        renderProjects(main);
      };
    }
    const delAllCancel = document.getElementById('del-all-cancel');
    if (delAllCancel) {
      delAllCancel.onclick = () => {
        state.confirmDeleteAllProjects = false;
        renderProjects(main);
      };
    }
    const delAllConfirm = document.getElementById('del-all-confirm');
    if (delAllConfirm) {
      delAllConfirm.onclick = async () => {
        try {
          const res = await apiRequest('/api/projects?confirm=true', { method: 'DELETE' });
          state.confirmDeleteAllProjects = false;
          state.activeProjectId = null;
          await loadProjects();
          await loadActiveProject();
          notify(`Deleted ${res.deletedCount || 0} project(s).`, 'success');
          render();
        } catch (err) {
          notify(err.message, 'error');
        }
      };
    }

    const searchEl = document.getElementById('proj-search');
    searchEl.oninput = (e) => {
      state.projectSearch = e.target.value;
      renderProjects(main);
      const next = document.getElementById('proj-search');
      next.focus();
      next.setSelectionRange(next.value.length, next.value.length);
    };

    main.querySelectorAll('.proj-open').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        state.activeProjectId = btn.dataset.id;
        state.validationReport = null;
        await loadActiveProject();
        state.tab = 'explorer';
        render();
      };
    });
    main.querySelectorAll('.proj-compile').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        compileProject(btn.dataset.id);
      };
    });
    main.querySelectorAll('.proj-edit').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const proj = state.projects.find((p) => p.id === btn.dataset.id);
        openEditProjectModal(proj);
      };
    });
    main.querySelectorAll('.proj-dup').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        try {
          const res = await apiRequest(`/api/projects/${encodeURIComponent(btn.dataset.id)}/duplicate`, {
            method: 'POST',
            body: JSON.stringify({}),
          });
          await loadProjects();
          if (res.project && res.project.id) state.activeProjectId = res.project.id;
          await loadActiveProject();
          notify(`Duplicated as "${res.project ? res.project.name : ''}".`, 'success');
          render();
        } catch (err) {
          notify(err.message, 'error');
        }
      };
    });
    main.querySelectorAll('.proj-del').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        state.confirmDeleteProjectId = btn.dataset.id;
        renderProjects(main);
      };
    });
    main.querySelectorAll('.proj-del-confirm').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        try {
          await apiRequest(`/api/projects/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
          state.confirmDeleteProjectId = null;
          await loadProjects();
          await loadActiveProject();
          notify(`Deleted project "${btn.dataset.id}".`, 'success');
          render();
        } catch (err) {
          notify(err.message, 'error');
        }
      };
    });
    main.querySelectorAll('.proj-row').forEach((row) => {
      row.onclick = async () => {
        state.activeProjectId = row.dataset.id;
        await loadActiveProject();
        render();
      };
    });
  }

  function treeMatches(node, q) {
    if (!q) return true;
    if (
      node.Name.toLowerCase().includes(q) ||
      node.ClassName.toLowerCase().includes(q) ||
      (node.filename || '').toLowerCase().includes(q)
    ) {
      return true;
    }
    return (node.children || []).some((c) => treeMatches(c, q));
  }

  function renderTreeNode(node, depth, q) {
    if (!treeMatches(node, q)) return '';
    const hasChildren = node.children && node.children.length > 0;
    const isExpanded = q ? true : state.expandedNodes.has(node.id);
    const selectableId = node.isService ? node.sourceObjectId || null : node.id;
    const isSelected = Boolean(selectableId && selectableId === state.selectedObjectId);
    const color = CLASS_COLORS[node.ClassName] || '#64748b';
    const chev = hasChildren ? (isExpanded ? '▾' : '▸') : '';

    let html = `
      <div class="tree-row${selectableId ? ' selectable' : ''}${isSelected ? ' active' : ''}"
           style="padding-left:${8 + depth * 14}px"
           data-node-id="${esc(node.id)}"
           data-selectable-id="${esc(selectableId || '')}"
           data-has-children="${hasChildren ? '1' : '0'}">
        <button type="button" class="tree-chevron" data-toggle="${esc(node.id)}" aria-label="Toggle">${chev}</button>
        <span class="tree-dot" style="background:${color};"></span>
        <span class="truncate" style="font-weight:500;">${esc(node.Name)}</span>
        ${
          node.isService && hasChildren
            ? `<span class="tree-count">${node.children.length}</span>`
            : !node.isService
              ? `<span class="tree-class-tag">${esc(node.ClassName)}</span>`
              : ''
        }
      </div>
    `;

    if (hasChildren && isExpanded) {
      for (const child of node.children) {
        html += renderTreeNode(child, depth + 1, q);
      }
    }
    return html;
  }

  function renderExplorer(main) {
    if (!state.activeProjectId) {
      main.innerHTML = '<div class="empty-state"><h3>No project selected</h3><p>Create or select a project in Projects to inspect its hierarchy.</p></div>';
      return;
    }

    const q = state.treeSearch.trim().toLowerCase();
    const treeHtml = state.tree
      ? state.tree.children.map((svc) => renderTreeNode(svc, 0, q)).join('')
      : '';

    const selected = state.objects.find((o) => o.id === state.selectedObjectId) || null;
    const isScript = selected ? SCRIPT_CLASSES.has(selected.ClassName) : false;
    if (!isScript && state.inspectorTab === 'source') state.inspectorTab = 'properties';

    let inspectorHtml = '';
    if (!selected) {
      inspectorHtml = `
        <div class="empty-state" style="margin:auto;">
          <h3>Select an object in the Explorer</h3>
          <p>Inspect and edit Properties, Attributes, Tags, Object References, Luau Source code, and live .rbxlx XML.</p>
          <button type="button" class="btn btn-secondary" id="empty-add-obj" style="margin-top:14px;">Add Object</button>
        </div>
      `;
    } else {
      let bodyHtml = '';
      if (state.inspectorTab === 'properties') {
        bodyHtml = `
          <div style="max-width:780px;display:flex;flex-direction:column;gap:14px;">
            <div class="field-row">
              <div class="field">
                <label for="ed-name">Name</label>
                <input id="ed-name" class="input" value="${esc(selected.Name)}" />
              </div>
              <div class="field">
                <label for="ed-parent">Parent (Service, ID, Name, or Path)</label>
                <input id="ed-parent" class="input mono" value="${esc(selected.Parent || '')}" />
              </div>
            </div>
            <div class="field">
              <label for="ed-tags">CollectionService Tags (comma-separated)</label>
              <input id="ed-tags" class="input mono" value="${esc((selected.Tags || []).join(', '))}" placeholder="Collectible, Checkpoint" />
            </div>
            <div class="field">
              <label for="ed-props">Properties (JSON)</label>
              <textarea id="ed-props" class="textarea mono" rows="10" spellcheck="false">${esc(JSON.stringify(selected.Properties || {}, null, 2))}</textarea>
            </div>
            <div class="field-row">
              <div class="field">
                <label for="ed-attrs">Attributes (JSON)</label>
                <textarea id="ed-attrs" class="textarea mono" rows="5" spellcheck="false">${esc(JSON.stringify(selected.Attributes || {}, null, 2))}</textarea>
              </div>
              <div class="field">
                <label for="ed-refs">Object References (JSON)</label>
                <textarea id="ed-refs" class="textarea mono" rows="5" spellcheck="false">${esc(JSON.stringify(selected.ObjectReferences || {}, null, 2))}</textarea>
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;">
              <button type="button" class="btn btn-primary" id="save-props-btn">Save Properties</button>
            </div>
          </div>
        `;
      } else if (state.inspectorTab === 'source') {
        bodyHtml = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <span class="muted" style="font-size:12px;">Stored verbatim inside <code class="mono state-info">&lt;ProtectedString name="Source"&gt;</code>. Never executed on the server.</span>
            <div class="actions-inline">
              <button type="button" class="btn btn-ghost btn-xs" id="copy-source-btn">Copy</button>
              <button type="button" class="btn btn-primary btn-xs" id="save-source-btn">Save Source</button>
            </div>
          </div>
          <textarea id="ed-source" class="code-editor lua" spellcheck="false">${esc(selected.Source || '')}</textarea>
        `;
      } else if (state.inspectorTab === 'json') {
        bodyHtml = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <span class="muted" style="font-size:12px;">Complete persisted JSON object definition.</span>
            <div class="actions-inline">
              <button type="button" class="btn btn-ghost btn-xs" id="copy-json-btn">Copy</button>
              <button type="button" class="btn btn-primary btn-xs" id="save-json-btn">Apply JSON</button>
            </div>
          </div>
          <textarea id="ed-raw-json" class="code-editor" spellcheck="false">${esc(JSON.stringify(selected, null, 2))}</textarea>
        `;
      } else {
        bodyHtml = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <span class="muted" style="font-size:12px;">Live Roblox Studio XML v4 snippet generated by the compiler.</span>
            <button type="button" class="btn btn-ghost btn-xs" id="copy-xml-btn">Copy XML</button>
          </div>
          <pre class="code-block" style="flex:1;">${esc(state.selectedObjectXml || '<!-- Loading XML preview... -->')}</pre>
        `;
      }

      const deleteControls = state.confirmDeleteObject
        ? `
          <button type="button" class="btn btn-danger btn-xs" id="del-obj-one">Delete Only</button>
          <button type="button" class="btn btn-danger-outline btn-xs" id="del-obj-cascade">Cascade</button>
          <button type="button" class="btn btn-ghost btn-xs" id="del-obj-cancel">Cancel</button>
        `
        : `<button type="button" class="btn btn-ghost btn-xs" id="del-obj-start">Delete</button>`;

      inspectorHtml = `
        <div class="inspector-header">
          <div>
            <div class="inspector-title">
              <span class="tree-dot" style="background:${CLASS_COLORS[selected.ClassName] || '#64748b'};"></span>
              <h2>${esc(selected.Name)}</h2>
              <span class="mono subtle" style="font-size:12px;">${esc(selected.ClassName)}</span>
            </div>
            <div class="meta-line mono">
              <span>${esc(selected.filename)}</span>
              <span aria-hidden="true">·</span>
              <span>Parent: ${esc(selected.Parent || 'DataModel')}</span>
            </div>
          </div>
          <div class="actions-inline">${deleteControls}</div>
        </div>
        <div class="inspector-tabs">
          <div class="tab-group">
            <button type="button" class="subtab${state.inspectorTab === 'properties' ? ' active' : ''}" data-itab="properties">Properties</button>
            ${isScript ? `<button type="button" class="subtab${state.inspectorTab === 'source' ? ' active' : ''}" data-itab="source">Luau Source</button>` : ''}
            <button type="button" class="subtab${state.inspectorTab === 'json' ? ' active' : ''}" data-itab="json">Raw JSON</button>
            <button type="button" class="subtab${state.inspectorTab === 'xml' ? ' active' : ''}" data-itab="xml">XML Preview</button>
          </div>
          <span class="mono subtle truncate hide-sm" style="font-size:11px;max-width:220px;">${esc(selected.id)}</span>
        </div>
        <div class="inspector-body">${bodyHtml}</div>
      `;
    }

    main.innerHTML = `
      <div class="explorer-layout">
        <aside class="explorer-sidebar">
          <div class="explorer-sidebar-head">
            <div class="explorer-sidebar-title">
              <span>Explorer</span>
              <span class="mono subtle tabular" style="font-weight:400;">${state.objects.length}</span>
            </div>
            <div class="actions-inline">
              <button type="button" class="btn btn-ghost btn-xs" id="tree-expand">Expand</button>
              <button type="button" class="btn btn-ghost btn-xs" id="tree-collapse">Collapse</button>
              ${
                state.objects.length > 0
                  ? state.confirmClearObjects
                    ? `<button type="button" class="btn btn-danger btn-xs" id="tree-clear-confirm">Confirm</button><button type="button" class="btn btn-ghost btn-xs" id="tree-clear-cancel">Cancel</button>`
                    : `<button type="button" class="btn btn-ghost btn-xs danger-text" id="tree-clear-start">Clear All</button>`
                  : ''
              }
              <button type="button" class="btn btn-primary btn-xs" id="tree-add">Add</button>
            </div>
          </div>
          <div class="explorer-filter">
            <input id="tree-search" placeholder="Filter hierarchy..." value="${esc(state.treeSearch)}" />
          </div>
          <div class="tree-scroll">${treeHtml}</div>
        </aside>
        <section class="explorer-inspector">${inspectorHtml}</section>
      </div>
    `;

    document.getElementById('tree-add').onclick = openNewObjectModal;
    const emptyAdd = document.getElementById('empty-add-obj');
    if (emptyAdd) emptyAdd.onclick = openNewObjectModal;

    const clearStart = document.getElementById('tree-clear-start');
    if (clearStart) {
      clearStart.onclick = () => {
        state.confirmClearObjects = true;
        renderExplorer(main);
      };
    }
    const clearCancel = document.getElementById('tree-clear-cancel');
    if (clearCancel) {
      clearCancel.onclick = () => {
        state.confirmClearObjects = false;
        renderExplorer(main);
      };
    }
    const clearConfirm = document.getElementById('tree-clear-confirm');
    if (clearConfirm) {
      clearConfirm.onclick = async () => {
        try {
          const res = await apiRequest(`/api/projects/${encodeURIComponent(state.activeProjectId)}/objects`, {
            method: 'DELETE',
          });
          state.confirmClearObjects = false;
          state.selectedObjectId = null;
          state.selectedObjectXml = '';
          await loadProjects();
          await loadActiveProject();
          notify(`Cleared ${res.deletedCount || 0} object(s).`, 'success');
          render();
        } catch (err) {
          notify(err.message, 'error');
        }
      };
    }

    document.getElementById('tree-expand').onclick = () => {
      if (!state.tree) return;
      const walk = (n) => {
        if (n.children && n.children.length) {
          state.expandedNodes.add(n.id);
          n.children.forEach(walk);
        }
      };
      state.tree.children.forEach(walk);
      renderExplorer(main);
    };
    document.getElementById('tree-collapse').onclick = () => {
      state.expandedNodes = new Set(['service_Workspace']);
      renderExplorer(main);
    };

    const ts = document.getElementById('tree-search');
    ts.oninput = (e) => {
      state.treeSearch = e.target.value;
      renderExplorer(main);
      const next = document.getElementById('tree-search');
      next.focus();
      next.setSelectionRange(next.value.length, next.value.length);
    };

    main.querySelectorAll('[data-toggle]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const id = btn.dataset.toggle;
        if (state.expandedNodes.has(id)) state.expandedNodes.delete(id);
        else state.expandedNodes.add(id);
        renderExplorer(main);
      };
    });
    main.querySelectorAll('.tree-row').forEach((row) => {
      row.onclick = async () => {
        const selId = row.dataset.selectableId;
        if (selId) {
          state.selectedObjectId = selId;
          state.confirmDeleteObject = false;
          await loadSelectedXml();
          renderExplorer(main);
        } else if (row.dataset.hasChildren === '1') {
          const nid = row.dataset.nodeId;
          if (state.expandedNodes.has(nid)) state.expandedNodes.delete(nid);
          else state.expandedNodes.add(nid);
          renderExplorer(main);
        }
      };
    });

    main.querySelectorAll('[data-itab]').forEach((btn) => {
      btn.onclick = () => {
        state.inspectorTab = btn.dataset.itab;
        renderExplorer(main);
      };
    });

    if (selected) {
      const delStart = document.getElementById('del-obj-start');
      if (delStart) {
        delStart.onclick = () => {
          state.confirmDeleteObject = true;
          renderExplorer(main);
        };
      }
      const delCancel = document.getElementById('del-obj-cancel');
      if (delCancel) {
        delCancel.onclick = () => {
          state.confirmDeleteObject = false;
          renderExplorer(main);
        };
      }
      const doDelete = async (cascade) => {
        try {
          await apiRequest(
            `/api/projects/${encodeURIComponent(state.activeProjectId)}/objects/${encodeURIComponent(selected.id)}?cascade=${cascade}`,
            { method: 'DELETE' }
          );
          state.selectedObjectId = null;
          state.confirmDeleteObject = false;
          await loadProjects();
          await loadActiveProject();
          notify('Object removed from project.', 'success');
          render();
        } catch (err) {
          notify(err.message, 'error');
        }
      };
      const delOne = document.getElementById('del-obj-one');
      if (delOne) delOne.onclick = () => doDelete(false);
      const delCas = document.getElementById('del-obj-cascade');
      if (delCas) delCas.onclick = () => doDelete(true);

      const saveProps = document.getElementById('save-props-btn');
      if (saveProps) {
        saveProps.onclick = async () => {
          try {
            const updates = {
              Name: document.getElementById('ed-name').value.trim() || selected.Name,
              Parent: document.getElementById('ed-parent').value.trim() || null,
              Tags: document
                .getElementById('ed-tags')
                .value.split(',')
                .map((t) => t.trim())
                .filter(Boolean),
              Properties: JSON.parse(document.getElementById('ed-props').value || '{}'),
              Attributes: JSON.parse(document.getElementById('ed-attrs').value || '{}'),
              ObjectReferences: JSON.parse(document.getElementById('ed-refs').value || '{}'),
            };
            await apiRequest(
              `/api/projects/${encodeURIComponent(state.activeProjectId)}/objects/${encodeURIComponent(selected.id)}`,
              { method: 'PUT', body: JSON.stringify({ updates }) }
            );
            await loadProjects();
            await loadActiveProject();
            notify(`Saved ${updates.Name}.`, 'success');
            render();
          } catch (err) {
            notify(err.message, 'error');
          }
        };
      }

      const saveSrc = document.getElementById('save-source-btn');
      if (saveSrc) {
        saveSrc.onclick = async () => {
          try {
            const src = document.getElementById('ed-source').value;
            await apiRequest(
              `/api/projects/${encodeURIComponent(state.activeProjectId)}/objects/${encodeURIComponent(selected.id)}`,
              { method: 'PUT', body: JSON.stringify({ updates: { Source: src } }) }
            );
            await loadActiveProject();
            notify(`Saved Luau source for ${selected.Name}.`, 'success');
          } catch (err) {
            notify(err.message, 'error');
          }
        };
      }

      const saveJson = document.getElementById('save-json-btn');
      if (saveJson) {
        saveJson.onclick = async () => {
          try {
            const parsed = JSON.parse(document.getElementById('ed-raw-json').value);
            await apiRequest(
              `/api/projects/${encodeURIComponent(state.activeProjectId)}/objects/${encodeURIComponent(selected.id)}`,
              { method: 'PUT', body: JSON.stringify({ updates: parsed }) }
            );
            await loadProjects();
            await loadActiveProject();
            notify(`Updated ${selected.Name}.`, 'success');
            render();
          } catch (err) {
            notify(err.message, 'error');
          }
        };
      }

      const copySrc = document.getElementById('copy-source-btn');
      if (copySrc) copySrc.onclick = () => copyText(document.getElementById('ed-source').value, 'Source');
      const copyJson = document.getElementById('copy-json-btn');
      if (copyJson) copyJson.onclick = () => copyText(document.getElementById('ed-raw-json').value, 'JSON');
      const copyXml = document.getElementById('copy-xml-btn');
      if (copyXml) copyXml.onclick = () => copyText(state.selectedObjectXml, 'XML');
    }
  }

  function renderValidation(main) {
    if (!state.activeProjectId) {
      main.innerHTML = '<div class="empty-state"><h3>No project selected</h3><p>Select a project to run validation checks.</p></div>';
      return;
    }

    const r = state.validationReport;
    main.innerHTML = `
      <div class="container">
        <div class="page-header">
          <div>
            <h1>Validation</h1>
            <p class="page-subtitle">Checks classes, property types, parent links, circular chains, duplicate IDs, object references, and Roblox hierarchy rules.</p>
          </div>
          <button type="button" class="btn btn-primary" id="run-validate-btn">Run Validation</button>
        </div>

        ${
          !r
            ? '<div class="table-wrap"><div class="empty-state"><h3>No validation report loaded</h3><p>Click Run Validation to inspect your project before compiling.</p></div></div>'
            : `
              <div class="kpi-strip">
                <div class="kpi-cell"><div class="kpi-label">Status</div><div class="kpi-value ${r.valid ? 'state-ok' : 'state-err'}" style="font-size:18px;font-family:var(--font-display);">${r.valid ? 'Passed' : 'Failed'}</div></div>
                <div class="kpi-cell"><div class="kpi-label">Errors</div><div class="kpi-value state-err">${r.errorCount}</div></div>
                <div class="kpi-cell"><div class="kpi-label">Warnings</div><div class="kpi-value state-warn">${r.warningCount}</div></div>
                <div class="kpi-cell"><div class="kpi-label">Notes</div><div class="kpi-value state-info">${r.infoCount}</div></div>
              </div>
              <p class="muted" style="margin-top:14px;font-size:13px;">${esc(r.summary)}</p>
              <div class="table-wrap">
                ${
                  r.issues.length === 0
                    ? '<div class="empty-state"><h3 class="state-ok">Every object passed all checks</h3><p>Ready to compile into a Roblox Studio .rbxlx file.</p></div>'
                    : `<table class="data-table">
                        <thead><tr><th>Severity</th><th>Object</th><th>Issue &amp; Suggestion</th></tr></thead>
                        <tbody>
                          ${r.issues
                            .map((issue) => {
                              const sevCls =
                                issue.severity === 'error' ? 'state-err' : issue.severity === 'warning' ? 'state-warn' : 'state-info';
                              const objLink = issue.objectId
                                ? `<button type="button" class="jump-obj" data-id="${esc(issue.objectId)}" style="background:none;border:0;padding:0;color:var(--sky);font-weight:500;font-size:12.5px;cursor:pointer;">${esc(issue.objectName || issue.objectId)}</button>`
                                : `<span>${esc(issue.objectName || 'Project')}</span>`;
                              return `
                                <tr>
                                  <td class="${sevCls}" style="font-weight:600;text-transform:capitalize;white-space:nowrap;">${esc(issue.severity)}</td>
                                  <td style="white-space:nowrap;">
                                    ${objLink}
                                    <div class="mono subtle" style="font-size:11px;">${esc(issue.category)}${issue.property ? ` · ${esc(issue.property)}` : ''}</div>
                                  </td>
                                  <td>
                                    <div style="font-size:12.5px;">${esc(issue.message)}</div>
                                    ${issue.suggestion ? `<div class="muted" style="font-size:12px;margin-top:3px;">${esc(issue.suggestion)}</div>` : ''}
                                  </td>
                                </tr>
                              `;
                            })
                            .join('')}
                        </tbody>
                      </table>`
                }
              </div>
            `
        }
      </div>
    `;

    document.getElementById('run-validate-btn').onclick = async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Validating...';
      try {
        state.validationReport = await apiRequest(
          `/api/projects/${encodeURIComponent(state.activeProjectId)}/validate`,
          { method: 'POST' }
        );
        await loadProjects();
        notify(state.validationReport.summary, state.validationReport.valid ? 'success' : 'error');
        renderValidation(main);
      } catch (err) {
        notify(err.message, 'error');
        e.target.disabled = false;
        e.target.textContent = 'Run Validation';
      }
    };

    main.querySelectorAll('.jump-obj').forEach((btn) => {
      btn.onclick = async () => {
        state.selectedObjectId = btn.dataset.id;
        await loadSelectedXml();
        state.tab = 'explorer';
        render();
      };
    });
  }

  function renderBuilds(main) {
    if (!state.activeProjectId) {
      main.innerHTML = '<div class="empty-state"><h3>No project selected</h3><p>Select a project to manage compiled builds and assets.</p></div>';
      return;
    }

    const builds = (state.projectDetail && state.projectDetail.builds) || [];
    main.innerHTML = `
      <div class="container" style="display:flex;flex-direction:column;gap:36px;">
        <section>
          <div class="page-header">
            <div>
              <h1>Builds &amp; Assets</h1>
              <p class="page-subtitle">Download genuine Roblox Studio XML (.rbxlx) builds and manage project asset references.</p>
            </div>
            <form id="compile-custom-form" class="actions-inline">
              <input id="custom-out-name" class="input mono" style="width:210px;" placeholder="MyPlace.rbxlx (optional)" />
              <button type="submit" class="btn btn-primary">Compile .rbxlx</button>
            </form>
          </div>

          <div class="table-wrap">
            ${
              builds.length === 0
                ? '<div class="empty-state"><p>No compiled builds yet. Click Compile .rbxlx to generate a downloadable Roblox place file.</p></div>'
                : `<table class="data-table">
                    <thead>
                      <tr>
                        <th>File</th>
                        <th class="text-right">Size</th>
                        <th class="text-right">XML Items</th>
                        <th>SHA-256</th>
                        <th>Compiled</th>
                        <th class="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${builds
                        .map(
                          (b) => `
                        <tr>
                          <td class="mono" style="font-size:12px;font-weight:500;">${esc(b.filename)}</td>
                          <td class="text-right mono muted tabular" style="font-size:12px;">${formatBytes(b.sizeBytes)}</td>
                          <td class="text-right mono muted tabular" style="font-size:12px;">${b.totalItems}</td>
                          <td class="mono subtle" style="font-size:11px;">${esc(b.sha256.slice(0, 14))}...</td>
                          <td class="muted tabular" style="font-size:12px;white-space:nowrap;">${formatRelative(b.createdAt)}</td>
                          <td class="text-right" style="white-space:nowrap;">
                            <div class="actions-inline">
                              <button type="button" class="btn btn-secondary btn-xs preview-build-btn" data-file="${esc(b.filename)}">Inspect XML</button>
                              <button type="button" class="btn btn-ghost btn-xs copy-build-url" data-url="${esc(b.downloadUrl)}">Copy URL</button>
                              <a class="btn btn-primary btn-xs" href="/downloads/${encodeURIComponent(state.activeProjectId)}/${encodeURIComponent(b.filename)}" download="${esc(b.filename)}">Download</a>
                              ${
                                state.confirmDeleteBuild === b.filename
                                  ? `<button type="button" class="btn btn-danger btn-xs del-build-confirm" data-file="${esc(b.filename)}">Confirm</button>`
                                  : `<button type="button" class="btn btn-ghost btn-xs del-build-btn danger-text" data-file="${esc(b.filename)}">Delete</button>`
                              }
                            </div>
                          </td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>`
            }
          </div>
        </section>

        <section>
          <h2 style="font-size:18px;font-weight:600;">Asset References</h2>
          <p class="page-subtitle">Track Roblox meshes, audio, images, decals, and animations used across this project.</p>

          <form id="add-asset-form" class="asset-form">
            <input id="as-name" class="input input-canvas" required placeholder="Asset name (e.g. Coin Chime)" />
            <select id="as-type" class="select input-canvas">
              ${state.assetTypes.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}
            </select>
            <input id="as-id" class="input input-canvas mono" placeholder="Asset ID or rbxassetid://..." />
            <input id="as-desc" class="input input-canvas" placeholder="Notes (optional)" />
            <button type="submit" class="btn btn-secondary">Add Asset</button>
          </form>

          <div class="table-wrap">
            ${
              state.assets.length === 0
                ? '<div class="empty-state"><p>No asset references registered yet.</p></div>'
                : `<table class="data-table">
                    <thead><tr><th>Name</th><th>Type</th><th>URI</th><th>Notes</th><th class="text-right">Action</th></tr></thead>
                    <tbody>
                      ${state.assets
                        .map(
                          (a) => `
                        <tr>
                          <td style="font-weight:500;">${esc(a.name)}</td>
                          <td class="muted" style="text-transform:capitalize;">${esc(a.asset_type)}</td>
                          <td class="mono state-info" style="font-size:12px;">${esc(a.url || '—')}</td>
                          <td class="muted" style="font-size:12px;">${esc(a.description || '—')}</td>
                          <td class="text-right"><button type="button" class="btn btn-ghost btn-xs del-asset-btn" data-id="${esc(a.id)}">Remove</button></td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>`
            }
          </div>
        </section>
      </div>
    `;

    document.getElementById('compile-custom-form').onsubmit = (e) => {
      e.preventDefault();
      compileProject(state.activeProjectId, document.getElementById('custom-out-name').value.trim());
    };

    document.getElementById('add-asset-form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiRequest(`/api/projects/${encodeURIComponent(state.activeProjectId)}/assets`, {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('as-name').value.trim(),
            asset_type: document.getElementById('as-type').value,
            asset_id: document.getElementById('as-id').value.trim() || undefined,
            description: document.getElementById('as-desc').value.trim() || undefined,
          }),
        });
        await loadProjects();
        await loadActiveProject();
        notify('Asset reference added.', 'success');
        renderBuilds(main);
      } catch (err) {
        notify(err.message, 'error');
      }
    };

    main.querySelectorAll('.del-asset-btn').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await apiRequest(
            `/api/projects/${encodeURIComponent(state.activeProjectId)}/assets/${encodeURIComponent(btn.dataset.id)}`,
            { method: 'DELETE' }
          );
          await loadActiveProject();
          notify('Asset reference removed.', 'success');
          renderBuilds(main);
        } catch (err) {
          notify(err.message, 'error');
        }
      };
    });

    main.querySelectorAll('.copy-build-url').forEach((btn) => {
      btn.onclick = () => copyText(btn.dataset.url, 'Download URL');
    });

    main.querySelectorAll('.del-build-btn').forEach((btn) => {
      btn.onclick = () => {
        state.confirmDeleteBuild = btn.dataset.file;
        renderBuilds(main);
      };
    });

    main.querySelectorAll('.del-build-confirm').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await apiRequest(
            `/api/projects/${encodeURIComponent(state.activeProjectId)}/builds/${encodeURIComponent(btn.dataset.file)}`,
            { method: 'DELETE' }
          );
          state.confirmDeleteBuild = null;
          await loadProjects();
          await loadActiveProject();
          notify(`Deleted build "${btn.dataset.file}".`, 'success');
          renderBuilds(main);
        } catch (err) {
          notify(err.message, 'error');
        }
      };
    });

    main.querySelectorAll('.preview-build-btn').forEach((btn) => {
      btn.onclick = async () => {
        try {
          const data = await apiRequest(
            `/api/projects/${encodeURIComponent(state.activeProjectId)}/builds/${encodeURIComponent(btn.dataset.file)}/preview`
          );
          openModal(
            `
            <div class="modal-head">
              <div>
                <h2 class="mono" style="font-size:15px;">${esc(data.filename)}</h2>
                ${data.truncated ? '<p class="state-warn" style="font-size:11.5px;margin-top:4px;">Preview truncated to 1 MB. Download for full file.</p>' : ''}
              </div>
              <div class="actions-inline">
                <button type="button" class="btn btn-secondary btn-xs" id="copy-preview-xml">Copy</button>
                <button type="button" class="btn btn-ghost btn-xs" id="modal-close">Close</button>
              </div>
            </div>
            <pre class="code-block" style="max-height:68vh;">${esc(data.xml)}</pre>
          `,
            true
          );
          document.getElementById('modal-close').onclick = closeModal;
          document.getElementById('copy-preview-xml').onclick = () => copyText(data.xml, 'XML');
        } catch (err) {
          notify(err.message, 'error');
        }
      };
    });
  }

  function loadToolTemplate(name) {
    const pid = state.activeProjectId || 'obby-starter-arena';
    const map = {
      mcp_docs_get: {},
      storage_status: {},
      project_list: {},
      project_create: { project_name: 'My New Game', project_id: 'my-new-game' },
      project_update: { project_id: pid, project_name: 'Renamed Game', description: 'Updated description' },
      project_duplicate: { project_id: pid, new_name: 'Cloned Project' },
      project_status: { project_id: pid },
      project_tree: { project_id: pid },
      project_validate: { project_id: pid },
      project_validate_xml: { xml_content: '<roblox version="4"><Item class="StarterGui" referent="RBX1"><Properties><string name="Name">StarterGui</string><token name="ScreenOrientation">2</token></Properties></Item></roblox>' },
      project_fix_xml_tokens: { xml_content: '<roblox version="4"><Item class="StarterGui" referent="RBX1"><Properties><string name="Name">StarterGui</string><string name="ScreenOrientation">LandscapeSensor</string></Properties></Item></roblox>' },
      project_import_xml: {
        project_name: 'Imported Place',
        source_filename: 'place.rbxlx',
        auto_fix_tokens: false,
        xml_content: '<roblox version="4"><Item class="Part" referent="RBX1"><Properties><string name="Name">ImportedPart</string><bool name="Anchored">true</bool></Properties></Item></roblox>',
      },
      project_compile: { project_id: pid, output_filename: `${pid}.rbxlx` },
      project_download: { project_id: pid },
      build_delete: { project_id: pid, filename: `${pid}.rbxlx` },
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
      object_update: { project_id: pid, filename: 'Baseplate.part', updates: { Properties: { Material: 'Slate' } } },
      object_delete: { project_id: pid, filename: 'Beacon.part' },
      objects_clear: { project_id: pid },
      asset_list: { project_id: pid },
      asset_add: { project_id: pid, name: 'Victory Chime', asset_type: 'audio', asset_id: '138081509' },
      asset_delete: { project_id: pid, asset_id: 'replace-with-asset-id' },
      project_delete: { project_id: 'replace-with-id' },
      projects_delete_all: { confirm: false },
    };
    state.rpcTool = name;
    state.rpcArgs = JSON.stringify(map[name] || { project_id: pid }, null, 2);
  }

  async function renderDocs(main) {
    if (!state.docs) {
      main.innerHTML = '<div class="container"><p class="muted">Loading MCP documentation...</p></div>';
      await loadDocs();
    }
    const docs = state.docs;
    if (!docs) return;

    const nav = [
      ['overview', 'Overview & Workflow'],
      ['tools', `MCP Tools (${docs.sections.tools.length})`],
      ['naming', 'Files & Classes'],
      ['datatypes', 'Data Types'],
      ['recipes', 'Object Recipes'],
      ['example', 'Full Game Example'],
      ['console', 'Live Tool Console'],
    ];

    let content = '';
    if (state.docSection === 'overview') {
      content = `
        <div>
          <h1 style="font-size:24px;font-weight:600;">${esc(docs.title)}</h1>
          <p class="page-subtitle" style="margin-top:8px;">${esc(docs.important_instruction_for_ai)}</p>
        </div>
        <div class="table-wrap" style="margin-top:0;">
          <table class="data-table">
            <thead><tr><th>Endpoint</th><th>URL / Command</th><th class="text-right">Copy</th></tr></thead>
            <tbody>
              ${Object.entries(docs.endpoints)
                .map(
                  ([k, v]) => `
                <tr>
                  <td class="mono muted">${esc(k)}</td>
                  <td class="mono state-info">${esc(v)}</td>
                  <td class="text-right"><button type="button" class="btn btn-ghost btn-xs copy-any" data-text="${esc(v)}" data-label="${esc(k)}">Copy</button></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div>
          <h2 style="font-size:16px;font-weight:600;margin-bottom:10px;">Required AI Workflow</h2>
          <ol class="workflow-list">
            ${docs.workflow
              .map(
                (s) => `<li><span class="step-num">0${s.step}.</span><div><div style="font-weight:500;">${esc(s.name)}</div><div class="muted" style="font-size:12.5px;margin-top:2px;">${esc(s.action)}</div></div></li>`
              )
              .join('')}
          </ol>
        </div>
        <div class="table-wrap" style="margin-top:0;">
          <table class="data-table">
            <thead><tr><th>Error Code</th><th>Cause</th><th>Fix</th></tr></thead>
            <tbody>
              ${docs.sections.errors
                .map(
                  (e) => `<tr><td class="mono state-err">${esc(e.code)}</td><td class="muted">${esc(e.cause)}</td><td>${esc(e.fix)}</td></tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (state.docSection === 'tools') {
      content = `
        <h1 style="font-size:24px;font-weight:600;">MCP Tools Reference</h1>
        ${docs.sections.tools
          .map(
            (t) => `
          <div class="doc-card">
            <div class="doc-card-head">
              <h2 class="mono state-info" style="font-size:14px;">${esc(t.name)}</h2>
              <button type="button" class="btn btn-secondary btn-xs try-tool-btn" data-tool="${esc(t.name)}">Try in Console</button>
            </div>
            <p class="muted" style="font-size:12.5px;margin-bottom:10px;">${esc(t.description)}</p>
            <pre class="code-block neutral">${esc(JSON.stringify(t.inputSchema, null, 2))}</pre>
          </div>`
          )
          .join('')}
      `;
    } else if (state.docSection === 'naming') {
      content = `
        <div>
          <h1 style="font-size:24px;font-weight:600;">Object Files &amp; Dynamic Classes</h1>
          <p class="page-subtitle" style="margin-top:8px;">${esc(docs.sections.naming_conventions.rule)} ${esc(docs.sections.naming_conventions.dynamic_extension_support)}</p>
        </div>
        <div class="table-wrap" style="margin-top:0;">
          <table class="data-table">
            <thead><tr><th>Filename</th><th>ClassName</th><th>Role</th></tr></thead>
            <tbody>
              ${docs.sections.naming_conventions.examples
                .map((ex) => `<tr><td class="mono state-info">${esc(ex.filename)}</td><td class="mono">${esc(ex.className)}</td><td class="muted">${esc(ex.defaultRole)}</td></tr>`)
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="doc-card">
          <div class="doc-card-head"><h2 style="font-size:14px;">Object JSON Schema Template</h2></div>
          <pre class="code-block neutral">${esc(JSON.stringify(docs.sections.object_schema.template, null, 2))}</pre>
        </div>
      `;
    } else if (state.docSection === 'datatypes') {
      content = `
        <h1 style="font-size:24px;font-weight:600;">Property Data Types</h1>
        <div class="table-wrap" style="margin-top:0;">
          <table class="data-table">
            <thead><tr><th>Type</th><th>XML Element</th><th>Example</th><th>Notes</th></tr></thead>
            <tbody>
              ${docs.sections.data_types
                .map(
                  (dt) => `<tr><td style="font-weight:500;">${esc(dt.type)}</td><td class="mono state-info">${esc(dt.xmlTag)}</td><td class="mono state-ok">${esc(JSON.stringify(dt.example))}</td><td class="muted" style="font-size:12px;">${esc(dt.notes || '—')}</td></tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (state.docSection === 'recipes') {
      content = `
        <h1 style="font-size:24px;font-weight:600;">Object Construction Recipes</h1>
        ${Object.entries(docs.sections.recipes)
          .map(
            ([k, v]) => `
          <div class="doc-card">
            <div class="doc-card-head">
              <h2 style="font-size:14px;text-transform:capitalize;">${esc(k.replace(/_/g, ' '))}</h2>
              <button type="button" class="btn btn-ghost btn-xs copy-any" data-text="${esc(JSON.stringify(v, null, 2))}" data-label="${esc(k)}">Copy</button>
            </div>
            <pre class="code-block neutral">${esc(JSON.stringify(v, null, 2))}</pre>
          </div>`
          )
          .join('')}
      `;
    } else if (state.docSection === 'example') {
      const text = JSON.stringify(docs.sections.examples.complete_game_sequence, null, 2);
      content = `
        <div class="page-header">
          <div>
            <h1 style="font-size:24px;font-weight:600;">Complete Game Example</h1>
            <p class="page-subtitle">End-to-end sequence for creating, validating, compiling, and downloading a Coin Collector Arena place.</p>
          </div>
          <button type="button" class="btn btn-secondary copy-any" data-text="${esc(text)}" data-label="Example sequence">Copy Sequence</button>
        </div>
        <pre class="code-block neutral">${esc(text)}</pre>
      `;
    } else {
      content = `
        <div>
          <h1 style="font-size:24px;font-weight:600;">Live MCP Tool Console</h1>
          <p class="page-subtitle">Invokes <code class="mono state-info">POST /mcp</code> directly using JSON-RPC 2.0 <code class="mono state-info">tools/call</code>.</p>
        </div>
        <div class="console-grid">
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div class="field">
              <label for="rpc-tool">Tool Name</label>
              <select id="rpc-tool" class="select input-canvas mono">
                ${docs.sections.tools.map((t) => `<option value="${esc(t.name)}"${t.name === state.rpcTool ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="rpc-args">Arguments (JSON)</label>
              <textarea id="rpc-args" class="textarea input-canvas mono" rows="14" spellcheck="false">${esc(state.rpcArgs)}</textarea>
            </div>
            <button type="button" class="btn btn-primary" id="rpc-run-btn" style="align-self:flex-start;">Execute MCP Call</button>
          </div>
          <div class="field" style="min-height:360px;">
            <label>JSON-RPC 2.0 Response</label>
            <pre class="code-block neutral" style="flex:1;max-height:480px;color:#d1fae5;">${esc(state.rpcOutput || '// Response payload will appear here')}</pre>
          </div>
        </div>
      `;
    }

    main.innerHTML = `
      <div class="container container-wide">
        <div class="docs-layout">
          <aside class="docs-nav">
            ${nav
              .map(
                ([id, label]) =>
                  `<button type="button" class="docs-nav-btn${state.docSection === id ? ' active' : ''}" data-dsec="${id}">${esc(label)}</button>`
              )
              .join('')}
            <div class="docs-external">
              <a href="/mcp-docs" target="_blank" rel="noreferrer">/mcp-docs (HTML)</a>
              <a href="/mcp-docs.json" target="_blank" rel="noreferrer">/mcp-docs.json</a>
              <a href="/mcp-docs.md" target="_blank" rel="noreferrer">/mcp-docs.md</a>
            </div>
          </aside>
          <div class="docs-content">${content}</div>
        </div>
      </div>
    `;

    main.querySelectorAll('[data-dsec]').forEach((btn) => {
      btn.onclick = () => {
        state.docSection = btn.dataset.dsec;
        renderDocs(main);
      };
    });
    main.querySelectorAll('.copy-any').forEach((btn) => {
      btn.onclick = () => copyText(btn.dataset.text, btn.dataset.label);
    });
    main.querySelectorAll('.try-tool-btn').forEach((btn) => {
      btn.onclick = () => {
        loadToolTemplate(btn.dataset.tool);
        state.docSection = 'console';
        renderDocs(main);
      };
    });

    const rpcTool = document.getElementById('rpc-tool');
    if (rpcTool) {
      rpcTool.onchange = (e) => {
        loadToolTemplate(e.target.value);
        renderDocs(main);
      };
    }
    const rpcRun = document.getElementById('rpc-run-btn');
    if (rpcRun) {
      rpcRun.onclick = async () => {
        rpcRun.disabled = true;
        rpcRun.textContent = 'Running...';
        try {
          state.rpcArgs = document.getElementById('rpc-args').value;
          const args = JSON.parse(state.rpcArgs || '{}');
          const res = await apiRequest('/mcp', {
            method: 'POST',
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: Date.now(),
              method: 'tools/call',
              params: { name: state.rpcTool, arguments: args },
            }),
          });
          state.rpcOutput = JSON.stringify(res, null, 2);
          await loadProjects();
          await loadActiveProject();
        } catch (err) {
          state.rpcOutput = JSON.stringify({ error: err.message }, null, 2);
        }
        renderDocs(main);
      };
    }
  }

  function render() {
    updateChrome();
    const main = document.getElementById('main-content');
    if (state.tab === 'projects') renderProjects(main);
    else if (state.tab === 'explorer') renderExplorer(main);
    else if (state.tab === 'validation') renderValidation(main);
    else if (state.tab === 'builds') renderBuilds(main);
    else if (state.tab === 'docs') renderDocs(main);
  }

  function bindGlobal() {
    document.getElementById('brand-btn').onclick = () => {
      state.tab = 'projects';
      render();
    };
    document.querySelectorAll('.nav-link').forEach((btn) => {
      btn.onclick = () => {
        state.tab = btn.dataset.tab;
        render();
      };
    });
    document.getElementById('top-compile-btn').onclick = () => compileProject();
    document.getElementById('project-switcher').onchange = async (e) => {
      state.activeProjectId = e.target.value || null;
      state.validationReport = null;
      await loadActiveProject();
      render();
    };
  }

  async function init() {
    bindGlobal();
    try {
      const meta = await apiRequest('/api/meta');
      if (meta.assetTypes && meta.assetTypes.length) state.assetTypes = meta.assetTypes;
      if (meta.storage) state.storageStatus = meta.storage;
    } catch {
      // ignore meta fallback
    }
    await loadProjects();
    await loadActiveProject();
    render();
  }

  init();
})();

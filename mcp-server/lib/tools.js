'use strict';

const storage = require('./storage');
const { normalizeObject, flattenObjectWithChildren } = require('./parser');
const { validateProject } = require('./validator');
const { buildProjectTree, compileProjectToRbxlx, previewObjectXml } = require('./compiler');
const { ASSET_TYPES } = require('./constants');

function getBaseUrl(context = {}) {
  if (context.baseUrl) return String(context.baseUrl).replace(/\/+$/, '');
  if (process.env.APP_URL) return String(process.env.APP_URL).replace(/\/+$/, '');
  const port = process.env.PORT || 3000;
  return `http://localhost:${port}`;
}

function buildDownloadUrl(projectId, filename, context = {}) {
  return `${getBaseUrl(context)}/downloads/${encodeURIComponent(projectId)}/${encodeURIComponent(filename)}`;
}

/**
 * Full MCP Tool Registry with JSON Schema definitions and descriptions.
 */
const TOOL_DEFINITIONS = [
  {
    name: 'mcp_docs_get',
    description:
      'IMPORTANT: Read this FIRST before creating projects. Returns the complete RBXLX Maker MCP documentation including naming conventions, supported Roblox classes, property data type formats, hierarchy rules, and a full game example.',
    inputSchema: {
      type: 'object',
      properties: {
        section: {
          type: 'string',
          description: 'Optional section key (e.g. "tools", "data_types", "naming", "examples", "errors"). Omit for full documentation.',
        },
      },
    },
  },
  {
    name: 'project_create',
    description: 'Creates a new isolated Roblox Studio project ready to receive structured object files.',
    inputSchema: {
      type: 'object',
      required: ['project_name'],
      properties: {
        project_name: { type: 'string', description: 'Human-readable name for the Roblox project.' },
        project_id: { type: 'string', description: 'Optional unique slug ID (auto-generated if omitted).' },
        description: { type: 'string', description: 'Optional description of the game or place.' },
      },
    },
  },
  {
    name: 'project_list',
    description: 'Lists all stored Roblox projects with object counts and compilation status.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'project_delete',
    description: 'Permanently deletes a project and all its isolated objects, assets, and builds.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'ID of the project to delete.' },
      },
    },
  },
  {
    name: 'object_create',
    description:
      'Creates a Roblox Instance object from a structured filename (e.g. "Baseplate.part", "Sword.tool", "GameManager.script") and object_data JSON. Supports inline Children flattening and any Roblox ClassName dynamically.',
    inputSchema: {
      type: 'object',
      required: ['project_id', 'filename', 'object_data'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
        filename: {
          type: 'string',
          description: 'Filename whose extension identifies the Roblox ClassName (e.g. "Baseplate.part", "Door.part", "House.model", "HUD.screengui", "Main.script").',
        },
        object_data: {
          type: 'object',
          description: 'Structured definition containing Name, ClassName, Parent, Properties, Attributes, Tags, ObjectReferences, Source (for scripts), and optional Children.',
        },
      },
    },
  },
  {
    name: 'object_update',
    description:
      'Updates an existing object\'s properties, parent, source code, attributes, tags, or references without overwriting unrelated objects or fields.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
        object_id: { type: 'string', description: 'Object unique ID (or pass filename).' },
        filename: { type: 'string', description: 'Object filename or Name if object_id is omitted.' },
        updates: {
          type: 'object',
          description: 'Partial update fields (Properties are shallow-merged; Attributes are shallow-merged; Source, Parent, Name, Tags, ObjectReferences replace when provided).',
        },
        object_data: {
          type: 'object',
          description: 'Alias for updates.',
        },
      },
    },
  },
  {
    name: 'object_delete',
    description: 'Deletes an object from the project by object_id or filename. Set cascade=true to remove direct/nested descendants.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
        object_id: { type: 'string', description: 'Unique ID of the object to delete.' },
        filename: { type: 'string', description: 'Filename or Name of the object if object_id is omitted.' },
        cascade: { type: 'boolean', description: 'If true, also delete descendant objects parented under this object.' },
      },
    },
  },
  {
    name: 'object_get',
    description: 'Retrieves the complete stored JSON definition and single-instance XML preview for an existing object.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
        object_id: { type: 'string', description: 'Unique object ID.' },
        filename: { type: 'string', description: 'Filename or Name if object_id is omitted.' },
        include_xml: { type: 'boolean', description: 'Include serialized .rbxlx XML snippet for this object.' },
      },
    },
  },
  {
    name: 'object_list',
    description: 'Lists objects in a project with optional filters by ClassName, Parent, or text search.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
        class_filter: { type: 'string', description: 'Optional exact Roblox ClassName filter (e.g. "Part", "Script").' },
        parent_filter: { type: 'string', description: 'Optional Parent filter (service name, object Name, or ID).' },
        search: { type: 'string', description: 'Optional case-insensitive substring search on Name, filename, or ClassName.' },
      },
    },
  },
  {
    name: 'project_tree',
    description: 'Returns the complete resolved Roblox DataModel hierarchy tree (Services -> Folders/Models -> Instances) regardless of file upload order.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
      },
    },
  },
  {
    name: 'asset_add',
    description: `Registers an asset reference (image, decal, mesh, audio, animation, model, texture, etc.) in the project's isolated asset registry. Allowed types: ${ASSET_TYPES.join(', ')}.`,
    inputSchema: {
      type: 'object',
      required: ['project_id', 'name', 'asset_type'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
        name: { type: 'string', description: 'Descriptive name for the asset.' },
        asset_type: { type: 'string', enum: ASSET_TYPES, description: 'Category of Roblox asset.' },
        asset_id: { type: 'string', description: 'Numeric Roblox asset ID (auto-formatted as rbxassetid://ID) or URI.' },
        url: { type: 'string', description: 'Explicit rbxassetid:// or asset URL.' },
        description: { type: 'string', description: 'Optional usage notes.' },
        metadata: { type: 'object', description: 'Optional structured metadata.' },
      },
    },
  },
  {
    name: 'project_validate',
    description:
      'Checks the project for invalid classes, invalid property types, missing parents, circular hierarchy, duplicate IDs, broken object references, invalid hierarchy placement, and missing required fields.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
      },
    },
  },
  {
    name: 'project_compile',
    description:
      'Compiles all project objects into one genuine Roblox Studio XML (.rbxlx) file, resolves all parent-child relationships and object references, saves it to isolated storage, and returns its HTTP download URL.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
        output_filename: { type: 'string', description: 'Desired output filename (e.g. "MyGame.rbxlx"). Defaults to "<project_id>.rbxlx".' },
        strict: { type: 'boolean', description: 'If true, refuse compilation when any validation error exists.' },
      },
    },
  },
  {
    name: 'project_status',
    description: 'Returns project metadata, object counts, script counts, asset counts, last validation summary, and compilation status.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
      },
    },
  },
  {
    name: 'project_download',
    description: 'Returns the verified HTTP download URL and metadata for the project\'s compiled .rbxlx file.',
    inputSchema: {
      type: 'object',
      required: ['project_id'],
      properties: {
        project_id: { type: 'string', description: 'Target project ID.' },
        filename: { type: 'string', description: 'Optional specific build filename. Defaults to the latest compiled build.' },
      },
    },
  },
];

/**
 * Executes an MCP tool by name with validated parameters.
 */
async function executeTool(toolName, args = {}, context = {}) {
  const { getDocsJson } = require('./docs');

  switch (toolName) {
    case 'mcp_docs_get': {
      const docs = getDocsJson(getBaseUrl(context));
      if (args && args.section && docs.sections && docs.sections[args.section]) {
        return {
          title: docs.title,
          section: args.section,
          data: docs.sections[args.section],
        };
      }
      return docs;
    }

    case 'project_create': {
      const project = storage.createProject(
        args.project_name,
        args.project_id,
        args.description
      );
      return {
        success: true,
        project,
        next_step:
          'Add Roblox objects using object_create (Baseplate.part, SpawnLocation.spawnlocation, scripts, GUIs, Models, Tools, etc.), then call project_validate and project_compile.',
      };
    }

    case 'project_list': {
      const projects = storage.listProjects();
      return {
        count: projects.length,
        projects: projects.map((p) => ({
          ...p,
          downloadUrl: p.latestBuild
            ? buildDownloadUrl(p.id, p.latestBuild.filename, context)
            : null,
        })),
      };
    }

    case 'project_delete': {
      return storage.deleteProject(args.project_id);
    }

    case 'object_create': {
      const { project_id, filename, object_data } = args;
      if (!project_id) throw new Error('project_id is required.');
      if (!filename) throw new Error('filename is required (e.g. "Baseplate.part").');
      if (!object_data || typeof object_data !== 'object') {
        throw new Error('object_data JSON object is required.');
      }
      // Verify project exists
      storage.getProject(project_id);

      const records = flattenObjectWithChildren(filename, object_data);
      const saved = records.map((rec) => storage.saveObject(project_id, rec));

      return {
        success: true,
        project_id,
        createdCount: saved.length,
        object: saved[0],
        childrenCreated: saved.slice(1).map((o) => ({ id: o.id, Name: o.Name, ClassName: o.ClassName, Parent: o.Parent })),
      };
    }

    case 'object_update': {
      const { project_id, object_id, filename } = args;
      const updates = args.updates || args.object_data;
      if (!project_id) throw new Error('project_id is required.');
      if (!updates || typeof updates !== 'object') {
        throw new Error('updates (or object_data) object is required.');
      }
      const identifier = object_id || filename;
      if (!identifier) throw new Error('object_id or filename is required.');

      const existing = storage.getObject(project_id, identifier);
      if (!existing) {
        const err = new Error(`Object "${identifier}" not found in project "${project_id}".`);
        err.statusCode = 404;
        throw err;
      }

      const mergedPayload = {
        ...existing,
        ...updates,
        id: existing.id, // keep stable ID
        Properties: {
          ...(existing.Properties || {}),
          ...(updates.Properties || updates.properties || {}),
        },
        Attributes: {
          ...(existing.Attributes || {}),
          ...(updates.Attributes || updates.attributes || {}),
        },
        ObjectReferences: {
          ...(existing.ObjectReferences || {}),
          ...(updates.ObjectReferences || updates.objectReferences || updates.References || {}),
        },
        Tags:
          updates.Tags !== undefined || updates.tags !== undefined
            ? updates.Tags ?? updates.tags
            : existing.Tags,
      };

      const { record } = normalizeObject(
        updates.filename || existing.filename,
        mergedPayload,
        existing
      );
      const saved = storage.saveObject(project_id, record);
      return { success: true, project_id, object: saved };
    }

    case 'object_delete': {
      const identifier = args.object_id || args.filename;
      if (!identifier) throw new Error('object_id or filename is required.');
      return storage.deleteObject(args.project_id, identifier, Boolean(args.cascade));
    }

    case 'object_get': {
      const identifier = args.object_id || args.filename;
      if (!identifier) throw new Error('object_id or filename is required.');
      const obj = storage.getObject(args.project_id, identifier);
      if (!obj) {
        const err = new Error(`Object "${identifier}" not found in project "${args.project_id}".`);
        err.statusCode = 404;
        throw err;
      }
      const result = { project_id: args.project_id, object: obj };
      if (args.include_xml !== false) {
        const all = storage.listObjects(args.project_id);
        result.xmlPreview = previewObjectXml(obj, all);
      }
      return result;
    }

    case 'object_list': {
      let objects = storage.listObjects(args.project_id);
      if (args.class_filter) {
        const cf = String(args.class_filter).toLowerCase();
        objects = objects.filter((o) => o.ClassName.toLowerCase() === cf);
      }
      if (args.parent_filter) {
        const pf = String(args.parent_filter).toLowerCase();
        objects = objects.filter((o) => o.Parent && o.Parent.toLowerCase() === pf);
      }
      if (args.search) {
        const q = String(args.search).toLowerCase();
        objects = objects.filter(
          (o) =>
            o.Name.toLowerCase().includes(q) ||
            o.ClassName.toLowerCase().includes(q) ||
            (o.filename && o.filename.toLowerCase().includes(q)) ||
            o.id.toLowerCase().includes(q)
        );
      }
      return {
        project_id: args.project_id,
        count: objects.length,
        objects,
      };
    }

    case 'project_tree': {
      const objects = storage.listObjects(args.project_id);
      const tree = buildProjectTree(objects);
      return {
        project_id: args.project_id,
        objectCount: objects.length,
        orphanCount: tree.orphans.length,
        orphans: tree.orphans.map((o) => ({ id: o.id, Name: o.Name, ClassName: o.ClassName, Parent: o.Parent })),
        tree: tree.root,
      };
    }

    case 'asset_add': {
      const entry = storage.addAsset(args.project_id, args);
      return {
        success: true,
        project_id: args.project_id,
        asset: entry,
      };
    }

    case 'project_validate': {
      const objects = storage.listObjects(args.project_id);
      const validation = validateProject(objects);
      storage.updateProjectMetadata(args.project_id, {
        lastValidation: {
          valid: validation.valid,
          errorCount: validation.errorCount,
          warningCount: validation.warningCount,
          infoCount: validation.infoCount,
          validatedAt: validation.validatedAt,
          summary: validation.summary,
        },
      });
      return {
        project_id: args.project_id,
        ...validation,
      };
    }

    case 'project_compile': {
      const project = storage.getProject(args.project_id);
      const objects = storage.listObjects(args.project_id);
      const compiled = compileProjectToRbxlx(project, objects, {
        strict: Boolean(args.strict),
      });

      const defaultName = `${project.id}-${Date.now()}.rbxlx`;
      const buildInfo = storage.saveBuildFile(
        args.project_id,
        args.output_filename || defaultName,
        compiled.xml
      );

      const downloadUrl = buildDownloadUrl(args.project_id, buildInfo.filename, context);
      const buildRecord = {
        filename: buildInfo.filename,
        sizeBytes: buildInfo.sizeBytes,
        sha256: buildInfo.sha256,
        totalItems: compiled.totalItems,
        objectCount: compiled.objectCount,
        orphanCount: compiled.orphanCount,
        errorCount: compiled.validation.errorCount,
        warningCount: compiled.validation.warningCount,
        createdAt: buildInfo.createdAt,
        downloadPath: `/downloads/${encodeURIComponent(args.project_id)}/${encodeURIComponent(buildInfo.filename)}`,
        downloadUrl,
      };

      const existingBuilds = Array.isArray(project.builds) ? project.builds : [];
      const nextBuilds = [buildRecord, ...existingBuilds].slice(0, 20);

      storage.updateProjectMetadata(args.project_id, {
        lastCompiledAt: buildInfo.createdAt,
        lastCompileStatus: compiled.validation.valid ? 'compiled' : 'compiled_with_warnings',
        latestBuild: buildRecord,
        builds: nextBuilds,
        lastValidation: {
          valid: compiled.validation.valid,
          errorCount: compiled.validation.errorCount,
          warningCount: compiled.validation.warningCount,
          infoCount: compiled.validation.infoCount,
          validatedAt: compiled.validation.validatedAt,
          summary: compiled.validation.summary,
        },
      });

      return {
        success: true,
        project_id: args.project_id,
        filename: buildRecord.filename,
        sizeBytes: buildRecord.sizeBytes,
        sha256: buildRecord.sha256,
        totalXmlItems: buildRecord.totalItems,
        objectCount: buildRecord.objectCount,
        orphanCount: buildRecord.orphanCount,
        validation: compiled.validation,
        downloadUrl,
        message: `Your Roblox project is ready! Download: ${downloadUrl}`,
      };
    }

    case 'project_status': {
      const project = storage.getProject(args.project_id);
      const objects = storage.listObjects(args.project_id);
      const classBreakdown = {};
      for (const obj of objects) {
        classBreakdown[obj.ClassName] = (classBreakdown[obj.ClassName] || 0) + 1;
      }
      return {
        project_id: project.id,
        project_name: project.name,
        description: project.description,
        objectCount: project.objectCount,
        scriptCount: project.scriptCount,
        assetCount: project.assetCount,
        classBreakdown,
        compileStatus: project.lastCompileStatus,
        lastCompiledAt: project.lastCompiledAt,
        lastValidation: project.lastValidation,
        latestBuild: project.latestBuild
          ? {
              ...project.latestBuild,
              downloadUrl: buildDownloadUrl(project.id, project.latestBuild.filename, context),
            }
          : null,
        buildCount: (project.builds || []).length,
        updatedAt: project.updatedAt,
      };
    }

    case 'project_download': {
      const project = storage.getProject(args.project_id);
      const targetFilename = args.filename || (project.latestBuild && project.latestBuild.filename);
      if (!targetFilename) {
        const err = new Error(`Project "${args.project_id}" has not been compiled yet. Call project_compile first.`);
        err.statusCode = 404;
        throw err;
      }
      const verified = storage.getBuildFilePath(args.project_id, targetFilename);
      const downloadUrl = buildDownloadUrl(args.project_id, verified.filename, context);
      return {
        success: true,
        project_id: verified.projectId,
        filename: verified.filename,
        mimeType: 'application/xml',
        downloadUrl,
        message: `Your Roblox project is ready! Download: ${downloadUrl}`,
      };
    }

    default: {
      const err = new Error(`Unknown MCP tool "${toolName}".`);
      err.statusCode = 400;
      throw err;
    }
  }
}

module.exports = {
  TOOL_DEFINITIONS,
  executeTool,
  buildDownloadUrl,
};

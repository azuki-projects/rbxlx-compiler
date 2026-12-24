export interface BuildRecord {
  filename: string;
  sizeBytes: number;
  sha256: string;
  totalItems: number;
  objectCount: number;
  orphanCount: number;
  errorCount: number;
  warningCount: number;
  createdAt: string;
  downloadPath: string;
  downloadUrl: string;
}

export interface ValidationSummary {
  valid: boolean;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  validatedAt: string;
  summary: string;
}

export interface ValidationIssue {
  severity: 'error' | 'warning' | 'info';
  category: string;
  objectId?: string;
  objectName?: string;
  property?: string;
  message: string;
  suggestion?: string;
}

export interface ValidationReport extends ValidationSummary {
  project_id: string;
  totalObjects: number;
  issues: ValidationIssue[];
}

export interface ProjectSummary {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  objectCount: number;
  scriptCount: number;
  assetCount: number;
  lastCompiledAt: string | null;
  lastCompileStatus: string;
  latestBuild: BuildRecord | null;
  builds?: BuildRecord[];
  lastValidation: ValidationSummary | null;
  downloadUrl?: string | null;
}

export interface ProjectDetail extends ValidationSummary {
  project_id: string;
  project_name: string;
  description?: string;
  objectCount: number;
  scriptCount: number;
  assetCount: number;
  classBreakdown: Record<string, number>;
  compileStatus: string;
  lastCompiledAt: string | null;
  lastValidation: ValidationSummary | null;
  latestBuild: BuildRecord | null;
  buildCount: number;
  builds: BuildRecord[];
  updatedAt: string;
}

export interface RobloxObject {
  id: string;
  filename: string;
  extension?: string;
  Name: string;
  ClassName: string;
  Parent: string | null;
  Properties: Record<string, unknown>;
  Attributes: Record<string, unknown>;
  Tags: string[];
  ObjectReferences: Record<string, unknown>;
  Source?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TreeNode {
  id: string;
  Name: string;
  ClassName: string;
  isService?: boolean;
  Parent?: string | null;
  filename?: string;
  sourceObjectId?: string;
  Properties?: Record<string, unknown>;
  Attributes?: Record<string, unknown>;
  Tags?: string[];
  children: TreeNode[];
}

export interface ProjectAsset {
  id: string;
  name: string;
  asset_type: string;
  asset_id: string;
  url: string;
  description: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: {
    type: string;
    required?: string[];
    properties?: Record<string, { type?: string; description?: string; enum?: string[] }>;
  };
}

export interface McpDocsJson {
  title: string;
  version: string;
  important_instruction_for_ai: string;
  endpoints: Record<string, string>;
  workflow: Array<{ step: number; name: string; action: string }>;
  sections: {
    tools: McpToolDef[];
    naming_conventions: {
      rule: string;
      dynamic_extension_support: string;
      examples: Array<{ filename: string; className: string; defaultRole: string }>;
      core_services: string[];
      starter_player_subservices: string[];
      extension_class_map: Record<string, string>;
    };
    object_schema: {
      description: string;
      template: Record<string, unknown>;
      notes: string[];
    };
    data_types: Array<{ type: string; xmlTag: string; example: unknown; alt?: unknown; notes?: string }>;
    asset_types: string[];
    hierarchy_rules: string[];
    recipes: Record<string, unknown>;
    examples: { complete_game_sequence: Array<{ tool: string; arguments: Record<string, unknown> }> };
    errors: Array<{ code: string; cause: string; fix: string }>;
    checklist_before_compile: string[];
  };
}

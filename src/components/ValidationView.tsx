import { AlertTriangle, CheckCircle2, Info, ShieldCheck, XCircle } from 'lucide-react';
import type { ValidationReport } from '../types';

interface ValidationViewProps {
  projectId: string | null;
  report: ValidationReport | null;
  validating: boolean;
  onRunValidation: () => Promise<void>;
  onJumpToObject: (objectId: string) => void;
}

export function ValidationView({
  projectId,
  report,
  validating,
  onRunValidation,
  onJumpToObject,
}: ValidationViewProps) {
  if (!projectId) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-ink-muted">
        Select a project to run validation checks.
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Validation</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Checks classes, property data types, parent links, circular chains, duplicate IDs, object references, and Roblox hierarchy rules.
          </p>
        </div>
        <button
          onClick={onRunValidation}
          disabled={validating}
          className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ShieldCheck size={16} />
          {validating ? 'Validating...' : 'Run Validation'}
        </button>
      </div>

      {!report ? (
        <div className="mt-8 rounded-lg border border-line bg-panel px-6 py-12 text-center">
          <p className="text-sm font-medium text-ink">No validation report loaded</p>
          <p className="mt-1 text-sm text-ink-muted">
            Run validation to inspect your project before compiling to .rbxlx.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
            <div className="bg-panel px-5 py-4">
              <div className="text-xs font-medium text-ink-muted">Status</div>
              <div
                className={`mt-1.5 flex items-center gap-1.5 text-base font-semibold ${
                  report.valid ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {report.valid ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
                <span>{report.valid ? 'Passed' : 'Failed'}</span>
              </div>
            </div>
            <div className="bg-panel px-5 py-4">
              <div className="text-xs font-medium text-ink-muted">Errors</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-rose-400 tabular-nums">
                {report.errorCount}
              </div>
            </div>
            <div className="bg-panel px-5 py-4">
              <div className="text-xs font-medium text-ink-muted">Warnings</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-amber-400 tabular-nums">
                {report.warningCount}
              </div>
            </div>
            <div className="bg-panel px-5 py-4">
              <div className="text-xs font-medium text-ink-muted">Notes</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-sky-400 tabular-nums">
                {report.infoCount}
              </div>
            </div>
          </div>

          <p className="mt-4 text-sm text-ink-muted">{report.summary}</p>

          <div className="mt-4 overflow-x-auto rounded-lg border border-line bg-panel">
            {report.issues.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <CheckCircle2 size={28} className="mx-auto text-emerald-400" />
                <p className="mt-3 text-sm font-medium text-ink">
                  Every object passed all checks
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  Ready to compile into a clean Roblox Studio .rbxlx place file.
                </p>
              </div>
            ) : (
              <table className="w-full min-w-[700px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-line bg-panel-elevated text-xs font-medium text-ink-muted">
                    <th className="px-4 py-3">Severity</th>
                    <th className="px-4 py-3">Object</th>
                    <th className="px-4 py-3">Issue &amp; Suggestion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {report.issues.map((issue, idx) => (
                    <tr key={`${issue.category}-${idx}`} className="hover:bg-panel-hover/50">
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        {issue.severity === 'error' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400">
                            <XCircle size={14} />
                            Error
                          </span>
                        ) : issue.severity === 'warning' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400">
                            <AlertTriangle size={14} />
                            Warning
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400">
                            <Info size={14} />
                            Info
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        {issue.objectId ? (
                          <button
                            onClick={() => onJumpToObject(issue.objectId!)}
                            className="text-left text-xs font-medium text-sky-400 hover:underline cursor-pointer"
                          >
                            {issue.objectName || issue.objectId}
                          </button>
                        ) : (
                          <span className="text-xs text-ink-muted">{issue.objectName || 'Project'}</span>
                        )}
                        <div className="font-mono text-[11px] text-ink-subtle">
                          {issue.category}
                          {issue.property ? ` · ${issue.property}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <div className="text-xs text-ink">{issue.message}</div>
                        {issue.suggestion && (
                          <div className="mt-1 text-xs text-ink-muted">{issue.suggestion}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}

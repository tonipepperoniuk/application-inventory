import { useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  CATEGORIES,
  UNITS,
  type AuditGroup,
  type AuditIssue,
  type AuditReport,
} from "../../shared/catalog";
import { archiveItem, bulkPatchItems, updateItem } from "../lib/api";

interface AuditTabProps {
  audit: AuditReport | null;
  loading: boolean;
  onRefresh: () => void;
  onDataMutated: () => void;
  onNotify: (message: string, tone?: "success" | "error") => void;
}

export function AuditTab({
  audit,
  loading,
  onRefresh,
  onDataMutated,
  onNotify,
}: AuditTabProps) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    invalid_category: true,
    invalid_unit: true,
    invalid_name_length: true,
    duplicate_name: true,
    cross_category_synonym: true,
    blocklisted_synonym: true,
    suspicious_unit: true,
    category_mismatch: true,
  });
  const [busyIssueId, setBusyIssueId] = useState<string | null>(null);
  const [busyGroupCode, setBusyGroupCode] = useState<string | null>(null);
  const [groupPageLimit, setGroupPageLimit] = useState<Record<string, number>>({});

  const buildBulkPatchesForGroup = (group: AuditGroup) => {
    const patches: Array<{
      id: number;
      category?: string;
      unit?: string;
      synonyms?: string[];
    }> = [];
    for (const issue of group.issues) {
      if (group.code === "category_mismatch" && issue.suggestedCategory) {
        patches.push({ id: issue.itemId, category: issue.suggestedCategory });
      } else if (group.code === "suspicious_unit" && issue.suggestedUnit) {
        patches.push({ id: issue.itemId, unit: issue.suggestedUnit });
      } else if (
        group.code === "missing_synonyms" &&
        issue.suggestedSynonyms &&
        issue.suggestedSynonyms.length > 0
      ) {
        patches.push({ id: issue.itemId, synonyms: issue.suggestedSynonyms });
      }
    }
    return patches;
  };

  const handleApplyAllInGroup = async (group: AuditGroup) => {
    const patches = buildBulkPatchesForGroup(group);
    if (patches.length === 0) return;
    setBusyGroupCode(group.code);
    try {
      let totalUpdated = 0;
      const CHUNK = 200;
      for (let i = 0; i < patches.length; i += CHUNK) {
        const res = await bulkPatchItems(patches.slice(i, i + CHUNK));
        totalUpdated += res.updatedCount;
      }
      onNotify(
        `Applied ${totalUpdated.toLocaleString("en-US")} suggested fixes in ${group.title}`,
        "success"
      );
      onDataMutated();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Bulk fix failed",
        "error"
      );
    } finally {
      setBusyGroupCode(null);
    }
  };

  const toggleGroup = (code: string) => {
    setExpandedGroups((prev) => ({ ...prev, [code]: !prev[code] }));
  };

  const runFix = async (issue: AuditIssue, action: () => Promise<void>, successMsg: string) => {
    setBusyIssueId(issue.id);
    try {
      await action();
      onNotify(successMsg, "success");
      onDataMutated();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Fix failed", "error");
    } finally {
      setBusyIssueId(null);
    }
  };

  const renderIssueControls = (issue: AuditIssue) => {
    const isBusy = busyIssueId === issue.id;

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {/* Suspicious or invalid unit quick fix */}
        {(issue.code === "suspicious_unit" || issue.code === "invalid_unit") && (
          <>
            {issue.suggestedUnit && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  void runFix(
                    issue,
                    async () => {
                      await updateItem(issue.itemId, {
                        unit: issue.suggestedUnit!,
                      });
                    },
                    `Set ${issue.itemName} unit → ${issue.suggestedUnit}`
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[#0284C7] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                Set "{issue.suggestedUnit}"
              </button>
            )}
            <select
              disabled={isBusy}
              value={UNITS.includes(issue.unit as (typeof UNITS)[number]) ? issue.unit : ""}
              onChange={(e) => {
                if (!e.target.value) return;
                void runFix(
                  issue,
                  async () => {
                    await updateItem(issue.itemId, { unit: e.target.value });
                  },
                  `Set ${issue.itemName} unit → ${e.target.value}`
                );
              }}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] px-2 py-1 font-mono-num text-[11px] text-[var(--text-primary)]"
            >
              <option value="">Unit…</option>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </>
        )}

        {/* Invalid category or classifier disagreement quick fix */}
        {(issue.code === "invalid_category" ||
          issue.code === "category_mismatch") && (
          <>
            {issue.suggestedCategory && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() =>
                  void runFix(
                    issue,
                    async () => {
                      await updateItem(issue.itemId, {
                        category: issue.suggestedCategory!,
                      });
                    },
                    `Moved ${issue.itemName} → ${issue.suggestedCategory}`
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[#0284C7] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                Move to "{issue.suggestedCategory}"
              </button>
            )}
            <select
              disabled={isBusy}
              value={
                CATEGORIES.includes(
                  issue.category as (typeof CATEGORIES)[number]
                )
                  ? issue.category
                  : ""
              }
              onChange={(e) => {
                if (!e.target.value || e.target.value === issue.category) return;
                void runFix(
                  issue,
                  async () => {
                    await updateItem(issue.itemId, { category: e.target.value });
                  },
                  `Moved ${issue.itemName} → ${e.target.value}`
                );
              }}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
            >
              <option value="">Choose category…</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </>
        )}

        {/* Offending synonym removal */}
        {issue.offendingSynonym && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() =>
              void runFix(
                issue,
                async () => {
                  const next = issue.synonyms.filter(
                    (s) => s.toLowerCase() !== issue.offendingSynonym?.toLowerCase()
                  );
                  await updateItem(issue.itemId, { synonyms: next });
                },
                `Removed synonym '${issue.offendingSynonym}' from ${issue.itemName}`
              )
            }
            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="h-3 w-3" />
            Remove "{issue.offendingSynonym}"
          </button>
        )}

        {/* Missing synonym suggestion */}
        {issue.code === "missing_synonyms" &&
          issue.suggestedSynonyms &&
          issue.suggestedSynonyms.length > 0 && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                void runFix(
                  issue,
                  async () => {
                    await updateItem(issue.itemId, {
                      synonyms: issue.suggestedSynonyms!,
                    });
                  },
                  `Added synonym '${issue.suggestedSynonyms![0]}' to ${issue.itemName}`
                )
              }
              className="inline-flex items-center gap-1 rounded-lg bg-[#0284C7] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="h-3 w-3" />
              Add "{issue.suggestedSynonyms[0]}"
            </button>
          )}

        {/* Universal Archive escape hatch */}
        <button
          type="button"
          disabled={isBusy}
          onClick={() =>
            void runFix(
              issue,
              async () => {
                await archiveItem(issue.itemId);
              },
              `Archived ${issue.itemName}`
            )
          }
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:border-rose-500/40 hover:text-rose-400 disabled:opacity-50 cursor-pointer"
        >
          <Archive className="h-3 w-3" />
          Archive
        </button>
      </div>
    );
  };

  const renderGroup = (group: AuditGroup) => {
    const isError = group.severity === "error";
    const isExpanded = Boolean(expandedGroups[group.code]);
    const limit = groupPageLimit[group.code] ?? 40;
    const visibleIssues = group.issues.slice(0, limit);
    const bulkPatches = buildBulkPatchesForGroup(group);
    const isGroupBusy = busyGroupCode === group.code;

    return (
      <div
        key={group.code}
        className={`exec-card overflow-hidden rounded-2xl border ${
          isError ? "border-rose-500/35" : "border-[#D97706]/35"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 hover:bg-[var(--bg-subtle)]/50 transition-colors">
          <button
            type="button"
            onClick={() => toggleGroup(group.code)}
            className="flex flex-1 items-center gap-3 text-left cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
            )}
            {isError ? (
              <AlertOctagon className="h-4.5 w-4.5 text-rose-400" />
            ) : (
              <AlertTriangle className="h-4.5 w-4.5 text-[#D97706]" />
            )}
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  {group.title}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono-num text-[11px] font-semibold ${
                    isError
                      ? "bg-rose-500/15 text-rose-400"
                      : "bg-[#D97706]/15 text-amber-400"
                  }`}
                >
                  {group.count.toLocaleString("en-US")}
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {isError ? "Blocking" : "Advisory"}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                {group.description}
              </p>
            </div>
          </button>

          {bulkPatches.length > 0 && (
            <button
              type="button"
              disabled={isGroupBusy}
              onClick={() => void handleApplyAllInGroup(group)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {isGroupBusy
                ? "Applying…"
                : `Apply all ${bulkPatches.length.toLocaleString("en-US")} suggestions`}
            </button>
          )}
        </div>

        {isExpanded && (
          <div className="divide-y divide-[var(--border-card)] border-t border-[var(--border-card)]">
            {visibleIssues.map((issue) => (
              <div
                key={issue.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-[var(--bg-subtle)]/40"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {issue.itemName}
                    </span>
                    <span className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                      {issue.category}
                    </span>
                    <span className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-num text-[10px] text-[var(--text-muted)]">
                      {issue.unit}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    {issue.message}
                  </p>
                </div>
                {renderIssueControls(issue)}
              </div>
            ))}
            {group.issues.length > limit && (
              <div className="px-4 py-2.5 text-center">
                <button
                  type="button"
                  onClick={() =>
                    setGroupPageLimit((prev) => ({
                      ...prev,
                      [group.code]: limit + 50,
                    }))
                  }
                  className="text-xs font-medium text-[#0284C7] hover:underline cursor-pointer"
                >
                  Show 50 more ({group.issues.length - limit} remaining)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Audit Summary Banner */}
      <div className="exec-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2.5">
            {audit?.canPublish ? (
              <CheckCircle2 className="h-6 w-6 text-[#16A34A]" />
            ) : (
              <AlertOctagon className="h-6 w-6 text-rose-400" />
            )}
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                {audit?.canPublish
                  ? "Validation Gate Passed — Ready to Publish"
                  : `Publish Blocked by ${audit?.blockingErrorCount ?? 0} Hard Error(s)`}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Scanned {(audit?.totalActiveItems ?? 0).toLocaleString("en-US")}{" "}
                active items · {audit?.blockingErrorCount ?? 0} blocking errors ·{" "}
                {audit?.warningCount ?? 0} advisory warnings
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="exec-subtle inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[#0284C7] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Re-run Audit
        </button>
      </div>

      {/* Grouped Issue Cards */}
      {!audit ? (
        <div className="exec-card rounded-2xl p-10 text-center text-sm text-[var(--text-muted)]">
          Running validation & hygiene engine…
        </div>
      ) : audit.groups.length === 0 ? (
        <div className="exec-card rounded-2xl p-10 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-[#16A34A]" />
          <p className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
            Zero errors and zero warnings!
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Every active catalog item passes all Listi schema and hygiene rules.
          </p>
        </div>
      ) : (
        <div className="space-y-3">{audit.groups.map(renderGroup)}</div>
      )}
    </div>
  );
}

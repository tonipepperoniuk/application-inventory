import { useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  ExternalLink,
  History,
  Rocket,
  RotateCcw,
} from "lucide-react";
import type { AuditReport, ReleasesResponse } from "../../shared/catalog";
import { publishRelease, rollbackRelease } from "../lib/api";

interface ReleasesTabProps {
  locale: string;
  releasesData: ReleasesResponse | null;
  audit: AuditReport | null;
  onJumpToAudit: () => void;
  onPublishedOrRolledBack: () => void;
  onNotify: (message: string, tone?: "success" | "error") => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ReleasesTab({
  locale,
  releasesData,
  audit,
  onJumpToAudit,
  onPublishedOrRolledBack,
  onNotify,
}: ReleasesTabProps) {
  const [releaseNotes, setReleaseNotes] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [rollingBackVersion, setRollingBackVersion] = useState<number | null>(
    null
  );

  const canPublish = audit ? audit.canPublish : false;
  const pendingDiff = releasesData?.pendingDiff;
  const releases = releasesData?.releases ?? [];

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const res = await publishRelease(releaseNotes, locale);
      onNotify(
        `Published v${res.release.version} (${res.release.itemCount.toLocaleString("en-US")} items) live to CDN!`,
        "success"
      );
      setReleaseNotes("");
      onPublishedOrRolledBack();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Publish failed",
        "error"
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleRollback = async (version: number) => {
    setRollingBackVersion(version);
    try {
      await rollbackRelease(version, locale);
      onNotify(`Rolled back live CDN manifest to v${version}`, "success");
      onPublishedOrRolledBack();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Rollback failed",
        "error"
      );
    } finally {
      setRollingBackVersion(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Publish Gate Card */}
      <div className="exec-card rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {canPublish ? (
                <CheckCircle2 className="h-5 w-5 text-[#16A34A]" />
              ) : (
                <AlertOctagon className="h-5 w-5 text-rose-400" />
              )}
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Publish Immutable OTA Snapshot to R2
              </h2>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Compiles active D1 items sorted by{" "}
              <span className="font-mono-num">(category, name)</span>, gzips to{" "}
              <span className="font-mono-num">
                listi/v1/{locale}/catalog-vN.json.gz
              </span>
              , computes SHA-256, and atomically updates{" "}
              <span className="font-mono-num">manifest.json</span>.
            </p>
          </div>

          {!canPublish && audit && (
            <button
              type="button"
              onClick={onJumpToAudit}
              className="rounded-xl border border-rose-500/40 bg-rose-500/12 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
            >
              Fix {audit.blockingErrorCount} Blocking Error(s) →
            </button>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={releaseNotes}
            onChange={(e) => setReleaseNotes(e.target.value)}
            placeholder="Optional release notes (e.g. Fixed Produce unit anomalies, added UK seasonal items)…"
            className="flex-1 min-w-[260px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] px-3.5 py-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[#0284C7] focus:outline-none"
          />
          <button
            type="button"
            disabled={publishing || !canPublish}
            onClick={() => void handlePublish()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#16A34A] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#15803D] disabled:opacity-45 transition-colors cursor-pointer"
          >
            <Rocket className="h-3.5 w-3.5" />
            {publishing ? "Publishing to R2…" : "Publish Live"}
          </button>
        </div>

        {/* Pending Diff Strip */}
        {pendingDiff && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-card)] pt-3.5 text-xs">
            <span className="text-[var(--text-muted)]">
              Changes since last live release:
            </span>
            <span className="rounded-md bg-emerald-500/12 px-2 py-0.5 font-mono-num text-emerald-400">
              +{pendingDiff.addedCount} added
            </span>
            <span className="rounded-md bg-sky-500/12 px-2 py-0.5 font-mono-num text-sky-400">
              ~{pendingDiff.modifiedCount} modified
            </span>
            <span className="rounded-md bg-rose-500/12 px-2 py-0.5 font-mono-num text-rose-400">
              -{pendingDiff.archivedCount} archived
            </span>
            {pendingDiff.restoredCount > 0 && (
              <span className="rounded-md bg-amber-500/12 px-2 py-0.5 font-mono-num text-amber-400">
                ↺{pendingDiff.restoredCount} restored
              </span>
            )}
          </div>
        )}
      </div>

      {/* Unpublished Changes Detail */}
      {pendingDiff && pendingDiff.changes.length > 0 && (
        <div className="exec-card overflow-hidden rounded-2xl">
          <div className="border-b border-[var(--border-card)] px-4 py-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Pending Changes ({pendingDiff.totalChanges})
            </h3>
          </div>
          <div className="max-h-72 divide-y divide-[var(--border-card)] overflow-y-auto">
            {pendingDiff.changes.map((chg, idx) => (
              <div
                key={`${chg.itemId}-${chg.createdAt}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono-num text-[10px] font-semibold uppercase ${
                      chg.action === "create"
                        ? "bg-emerald-500/15 text-emerald-400"
                        : chg.action === "archive"
                          ? "bg-rose-500/15 text-rose-400"
                          : "bg-sky-500/15 text-sky-400"
                    }`}
                  >
                    {chg.action}
                  </span>
                  <span className="font-medium text-[var(--text-primary)]">
                    {chg.itemName}
                  </span>
                  {chg.before && chg.after && (
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {chg.before.category !== chg.after.category
                        ? `${chg.before.category} → ${chg.after.category} `
                        : ""}
                      {chg.before.unit !== chg.after.unit
                        ? `unit: ${chg.before.unit} → ${chg.after.unit}`
                        : ""}
                    </span>
                  )}
                </div>
                <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
                  {chg.actorEmail} · {chg.createdAt}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Release History Table */}
      <div className="exec-card overflow-hidden rounded-2xl">
        <div className="flex items-center gap-2 border-b border-[var(--border-card)] px-4 py-3">
          <History className="h-4 w-4 text-[#0284C7]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            Release History (Immutable R2 Snapshots)
          </h3>
        </div>

        {releases.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-muted)]">
            No releases published yet. Click <strong>Publish Live</strong> above
            to push <span className="font-mono-num">v1</span> to R2.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-card)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="px-4 py-2.5">Version</th>
                  <th className="px-4 py-2.5">Items / Synonyms</th>
                  <th className="px-4 py-2.5">Payload Size</th>
                  <th className="px-4 py-2.5">SHA-256</th>
                  <th className="px-4 py-2.5">Published By</th>
                  <th className="px-4 py-2.5">Notes</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-card)]">
                {releases.map((rel) => (
                  <tr key={rel.id} className="hover:bg-[var(--bg-subtle)]/40">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                          v{rel.version}
                        </span>
                        {rel.isLive && (
                          <span className="rounded-full border border-[#16A34A]/40 bg-[#16A34A]/15 px-2 py-0.5 font-mono-num text-[10px] font-semibold text-emerald-400">
                            LIVE
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono-num text-[var(--text-secondary)]">
                      {rel.itemCount.toLocaleString("en-US")} /{" "}
                      {rel.synonymCount.toLocaleString("en-US")}
                    </td>
                    <td className="px-4 py-2.5 font-mono-num text-[var(--text-secondary)]">
                      {formatBytes(rel.gzipBytes)}{" "}
                      <span className="text-[var(--text-muted)]">
                        ({formatBytes(rel.rawBytes)} raw)
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono-num text-[11px] text-[var(--text-muted)]">
                      <a
                        href={rel.publicUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 hover:text-[#0284C7]"
                        title={rel.sha256}
                      >
                        {rel.sha256.slice(0, 12)}…
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </td>
                    <td className="px-4 py-2.5 text-[var(--text-muted)]">
                      <div>{rel.publishedBy}</div>
                      <div className="font-mono-num text-[10px]">
                        {rel.publishedAt}
                      </div>
                    </td>
                    <td className="max-w-[220px] truncate px-4 py-2.5 text-[var(--text-secondary)]">
                      {rel.releaseNotes || "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {rel.isLive ? (
                        <span className="text-[11px] font-medium text-emerald-400">
                          Active
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={rollingBackVersion === rel.version}
                          onClick={() => void handleRollback(rel.version)}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 text-[11px] font-semibold text-amber-400 hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {rollingBackVersion === rel.version
                            ? "Rolling back…"
                            : "Rollback"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

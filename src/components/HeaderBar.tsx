import {
  AlertTriangle,
  Database,
  Download,
  FlaskConical,
  History,
  Moon,
  Rocket,
  ShieldCheck,
  Sun,
  User,
} from "lucide-react";
import type { AuditReport, HealthResponse } from "../../shared/catalog";
import { getBundledExportUrl } from "../lib/api";

export type ActiveTab = "inventory" | "audit" | "playground" | "releases";
export type CatalogLocale = "uk" | "us_ca" | "au_nz";

interface HeaderBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  locale: CatalogLocale;
  onSelectLocale: (locale: CatalogLocale) => void;
  health: HealthResponse | null;
  audit: AuditReport | null;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onOpenPublish: () => void;
}

export function HeaderBar({
  activeTab,
  onSelectTab,
  locale,
  onSelectLocale,
  health,
  audit,
  theme,
  onToggleTheme,
  onOpenPublish,
}: HeaderBarProps) {
  const liveVersion = health?.liveRelease?.version;
  const activeCount = health?.activeItemCount ?? 0;
  const pendingCount = health?.unpublishedChangeCount ?? 0;
  const blockingErrors = audit?.blockingErrorCount ?? 0;
  const warnings = audit?.warningCount ?? 0;

  const tabs: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ReactNode;
    badge?: string;
    badgeTone?: "red" | "amber" | "sky" | "green";
  }> = [
    {
      id: "inventory",
      label: "Inventory",
      icon: <Database className="h-3.5 w-3.5 text-[#0284C7]" />,
      badge: activeCount > 0 ? activeCount.toLocaleString("en-US") : undefined,
      badgeTone: "sky",
    },
    {
      id: "audit",
      label: "Audit & Fix Queue",
      icon: (
        <AlertTriangle
          className={`h-3.5 w-3.5 ${
            blockingErrors > 0 ? "text-rose-400" : "text-[#D97706]"
          }`}
        />
      ),
      badge:
        blockingErrors > 0
          ? `${blockingErrors} err`
          : warnings > 0
            ? `${warnings}`
            : "Clean",
      badgeTone:
        blockingErrors > 0 ? "red" : warnings > 0 ? "amber" : "green",
    },
    {
      id: "playground",
      label: "Matching Playground",
      icon: <FlaskConical className="h-3.5 w-3.5 text-sky-400" />,
    },
    {
      id: "releases",
      label: "Diff & Releases",
      icon: <History className="h-3.5 w-3.5 text-[#16A34A]" />,
      badge: pendingCount > 0 ? `${pendingCount} pending` : undefined,
      badgeTone: "amber",
    },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border-card)] bg-[var(--bg-canvas)]/90 backdrop-blur-xl">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        {/* Top Row: Brand + Status Pills + Primary CTAs */}
        <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0284C7]/15 border border-[#0284C7]/35">
              <Database className="h-4.5 w-4.5 text-[#0284C7]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm sm:text-base font-semibold tracking-tight text-[var(--text-primary)]">
                  Effloresce Catalog
                </h1>
                <div
                  role="group"
                  aria-label="Catalog locale"
                  className="exec-subtle inline-flex items-center rounded-lg border border-[var(--border-card)] p-0.5"
                >
                  {(
                    [
                      { id: "uk", label: "UK" },
                      { id: "us_ca", label: "US & CA" },
                      { id: "au_nz", label: "AU & NZ" },
                    ] as const
                  ).map((loc) => (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() => onSelectLocale(loc.id)}
                      className={`rounded-md px-2 py-0.5 font-mono-num text-[10px] font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
                        locale === loc.id
                          ? "bg-[#0284C7] text-white"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {loc.label}
                    </button>
                  ))}
                </div>
                {liveVersion ? (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-[#16A34A]/35 bg-[#16A34A]/12 px-2 py-0.5 font-mono-num text-[11px] font-medium text-emerald-400">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    v{liveVersion} · {activeCount.toLocaleString("en-US")} items
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono-num text-[11px] font-medium text-[var(--text-muted)]">
                    Unpublished · {activeCount.toLocaleString("en-US")} items
                  </span>
                )}
                {pendingCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectTab("releases")}
                    className="rounded-md border border-[#D97706]/35 bg-[#D97706]/12 px-2 py-0.5 font-mono-num text-[11px] font-medium text-amber-400 hover:bg-[#D97706]/20 transition-colors cursor-pointer"
                  >
                    {pendingCount} pending {pendingCount === 1 ? "change" : "changes"}
                  </button>
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                Zero-Trust Grocery Catalog CMS · Immutable R2 OTA Publisher
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Download Bundled JSON */}
            <a
              href={getBundledExportUrl(locale, liveVersion ? "live" : "draft")}
              download={`grocery_catalog_${locale}.json`}
              title={`Download uncompressed grocery_catalog_${locale}.json formatted for Listi's bundled asset`}
              className="exec-card inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[#0284C7]/50 transition-colors"
            >
              <Download className="h-3.5 w-3.5 text-[#0284C7]" />
              <span className="hidden sm:inline">Bundled JSON</span>
            </a>

            {/* Publish Live CTA */}
            <button
              type="button"
              onClick={onOpenPublish}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#16A34A] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#15803D] transition-colors cursor-pointer"
            >
              <Rocket className="h-3.5 w-3.5" />
              <span>Publish Live</span>
            </button>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={onToggleTheme}
              title={
                theme === "dark"
                  ? "Switch to Frost Daylight mode"
                  : "Switch to Obsidian dark mode"
              }
              className="exec-card inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            {/* Signed-in Principal Badge */}
            {health && (
              <div
                title={`Authenticated via ${health.authMode}`}
                className="exec-card hidden lg:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)]"
              >
                {health.authMode === "cloudflare-access" ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <User className="h-3.5 w-3.5 text-sky-400" />
                )}
                <span className="max-w-[170px] truncate font-mono-num text-[11px]">
                  {health.principalEmail}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav
          aria-label="Catalog CMS sections"
          className="-mb-px flex items-center gap-1 overflow-x-auto border-t border-[var(--border-card)] pt-1"
        >
          {tabs.map((tab) => {
            const isSelected = activeTab === tab.id;
            const badgeClasses =
              tab.badgeTone === "red"
                ? "border-rose-500/35 bg-rose-500/12 text-rose-400"
                : tab.badgeTone === "amber"
                  ? "border-amber-500/35 bg-amber-500/12 text-amber-400"
                  : tab.badgeTone === "green"
                    ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-400"
                    : "border-[var(--border-card)] bg-[var(--bg-subtle)] text-[var(--text-muted)]";

            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`relative inline-flex shrink-0 items-center gap-2 px-3.5 py-2.5 text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
                  isSelected
                    ? "text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.badge && (
                  <span
                    className={`rounded-full border px-1.5 py-0.5 font-mono-num text-[10px] font-semibold ${badgeClasses}`}
                  >
                    {tab.badge}
                  </span>
                )}
                {isSelected && (
                  <span className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-[#0284C7]" />
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";
import type {
  AuditReport,
  HealthResponse,
  ReleasesResponse,
} from "../shared/catalog";
import { AuditTab } from "./components/AuditTab";
import { HeaderBar, type ActiveTab, type CatalogLocale } from "./components/HeaderBar";
import { InventoryTab } from "./components/InventoryTab";
import { PlaygroundTab } from "./components/PlaygroundTab";
import { ReleasesTab } from "./components/ReleasesTab";
import { fetchAudit, fetchHealth, fetchReleases } from "./lib/api";

interface ToastMessage {
  id: number;
  text: string;
  tone: "success" | "error";
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("inventory");
  const [locale, setLocale] = useState<CatalogLocale>("uk");
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    if (typeof window === "undefined") return "dark";
    const stored = window.localStorage.getItem("effloresce-catalog-theme");
    return stored === "light" ? "light" : "dark";
  });

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [audit, setAudit] = useState<AuditReport | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [releases, setReleases] = useState<ReleasesResponse | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    const html = document.documentElement;
    if (theme === "dark") {
      html.classList.add("dark");
    } else {
      html.classList.remove("dark");
    }
    window.localStorage.setItem("effloresce-catalog-theme", theme);
  }, [theme]);

  const notify = useCallback(
    (text: string, tone: "success" | "error" = "success") => {
      const id = Date.now();
      setToast({ id, text, tone });
      setTimeout(() => {
        setToast((prev) => (prev?.id === id ? null : prev));
      }, 3600);
    },
    []
  );

  const refreshGlobalState = useCallback(async () => {
    setAuditLoading(true);
    try {
      const [h, a, r] = await Promise.all([
        fetchHealth(locale),
        fetchAudit(locale),
        fetchReleases(locale),
      ]);
      setHealth(h);
      setAudit(a);
      setReleases(r);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to load catalog status",
        "error"
      );
    } finally {
      setAuditLoading(false);
    }
  }, [locale, notify]);

  useEffect(() => {
    void refreshGlobalState();
  }, [refreshGlobalState]);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <HeaderBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        locale={locale}
        onSelectLocale={setLocale}
        health={health}
        audit={audit}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onOpenPublish={() => setActiveTab("releases")}
      />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {activeTab === "inventory" && (
          <InventoryTab
            locale={locale}
            onDataMutated={() => void refreshGlobalState()}
            onNotify={notify}
          />
        )}
        {activeTab === "audit" && (
          <AuditTab
            audit={audit}
            loading={auditLoading}
            onRefresh={() => void refreshGlobalState()}
            onDataMutated={() => void refreshGlobalState()}
            onNotify={notify}
          />
        )}
        {activeTab === "playground" && (
          <PlaygroundTab locale={locale} onNotify={notify} />
        )}
        {activeTab === "releases" && (
          <ReleasesTab
            locale={locale}
            releasesData={releases}
            audit={audit}
            onJumpToAudit={() => setActiveTab("audit")}
            onPublishedOrRolledBack={() => void refreshGlobalState()}
            onNotify={notify}
          />
        )}
      </main>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50">
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl backdrop-blur-md ${
              toast.tone === "error"
                ? "border-rose-500/40 bg-rose-950/90 text-rose-200"
                : "border-emerald-500/40 bg-emerald-950/90 text-emerald-200"
            }`}
          >
            {toast.tone === "error" ? (
              <AlertCircle className="h-4 w-4 text-rose-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            )}
            <span>{toast.text}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;

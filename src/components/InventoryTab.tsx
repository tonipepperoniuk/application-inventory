import { useCallback, useEffect, useState } from "react";
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import {
  CATEGORIES,
  UNITS,
  type CatalogItem,
  type ItemsListResponse,
} from "../../shared/catalog";
import {
  archiveItem,
  bulkUpdateItems,
  createItem,
  fetchItems,
  restoreItem,
  updateItem,
} from "../lib/api";

interface InventoryTabProps {
  locale: string;
  onDataMutated: () => void;
  onNotify: (message: string, tone?: "success" | "error") => void;
}

function suggestPlural(name: string): string {
  const lower = name.trim().toLowerCase();
  if (!lower) return "";
  if (lower.endsWith("ies") && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith("s") && !lower.endsWith("ss") && lower.length > 3)
    return lower.slice(0, -1);
  if (lower.endsWith("y") && !/[aeiou]y$/.test(lower))
    return `${lower.slice(0, -1)}ies`;
  return `${lower}s`;
}

export function InventoryTab({ locale, onDataMutated, onNotify }: InventoryTabProps) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [category, setCategory] = useState("");
  const [unit, setUnit] = useState("");
  const [status, setStatus] = useState<"active" | "archived">("active");
  const [sort, setSort] = useState("name_asc");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<ItemsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [expandedSynonymId, setExpandedSynonymId] = useState<number | null>(null);
  const [synonymDraft, setSynonymDraft] = useState("");
  const [editingNameId, setEditingNameId] = useState<number | null>(null);
  const [editingNameValue, setEditingNameValue] = useState("");

  // Bulk bar state
  const [bulkCategory, setBulkCategory] = useState("");
  const [bulkUnit, setBulkUnit] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  // Add Item Modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState<string>(CATEGORIES[0]);
  const [newUnit, setNewUnit] = useState<string>("pcs");
  const [newSynonymsRaw, setNewSynonymsRaw] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchItems({
        locale,
        q: debouncedQuery,
        category,
        unit,
        status,
        sort,
        page,
        limit: 50,
      });
      setData(res);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to load catalog items",
        "error"
      );
    } finally {
      setLoading(false);
    }
  }, [locale, debouncedQuery, category, unit, status, sort, page, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const items = data?.items ?? [];

  const handleInlinePatch = async (
    item: CatalogItem,
    patch: Partial<{ name: string; category: string; unit: string; synonyms: string[] }>
  ) => {
    try {
      const res = await updateItem(item.id, patch);
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) => (it.id === item.id ? res.item : it)),
            }
          : prev
      );
      onDataMutated();
      onNotify(`Updated ${res.item.name}`, "success");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to update item",
        "error"
      );
    }
  };

  const handleArchiveOrRestore = async (item: CatalogItem) => {
    try {
      if (item.status === "active") {
        await archiveItem(item.id);
        onNotify(`Archived ${item.name}`, "success");
      } else {
        await restoreItem(item.id);
        onNotify(`Restored ${item.name}`, "success");
      }
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      await load();
      onDataMutated();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Action failed",
        "error"
      );
    }
  };

  const handleAddSynonymChip = async (item: CatalogItem, raw: string) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (parts.length === 0) return;
    const merged = Array.from(new Set([...item.synonyms, ...parts]));
    await handleInlinePatch(item, { synonyms: merged });
    setSynonymDraft("");
  };

  const handleRemoveSynonymChip = async (item: CatalogItem, syn: string) => {
    const next = item.synonyms.filter((s) => s !== syn);
    await handleInlinePatch(item, { synonyms: next });
  };

  const toggleSelectAllOnPage = () => {
    if (items.length === 0) return;
    const allSelected = items.every((it) => selectedIds.has(it.id));
    if (allSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        items.forEach((it) => next.delete(it.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        items.forEach((it) => next.add(it.id));
        return next;
      });
    }
  };

  const handleBulkAction = async (action: "update" | "archive" | "restore") => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (action === "update" && !bulkCategory && !bulkUnit) {
      onNotify("Select a category or unit for bulk update", "error");
      return;
    }

    setBulkBusy(true);
    try {
      const res = await bulkUpdateItems({
        ids,
        action,
        category: bulkCategory || undefined,
        unit: bulkUnit || undefined,
      });
      onNotify(
        `Updated ${res.updatedCount} ${res.updatedCount === 1 ? "item" : "items"}`,
        "success"
      );
      setSelectedIds(new Set());
      setBulkCategory("");
      setBulkUnit("");
      await load();
      onDataMutated();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Bulk operation failed",
        "error"
      );
    } finally {
      setBulkBusy(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const synonyms = newSynonymsRaw
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const res = await createItem({
        locale,
        name: newName.trim(),
        category: newCategory,
        unit: newUnit,
        synonyms,
        notes: newNotes.trim(),
      });
      onNotify(`Added ${res.item.name}`, "success");
      setShowAddModal(false);
      setNewName("");
      setNewSynonymsRaw("");
      setNewNotes("");
      await load();
      onDataMutated();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to create item",
        "error"
      );
    } finally {
      setCreating(false);
    }
  };

  const allPageSelected =
    items.length > 0 && items.every((it) => selectedIds.has(it.id));

  return (
    <div className="space-y-4">
      {/* Category Distribution Strip */}
      <div className="exec-card rounded-2xl p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setCategory("");
              setPage(1);
            }}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
              category === ""
                ? "bg-[#0284C7] text-white"
                : "exec-subtle text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            All Categories{" "}
            <span className="font-mono-num opacity-80">
              {Object.values(data?.categoryCounts ?? {})
                .reduce((a, b) => a + b, 0)
                .toLocaleString("en-US")}
            </span>
          </button>
          {CATEGORIES.map((cat) => {
            const count = data?.categoryCounts?.[cat] ?? 0;
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategory(active ? "" : cat);
                  setPage(1);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-[#0284C7] text-white"
                    : "exec-subtle text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {cat}{" "}
                <span className="font-mono-num opacity-75">
                  {count.toLocaleString("en-US")}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Search, Filters & Add Item Row */}
      <div className="exec-card rounded-2xl p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search item names or synonyms (e.g. courgette, squash, milk)..."
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] py-2 pl-9 pr-8 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[#0284C7] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by unit"
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] focus:border-[#0284C7] focus:outline-none"
          >
            <option value="">All Units</option>
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {u} ({data?.unitCounts?.[u] ?? 0})
              </option>
            ))}
          </select>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Sort items"
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] focus:border-[#0284C7] focus:outline-none"
          >
            <option value="name_asc">Name (A → Z)</option>
            <option value="name_desc">Name (Z → A)</option>
            <option value="category_asc">Category</option>
            <option value="unit_asc">Unit</option>
            <option value="updated_desc">Recently Updated</option>
          </select>

          <div className="exec-subtle inline-flex rounded-xl p-0.5 border border-[var(--border-card)]">
            <button
              type="button"
              onClick={() => {
                setStatus("active");
                setSelectedIds(new Set());
                setPage(1);
              }}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                status === "active"
                  ? "bg-[#0284C7] text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              Active
            </button>
            <button
              type="button"
              onClick={() => {
                setStatus("archived");
                setSelectedIds(new Set());
                setPage(1);
              }}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                status === "archived"
                  ? "bg-[#0284C7] text-white"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              Archived
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Item</span>
          </button>
        </div>
      </div>

      {/* Multi-Select Bulk Actions Bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#0284C7]/40 bg-[#0284C7]/12 px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-sky-300">
            <span className="font-mono-num rounded-md bg-[#0284C7] px-2 py-0.5 text-white">
              {selectedIds.size}
            </span>
            <span>selected</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="ml-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] underline cursor-pointer"
            >
              Clear
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkCategory}
              onChange={(e) => setBulkCategory(e.target.value)}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="">Set Category…</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={bulkUnit}
              onChange={(e) => setBulkUnit(e.target.value)}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="">Set Unit…</option>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={bulkBusy || (!bulkCategory && !bulkUnit)}
              onClick={() => void handleBulkAction("update")}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              Apply
            </button>
            {status === "active" ? (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void handleBulkAction("archive")}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/25 cursor-pointer"
              >
                <Archive className="h-3.5 w-3.5" />
                Archive
              </button>
            ) : (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void handleBulkAction("restore")}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restore
              </button>
            )}
          </div>
        </div>
      )}

      {/* High-Density Inventory Table */}
      <div className="exec-card overflow-hidden rounded-2xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-card)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                <th className="w-10 px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={toggleSelectAllOnPage}
                    aria-label="Select all items on page"
                    className="rounded border-[var(--border-strong)] accent-[#0284C7]"
                  />
                </th>
                <th className="px-3 py-2.5 font-semibold">Item Name</th>
                <th className="w-40 px-3 py-2.5 font-semibold">Category</th>
                <th className="w-32 px-3 py-2.5 font-semibold">Unit</th>
                <th className="px-3 py-2.5 font-semibold">Synonyms</th>
                <th className="w-24 px-3 py-2.5 text-right font-semibold">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]">
              {loading && !data ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-sm text-[var(--text-muted)]"
                  >
                    Loading catalog items…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-10 text-center text-sm text-[var(--text-muted)]"
                  >
                    No items match your current filters.
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const isSelected = selectedIds.has(item.id);
                  const isExpanded = expandedSynonymId === item.id;
                  const isEditingName = editingNameId === item.id;

                  return (
                    <tr
                      key={item.id}
                      className={`group transition-colors hover:bg-[var(--bg-subtle)]/60 ${
                        isSelected ? "bg-[#0284C7]/8" : ""
                      }`}
                    >
                      <td className="px-3 py-2 align-top">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.id)) next.delete(item.id);
                              else next.add(item.id);
                              return next;
                            });
                          }}
                          aria-label={`Select ${item.name}`}
                          className="mt-1 rounded border-[var(--border-strong)] accent-[#0284C7]"
                        />
                      </td>

                      {/* Name (click to inline edit) */}
                      <td className="px-3 py-2 align-top">
                        {isEditingName ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (
                                editingNameValue.trim() &&
                                editingNameValue.trim() !== item.name
                              ) {
                                void handleInlinePatch(item, {
                                  name: editingNameValue.trim(),
                                });
                              }
                              setEditingNameId(null);
                            }}
                            className="flex items-center gap-1"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={editingNameValue}
                              onChange={(e) => setEditingNameValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") setEditingNameId(null);
                              }}
                              className="w-full rounded-md border border-[#0284C7] bg-[var(--bg-card-elevated)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] focus:outline-none"
                            />
                            <button
                              type="submit"
                              className="rounded-md bg-[#0284C7] p-1 text-white cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNameId(item.id);
                              setEditingNameValue(item.name);
                            }}
                            title="Click to rename"
                            className="text-left font-medium text-[var(--text-primary)] hover:text-[#0284C7] transition-colors cursor-pointer"
                          >
                            {item.name}
                          </button>
                        )}
                      </td>

                      {/* Inline Category Dropdown */}
                      <td className="px-3 py-2 align-top">
                        <select
                          value={item.category}
                          onChange={(e) =>
                            void handleInlinePatch(item, {
                              category: e.target.value,
                            })
                          }
                          className="w-full rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] focus:border-[#0284C7] focus:bg-[var(--bg-card-elevated)] focus:outline-none cursor-pointer"
                        >
                          {CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Inline Unit Dropdown */}
                      <td className="px-3 py-2 align-top">
                        <select
                          value={item.unit}
                          onChange={(e) =>
                            void handleInlinePatch(item, {
                              unit: e.target.value,
                            })
                          }
                          className="w-full rounded-lg border border-transparent bg-transparent px-1.5 py-1 font-mono-num text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] focus:border-[#0284C7] focus:bg-[var(--bg-card-elevated)] focus:outline-none cursor-pointer"
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Synonyms Chip Cell */}
                      <td className="px-3 py-2 align-top">
                        <div className="flex flex-wrap items-center gap-1">
                          {item.synonyms.length === 0 ? (
                            <span className="text-[11px] italic text-amber-400/80">
                              No synonyms
                            </span>
                          ) : (
                            item.synonyms.map((syn) => (
                              <span
                                key={syn}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-card)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                              >
                                {syn}
                                {isExpanded && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleRemoveSynonymChip(item, syn)
                                    }
                                    className="text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                                  >
                                    <X className="h-2.5 w-2.5" />
                                  </button>
                                )}
                              </span>
                            ))
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setExpandedSynonymId(isExpanded ? null : item.id);
                              setSynonymDraft("");
                            }}
                            className="inline-flex items-center gap-0.5 rounded-md border border-dashed border-[var(--border-strong)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:border-[#0284C7] hover:text-[#0284C7] cursor-pointer"
                          >
                            <Tag className="h-2.5 w-2.5" />
                            {isExpanded ? "Done" : "Edit"}
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={synonymDraft}
                              onChange={(e) => setSynonymDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void handleAddSynonymChip(item, synonymDraft);
                                }
                              }}
                              placeholder="Add synonym (Enter)…"
                              className="w-48 rounded-md border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] px-2 py-1 text-[11px] text-[var(--text-primary)] focus:border-[#0284C7] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                void handleAddSynonymChip(item, synonymDraft)
                              }
                              className="rounded-md bg-[#0284C7] px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
                            >
                              Add
                            </button>
                            {item.synonyms.length === 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleAddSynonymChip(
                                    item,
                                    suggestPlural(item.name)
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-1 text-[11px] font-medium text-amber-400 hover:bg-amber-500/20 cursor-pointer"
                              >
                                <Sparkles className="h-3 w-3" />
                                Add "{suggestPlural(item.name)}"
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Row Actions */}
                      <td className="px-3 py-2 text-right align-top">
                        <button
                          type="button"
                          onClick={() => void handleArchiveOrRestore(item)}
                          title={
                            item.status === "active"
                              ? "Archive item (reversible)"
                              : "Restore item to active catalog"
                          }
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                            item.status === "active"
                              ? "text-[var(--text-muted)] hover:bg-rose-500/12 hover:text-rose-400"
                              : "text-emerald-400 hover:bg-emerald-500/15"
                          }`}
                        >
                          {item.status === "active" ? (
                            <>
                              <Archive className="h-3 w-3" />
                              Archive
                            </>
                          ) : (
                            <>
                              <RotateCcw className="h-3 w-3" />
                              Restore
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {data && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-card)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
            <span className="font-mono-num">
              Showing{" "}
              {data.total === 0 ? 0 : (data.page - 1) * data.limit + 1}–
              {Math.min(data.page * data.limit, data.total)} of{" "}
              {data.total.toLocaleString("en-US")} items
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="exec-subtle inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <span className="font-mono-num px-2">
                Page {data.page} / {data.totalPages}
              </span>
              <button
                type="button"
                disabled={page >= data.totalPages}
                onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
                className="exec-subtle inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add Item Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="exec-card-elevated w-full max-w-md rounded-2xl p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[var(--border-card)] pb-3">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Add Catalog Item
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  Item Name (Title Case, max 48 chars)
                </label>
                <input
                  type="text"
                  required
                  maxLength={48}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Organic Oat Milk"
                  className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)] focus:border-[#0284C7] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    Category
                  </label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[#0284C7] focus:outline-none"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    Unit
                  </label>
                  <select
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num text-xs text-[var(--text-primary)] focus:border-[#0284C7] focus:outline-none"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  Synonyms (comma-separated, lowercase)
                </label>
                <input
                  type="text"
                  value={newSynonymsRaw}
                  onChange={(e) => setNewSynonymsRaw(e.target.value)}
                  placeholder="e.g. oat drink, barista oat milk"
                  className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[#0284C7] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Internal editorial note"
                  className="mt-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[#0284C7] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-xl px-3.5 py-2 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || !newName.trim()}
                  className="rounded-xl bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                >
                  {creating ? "Adding…" : "Create Item"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

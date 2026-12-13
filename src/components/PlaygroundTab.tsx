import { useState } from "react";
import { FlaskConical, Play, RotateCcw } from "lucide-react";
import type { MatchStage, MatchTestResponse } from "../../shared/catalog";
import { runMatchTest } from "../lib/api";

interface PlaygroundTabProps {
  locale: string;
  onNotify: (message: string, tone?: "success" | "error") => void;
}

const SAMPLE_WEEKLY_SHOP = [
  "2x semi skimmed milk",
  "500g chicken thighs",
  "frozen peas",
  "acorn squash",
  "courgette",
  "sourdough loaf",
  "fairy liquid",
  "weetabix",
  "canned chopped tomatoes",
  "greek yoghurt",
].join("\n");

const SAMPLE_EDGE_CASES = [
  "peas",
  "frozen peas",
  "sweet potato",
  "butternut squash",
  "2 tins of tuna",
  "fresh basil",
  "olive oil",
  "baby wipes",
  "unknown mystery widget",
].join("\n");

const STAGE_STYLES: Record<MatchStage, string> = {
  exact: "border-emerald-500/35 bg-emerald-500/12 text-emerald-400",
  synonym: "border-sky-500/35 bg-sky-500/12 text-sky-400",
  phrase: "border-violet-500/35 bg-violet-500/12 text-violet-300",
  token: "border-amber-500/35 bg-amber-500/12 text-amber-400",
  unmatched: "border-rose-500/35 bg-rose-500/12 text-rose-400",
};

export function PlaygroundTab({ locale, onNotify }: PlaygroundTabProps) {
  const [text, setText] = useState(SAMPLE_WEEKLY_SHOP);
  const [result, setResult] = useState<MatchTestResponse | null>(null);
  const [running, setRunning] = useState(false);

  const handleRun = async (inputText = text) => {
    const lines = inputText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setResult(null);
      return;
    }

    setRunning(true);
    try {
      const res = await runMatchTest(lines, locale);
      setResult(res);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to run matcher",
        "error"
      );
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left: Input Editor */}
      <div className="exec-card flex flex-col rounded-2xl p-4 lg:col-span-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-[#0284C7]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Shopping List Input
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setText(SAMPLE_WEEKLY_SHOP);
                void handleRun(SAMPLE_WEEKLY_SHOP);
              }}
              className="exec-subtle rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              UK Shop
            </button>
            <button
              type="button"
              onClick={() => {
                setText(SAMPLE_EDGE_CASES);
                void handleRun(SAMPLE_EDGE_CASES);
              }}
              className="exec-subtle rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Edge Cases
            </button>
            <button
              type="button"
              onClick={() => {
                setText("");
                setResult(null);
              }}
              title="Clear"
              className="exec-subtle rounded-lg p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <p className="mt-1.5 text-xs text-[var(--text-muted)]">
          Tests Listi&apos;s exact 4-stage aisle matcher (
          <span className="font-mono-num">
            exact → synonym → phrase → token
          </span>
          ) against your live D1 draft.
        </p>

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={12}
          placeholder="Paste shopping list items, one per line..."
          className="mt-3 flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card-elevated)] p-3 font-mono-num text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[#0284C7] focus:outline-none"
        />

        <div className="mt-3 flex items-center justify-end">
          <button
            type="button"
            disabled={running || !text.trim()}
            onClick={() => void handleRun()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            {running ? "Matching…" : "Run Matcher"}
          </button>
        </div>
      </div>

      {/* Right: Results Table */}
      <div className="exec-card overflow-hidden rounded-2xl lg:col-span-7">
        <div className="flex items-center justify-between border-b border-[var(--border-card)] px-4 py-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Aisle Resolution Results
          </h2>
          {result && (
            <span className="font-mono-num text-xs text-[var(--text-muted)]">
              Matched{" "}
              <strong className="text-emerald-400">
                {result.matchedCount}
              </strong>{" "}
              / {result.totalLines}
            </span>
          )}
        </div>

        {!result ? (
          <div className="p-10 text-center text-xs text-[var(--text-muted)]">
            Click <strong>Run Matcher</strong> to see how Listi categorizes each
            line against your current D1 draft.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-card)] bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="px-3.5 py-2.5">Input</th>
                  <th className="px-3.5 py-2.5">Rule</th>
                  <th className="px-3.5 py-2.5">Matched Item</th>
                  <th className="px-3.5 py-2.5">Aisle</th>
                  <th className="px-3.5 py-2.5">Unit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-card)]">
                {result.results.map((row, idx) => (
                  <tr
                    key={`${row.input}-${idx}`}
                    className="hover:bg-[var(--bg-subtle)]/40"
                  >
                    <td className="px-3.5 py-2.5">
                      <div className="font-medium text-[var(--text-primary)]">
                        {row.input}
                      </div>
                      {row.normalizedInput !== row.input.toLowerCase() && (
                        <div className="font-mono-num text-[10px] text-[var(--text-muted)]">
                          → {row.normalizedInput}
                        </div>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={`inline-flex rounded-md border px-1.5 py-0.5 font-mono-num text-[10px] font-semibold uppercase ${
                          STAGE_STYLES[row.stage]
                        }`}
                      >
                        {row.stage}
                      </span>
                      {row.matchedText && row.stage !== "exact" && (
                        <div className="mt-0.5 font-mono-num text-[10px] text-[var(--text-muted)]">
                          &ldquo;{row.matchedText}&rdquo;
                        </div>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 font-medium text-[var(--text-primary)]">
                      {row.item ? (
                        row.item.name
                      ) : (
                        <span className="italic text-[var(--text-muted)]">
                          No match
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-2.5 text-[var(--text-secondary)]">
                      {row.item?.category || "—"}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono-num text-[var(--text-muted)]">
                      {row.item?.unit || "—"}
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

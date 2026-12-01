"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

import type { DependencyInfo } from "../../services/analysis.service";

const EASE = [0.23, 1, 0.32, 1] as const;

type LevelId = "direct" | "second" | "far";

// A level is how many import hops separate a file from the one being changed.
const LEVELS: { id: LevelId; label: string; hint: string; color: string; match: (distance: number) => boolean }[] = [
  { id: "direct", label: "Direct", hint: "Imports this file", color: "var(--sev-high)", match: (d) => d === 1 },
  { id: "second", label: "2 hops", hint: "Through one other file", color: "var(--sev-medium)", match: (d) => d === 2 },
  { id: "far", label: "3+ hops", hint: "Through a longer chain", color: "var(--faint)", match: (d) => d >= 3 },
];

const levelOf = (distance: number) => LEVELS.find((level) => level.match(distance)) ?? LEVELS[2]!;

const base = (path: string) => path.split("/").pop() ?? path;

// The reach of a change, grouped by distance: who imports this file, who imports those, and so on.
// Levels describe reach through imports, not how risky a change is.
export function ImpactLevels({ info, onSelect }: { info: DependencyInfo; onSelect: (file: string) => void }) {
  const [filter, setFilter] = useState<LevelId | null>(null);

  const shown = info.impacted.length;
  const counts = LEVELS.map((level) => info.impacted.filter((item) => level.match(item.distance)).length);
  const rows = info.impacted.filter((item) => !filter || levelOf(item.distance).id === filter);

  return (
    <section className="mt-8" aria-label="Impact of changing this file">
      <h3 className="h-section">Impact if this file changes</h3>

      {info.impactedTotal === 0 ? (
        <p className="mt-4 rounded-md border border-line bg-surface px-4 py-5 text-[14px] leading-6 text-dim">
          No other indexed file imports this one, so changing it does not reach any other file.
        </p>
      ) : (
        <>
          <p className="mt-4 text-[14px] text-dim">
            <span className="tnum font-display text-[28px] font-semibold leading-none text-fg">{info.impactedTotal}</span>{" "}
            file{info.impactedTotal === 1 ? "" : "s"} can be reached from here.
          </p>

          <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
            {LEVELS.map((level, index) => (
              <motion.div
                key={level.id}
                className="h-full"
                style={{ background: level.color }}
                initial={{ width: 0 }}
                animate={{ width: `${shown ? (counts[index]! / shown) * 100 : 0}%` }}
                transition={{ duration: 0.6, ease: EASE, delay: 0.1 + index * 0.08 }}
              />
            ))}
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-3" role="group" aria-label="Filter by level">
            {LEVELS.map((level, index) => {
              const active = filter === level.id;
              return (
                <button
                  key={level.id}
                  type="button"
                  aria-pressed={active}
                  disabled={counts[index] === 0}
                  onClick={() => setFilter(active ? null : level.id)}
                  className={`rounded-md border px-3.5 py-3 text-left transition-[transform,border-color,background-color] duration-200 hover:-translate-y-0.5 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0 ${
                    active ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-line-strong"
                  }`}
                >
                  <span className="flex items-center gap-2 text-[13px] font-medium text-fg">
                    <span className="h-2 w-2 rounded-full" style={{ background: level.color }} aria-hidden />
                    {level.label}
                  </span>
                  <span className="tnum mt-1.5 block font-display text-[26px] font-semibold leading-none text-fg">{counts[index]}</span>
                  <span className="mt-1.5 block text-[12px] leading-4 text-faint">{level.hint}</span>
                </button>
              );
            })}
          </div>

          <ul className="mt-5 divide-y divide-line border-y border-line">
            <AnimatePresence initial={false} mode="popLayout">
              {rows.map((item, index) => {
                const level = levelOf(item.distance);
                return (
                  <motion.li
                    key={item.file}
                    layout="position"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.24, ease: EASE, delay: Math.min(index, 10) * 0.03 }}
                    className="grid gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_6.5rem] sm:items-baseline sm:gap-4"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelect(item.file)}
                        title={item.file}
                        className="block max-w-full truncate text-left font-mono text-[13px] text-fg underline-offset-4 hover:underline focus-visible:underline"
                      >
                        {item.file}
                      </button>
                      <p className="mt-0.5 truncate text-[12px] text-faint">
                        {item.distance === 1 ? "Imports this file directly" : `Reached through ${base(item.via)}`}
                      </p>
                    </div>
                    <span className="flex items-center gap-1.5 text-[12px] sm:justify-end" style={{ color: level.color }}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: level.color }} aria-hidden />
                      {level.label}
                    </span>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>

          {info.impactedTotal > shown && (
            <p className="mt-2 text-[12px] text-faint">
              Showing the nearest {shown} of {info.impactedTotal}. The level counts cover only these.
            </p>
          )}
        </>
      )}

      <p className="mt-4 text-[12px] leading-5 text-faint">Levels count import hops from this file. They show how far a change reaches, not how risky it is.</p>
    </section>
  );
}

"use client";

import { useState } from "react";
import { Pause, Play } from "lucide-react";

export type SceneStepState = "queued" | "running" | "complete" | "failed";

type Props = {
  /** State of each pipeline step, in order: download, parse, chunk, embed, save. */
  steps: [SceneStepState, SceneStepState, SceneStepState, SceneStepState, SceneStepState];
  /** Every step done: the whole flow loops as an ambient picture of the index. */
  complete: boolean;
  label: string;
};

// Code lines in the source file: [indent, width].
const LINES: [number, number][] = [
  [0, 34], [6, 26], [6, 38], [12, 20], [6, 30], [0, 18], [0, 36], [6, 24],
];

const COLS = 5;
const ROWS = 6;

// The indexing pipeline as a looping animation, drawn in SVG so it stays sharp and follows the theme:
// a source file downloads, a scan line parses it, chunks travel across, vectors light up in the
// index, and the index is outlined as it saves. Only the running step moves while indexing; once
// complete the whole flow loops. It can be paused, and rests under reduced motion.
export function PipelineScene({ steps, complete, label }: Props) {
  const [paused, setPaused] = useState(false);
  const [download, parse, chunk, embed, save] = steps;

  return (
    <div className="scene-frame relative overflow-hidden rounded-md border border-line bg-surface">
      <svg
        viewBox="0 0 240 120"
        role="img"
        aria-label={label}
        className="scene block h-auto w-full"
        data-paused={paused}
        data-ambient={complete}
      >
        {/* Download: the source file and its lines typing in */}
        <g data-state={download}>
          <rect x="14" y="14" width="62" height="92" rx="5" fill="var(--surface-2)" stroke="var(--line-strong)" />
          <path d="M14 26h62" stroke="var(--line-strong)" />
          <circle cx="21" cy="20" r="1.8" fill="var(--sky)" />
          <circle cx="27" cy="20" r="1.8" fill="var(--line-strong)" />
          <circle cx="33" cy="20" r="1.8" fill="var(--line-strong)" />
          {LINES.map(([indent, width], i) => (
            <rect
              key={i}
              className="scene-line"
              x={21 + indent}
              y={33 + i * 9}
              width={width}
              height="3.2"
              rx="1.6"
              fill={i % 3 === 0 ? "var(--sky)" : "var(--faint)"}
              opacity={i % 3 === 0 ? 0.85 : 0.5}
              style={{ animationDelay: `${i * 140}ms` }}
            />
          ))}
        </g>

        {/* Parse: a scan line sweeping the file */}
        <g data-state={parse}>
          <g className="scene-scan">
            <rect x="15" y="29" width="60" height="7" fill="var(--mint)" opacity="0.18" />
            <rect x="15" y="35" width="60" height="1.2" fill="var(--mint)" />
          </g>
        </g>

        {/* Chunk: pieces of the file travelling to the index */}
        <g data-state={chunk}>
          <path d="M80 60h78" stroke="var(--line-strong)" strokeDasharray="2 3" />
          {[0, 1, 2].map((i) => (
            <rect
              key={i}
              className="scene-chunk"
              x="82"
              y="54"
              width="16"
              height="12"
              rx="2.5"
              fill="var(--amber)"
              style={{ ["--rest" as string]: `${i * 24}px`, animationDelay: `${i * 800}ms` }}
            />
          ))}
        </g>

        {/* Embed: a grid of vectors lighting up */}
        <g data-state={embed}>
          {Array.from({ length: COLS * ROWS }, (_, n) => {
            const c = n % COLS;
            const r = Math.floor(n / COLS);
            return (
              <circle
                key={n}
                className="scene-dot"
                cx={176 + c * 12.5}
                cy={28 + r * 12.8}
                r="2.7"
                fill="var(--coral)"
                style={{ animationDelay: `${(c + r) * 110}ms` }}
              />
            );
          })}
        </g>

        {/* Save: the index outlined as it is written */}
        <g data-state={save}>
          <rect
            className="scene-save"
            x="166"
            y="18"
            width="70"
            height="84"
            rx="6"
            fill="none"
            stroke="var(--rose)"
            strokeWidth="1.5"
            pathLength={100}
            strokeDasharray="100"
          />
        </g>
      </svg>

      <button
        type="button"
        onClick={() => setPaused((p) => !p)}
        aria-label={paused ? "Play the pipeline animation" : "Pause the pipeline animation"}
        aria-pressed={paused}
        className="press absolute bottom-2 left-[50%] grid h-7 w-7 -translate-x-1/2 place-items-center rounded-sm border border-line bg-bg/85 text-dim hover:text-fg motion-reduce:hidden"
      >
        {paused ? <Play size={12} aria-hidden /> : <Pause size={12} aria-hidden />}
      </button>
    </div>
  );
}

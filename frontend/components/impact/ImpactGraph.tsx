"use client";

import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { motion } from "framer-motion";
import { RotateCcw } from "lucide-react";

import type { DependencyInfo } from "../../services/analysis.service";

const EASE = [0.23, 1, 0.32, 1] as const;
const MAX_PER_COLUMN = 10;
const ROW = 28;
const COL_W = 184;
const GAP = 56;
const BOX_H = 22;
const DRAG_THRESHOLD = 4;

const base = (path: string) => path.split("/").pop() ?? path;
const colorOf = (distance: number) => (distance === 0 ? "var(--accent)" : distance === 1 ? "var(--sev-high)" : distance === 2 ? "var(--sev-medium)" : "var(--faint)");
// Columns are import hops from the changed file; everything 3 or more hops away shares the last column.
const columnOf = (distance: number) => Math.min(distance, 3);

type Node = { file: string; via: string; distance: number; x: number; y: number };
type Offsets = Record<string, { dx: number; dy: number }>;
type Drag = { file: string; startX: number; startY: number; originDx: number; originDy: number; moved: boolean };

// The changed file on the left and everything that can reach it, one column per import hop.
// Each line runs from a file to the file it imports on the way to the changed one.
// Boxes can be dragged anywhere in the canvas; their lines follow. Click a box to centre on it.
export function ImpactGraph({ info, onSelect }: { info: DependencyInfo; onSelect: (file: string) => void }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [offsets, setOffsets] = useState<Offsets>({});
  const [draggingFile, setDraggingFile] = useState<string | null>(null);

  const layout = useMemo(() => {
    const columns: DependencyInfo["impacted"][] = [[], [], []];
    for (const item of info.impacted) columns[columnOf(item.distance) - 1]!.push(item);
    const kept = columns.map((column) => column.slice(0, MAX_PER_COLUMN));
    const hidden = columns.reduce((sum, column, i) => sum + column.length - kept[i]!.length, 0);
    const rows = Math.max(1, ...kept.map((column) => column.length));
    const height = rows * ROW + 24;
    const width = 4 * COL_W + 3 * GAP;

    const nodes = new Map<string, Node>();
    nodes.set(info.file, { file: info.file, via: info.file, distance: 0, x: 0, y: height / 2 });
    kept.forEach((column, c) => {
      const step = (height - 24) / Math.max(column.length, 1);
      column.forEach((item, i) => {
        nodes.set(item.file, { ...item, x: (c + 1) * (COL_W + GAP), y: 12 + step * (i + 0.5) });
      });
    });
    return { nodes: [...nodes.values()], height, width, hidden };
  }, [info]);

  const placed = useMemo(() => {
    const map = new Map<string, Node>();
    for (const node of layout.nodes) {
      const o = offsets[node.file];
      map.set(node.file, o ? { ...node, x: node.x + o.dx, y: node.y + o.dy } : node);
    }
    return map;
  }, [layout.nodes, offsets]);

  const moved = Object.keys(offsets).length > 0;

  // Pointer position in the svg's own coordinate space, so dragging stays accurate when the graph is scaled.
  const toSvg = (event: ReactPointerEvent) => {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) return null;
    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    return point.matrixTransform(matrix.inverse());
  };

  const onDown = (event: ReactPointerEvent<SVGGElement>, file: string) => {
    if (event.button !== 0) return;
    const at = toSvg(event);
    if (!at) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const o = offsets[file];
    drag.current = { file, startX: at.x, startY: at.y, originDx: o?.dx ?? 0, originDy: o?.dy ?? 0, moved: false };
  };

  const onMove = (event: ReactPointerEvent<SVGGElement>, home: Node) => {
    const state = drag.current;
    const at = toSvg(event);
    if (!state || !at || state.file !== home.file) return;
    const dx = at.x - state.startX;
    const dy = at.y - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!state.moved) {
      state.moved = true;
      setDraggingFile(home.file);
    }
    // Keep the whole box inside the canvas.
    const nextDx = Math.min(layout.width - COL_W - home.x, Math.max(-home.x, state.originDx + dx));
    const nextDy = Math.min(layout.height - BOX_H / 2 - home.y, Math.max(BOX_H / 2 - home.y, state.originDy + dy));
    setOffsets((prev) => ({ ...prev, [home.file]: { dx: nextDx, dy: nextDy } }));
  };

  const onUp = (event: ReactPointerEvent<SVGGElement>, home: Node) => {
    const state = drag.current;
    drag.current = null;
    setDraggingFile(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    // A press that never travelled is a click: move the graph to that file.
    if (state && !state.moved && home.distance !== 0) onSelect(home.file);
  };

  if (info.impacted.length === 0) return <p className="py-6 text-center text-[13px] text-faint">Nothing at this level.</p>;

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-3 text-[12px] text-faint">
        <span>Drag a box to move it. Click one to centre on it.</span>
        {moved && (
          <button
            type="button"
            onClick={() => setOffsets({})}
            className="inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-dim hover:bg-surface-2 hover:text-fg"
          >
            <RotateCcw className="h-3 w-3" aria-hidden /> Reset layout
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          style={{ minWidth: 760 }}
          className="w-full select-none text-fg"
          role="group"
          aria-label={`Files that can be reached from ${info.file}, by import hops`}
        >
          {layout.nodes.map((home, i) => {
            const node = placed.get(home.file)!;
            const parent = placed.get(node.via);
            if (node.distance === 0 || !parent || parent === node) return null;
            const x1 = parent.x + COL_W;
            const x2 = node.x;
            const mid = (x1 + x2) / 2;
            return (
              <motion.path
                key={`e-${node.file}`}
                d={`M${x1} ${parent.y} C${mid} ${parent.y} ${mid} ${node.y} ${x2} ${node.y}`}
                fill="none"
                stroke={colorOf(node.distance)}
                strokeOpacity={0.55}
                strokeWidth={1.25}
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.5, ease: EASE, delay: 0.1 + Math.min(i, 20) * 0.015 }}
              />
            );
          })}
          {layout.nodes.map((home, i) => {
            const node = placed.get(home.file)!;
            const label = base(node.file);
            const max = Math.floor((COL_W - 18) / 6.8);
            const isRoot = node.distance === 0;
            const active = draggingFile === node.file;
            return (
              <motion.g
                key={node.file}
                tabIndex={0}
                role="button"
                aria-label={isRoot ? `${node.file}, the changed file` : `Centre the graph on ${node.file}`}
                style={{ cursor: active ? "grabbing" : "grab", touchAction: "none" }}
                onPointerDown={(event) => onDown(event, node.file)}
                onPointerMove={(event) => onMove(event, home)}
                onPointerUp={(event) => onUp(event, home)}
                onPointerCancel={(event) => onUp(event, home)}
                onKeyDown={(event) => {
                  if ((event.key === "Enter" || event.key === " ") && !isRoot) {
                    event.preventDefault();
                    onSelect(node.file);
                  }
                }}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.3, ease: EASE, delay: Math.min(i, 20) * 0.015 }}
              >
                <title>{node.file}</title>
                <rect
                  x={node.x}
                  y={node.y - BOX_H / 2}
                  width={COL_W}
                  height={BOX_H}
                  rx={5}
                  fill="var(--surface)"
                  stroke={colorOf(node.distance)}
                  strokeWidth={isRoot || active ? 1.75 : 1}
                />
                <text x={node.x + 9} y={node.y + 4} fontSize={11.5} className="fill-current font-mono" pointerEvents="none">
                  {label.length > max ? `${label.slice(0, max - 1)}…` : label}
                </text>
              </motion.g>
            );
          })}
        </svg>
      </div>
      {layout.hidden > 0 && (
        <p className="mt-2 text-[12px] text-faint">
          Showing the first {MAX_PER_COLUMN} files per column. {layout.hidden} more are in the list.
        </p>
      )}
    </div>
  );
}

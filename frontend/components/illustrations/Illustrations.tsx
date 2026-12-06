// Small product illustrations. One drawing language everywhere: 1.25px graphite linework on
// surface fills, code drawn as rounded bars, and exactly one element in the accent, the thing
// the drawing is about. All decorative: callers pair them with real text, so they are aria-hidden.

const S = { stroke: "var(--line-strong)", strokeWidth: 1.25, fill: "var(--surface)" } as const
const bar = "var(--line-strong)"

function Sheet({ x, y, w = 64, h = 80, lines = [0.7, 0.45, 0.85, 0.55, 0.6], hit = -1, opacity = 1 }: { x: number; y: number; w?: number; h?: number; lines?: number[]; hit?: number; opacity?: number }) {
  return (
    <g opacity={opacity}>
      <path d={`M${x} ${y + 4}a4 4 0 0 1 4-4h${w - 18}l14 14v${h - 18}a4 4 0 0 1-4 4h-${w - 4}a4 4 0 0 1-4-4z`} {...S} />
      <path d={`M${x + w - 14} ${y}v10a4 4 0 0 0 4 4h10`} fill="none" stroke={S.stroke} strokeWidth={S.strokeWidth} />
      {hit >= 0 && <rect x={x + 1} y={y + 18 + hit * 10} width={w - 2} height={11} fill="var(--accent-soft)" />}
      {lines.map((l, i) => (
        <rect
          key={i}
          x={x + 9 + (i === 2 || i === 3 ? 6 : 0)}
          y={y + 22 + i * 10}
          width={(w - 24) * l}
          height={3.5}
          rx={1.75}
          fill={i === hit ? "var(--accent)" : bar}
        />
      ))}
    </g>
  )
}

// Asset 5: a repository folder being organized into an indexed structure.
export function ImportIllustration({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 260 120" className={className} aria-hidden fill="none">
      <path d="M14 34a5 5 0 0 1 5-5h22l7 7h36a5 5 0 0 1 5 5v52a5 5 0 0 1-5 5H19a5 5 0 0 1-5-5z" {...S} />
      {[48, 58, 68, 78].map((y, i) => (
        <rect key={y} x={26 + (i % 2) * 6} y={y} width={[38, 26, 44, 30][i]} height={3.5} rx={1.75} fill={bar} />
      ))}
      <path d="M100 63h46" stroke="var(--accent)" strokeWidth="1.25" className="flow-dash" />
      <path d="M142 59l5 4-5 4" stroke="var(--accent)" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i}>
          <rect x={160} y={22 + i * 17} width={86} height={12} rx={3} {...S} stroke={i === 2 ? "var(--accent)" : S.stroke} />
          <rect x={166} y={26.5 + i * 17} width={6} height={3} rx={1} fill={i === 2 ? "var(--accent)" : bar} />
          <rect x={177} y={26.5 + i * 17} width={[44, 30, 52, 36, 24][i]} height={3} rx={1.5} fill={bar} />
        </g>
      ))}
    </svg>
  )
}

// Asset 6: an empty workspace, layered file outlines.
export function EmptyWorkspaceIllustration({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 120" className={className} aria-hidden fill="none">
      <Sheet x={44} y={22} opacity={0.45} lines={[0.6, 0.4, 0.7]} />
      <Sheet x={68} y={14} opacity={0.75} lines={[0.5, 0.8, 0.4, 0.6]} />
      <Sheet x={94} y={6} lines={[0.7, 0.45, 0.85, 0.55, 0.6, 0.4]} hit={2} h={96} />
      <path d="M20 110h160" stroke="var(--line)" strokeWidth="1.25" strokeDasharray="2 4" />
    </svg>
  )
}

// Asset 7: a search that found nothing.
export function EmptySearchIllustration({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 110" className={className} aria-hidden fill="none">
      <Sheet x={30} y={10} lines={[0.7, 0.45, 0.8, 0.5, 0.6]} opacity={0.7} />
      <circle cx="104" cy="66" r="20" fill="var(--bg)" stroke="var(--accent)" strokeWidth="1.5" />
      <path d="M118.5 80.5l14 14" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M96 66h16" stroke="var(--faint)" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 4" />
    </svg>
  )
}

// Asset 8: error states. "index" an indexing failure, "repo" an unavailable repository, "page" a missing page.
export function ErrorIllustration({ kind, className = "" }: { kind: "index" | "repo" | "page"; className?: string }) {
  if (kind === "index") {
    return (
      <svg viewBox="0 0 160 110" className={className} aria-hidden fill="none">
        {[0, 1, 2, 3].map((i) => (
          <g key={i}>
            <rect x={30} y={14 + i * 22} width={100} height={14} rx={3} {...S} stroke={i === 2 ? "var(--err)" : S.stroke} strokeDasharray={i === 2 ? "3 3" : undefined} />
            <rect x={38} y={19.5 + i * 22} width={i === 2 ? 30 : [56, 44, 0, 62][i]} height={3} rx={1.5} fill={i === 2 ? "var(--err)" : bar} />
          </g>
        ))}
        <path d="M134 58l10 0" stroke="var(--err)" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    )
  }
  if (kind === "repo") {
    return (
      <svg viewBox="0 0 160 110" className={className} aria-hidden fill="none">
        <path d="M34 30a5 5 0 0 1 5-5h22l7 7h53a5 5 0 0 1 5 5v50a5 5 0 0 1-5 5H39a5 5 0 0 1-5-5z" {...S} />
        <rect x="68" y="54" width="24" height="18" rx="3" fill="var(--bg)" stroke="var(--err)" strokeWidth="1.5" />
        <path d="M73 54v-5a7 7 0 0 1 14 0v5" stroke="var(--err)" strokeWidth="1.5" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 200 110" className={className} aria-hidden fill="none">
      <Sheet x={68} y={8} h={92} lines={[0.7, 0.45, 0.85, 0.55, 0.6, 0.4]} />
      <rect x={69} y={56} width={62} height={11} fill="var(--bg)" />
      <path d="M72 61.5h56" stroke="var(--accent)" strokeWidth="1.25" strokeDasharray="2 4" />
      <path d="M40 61.5h22M138 61.5h22" stroke="var(--line)" strokeWidth="1.25" />
    </svg>
  )
}

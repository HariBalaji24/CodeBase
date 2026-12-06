// Asset 4 (compact): an answer sentence with two citation markers, each joined by a precise
// line to the highlighted lines it came from in a different file. Used on the auth screens.
export function CitationDiagram({ className = "" }: { className?: string }) {
  const bar = "var(--line-strong)"
  const file = (x: number, y: number, name: string, hit: number, lines: number[]) => (
    <g>
      <rect x={x} y={y} width="150" height="112" rx="8" fill="var(--surface)" stroke="var(--line-strong)" />
      <text x={x + 12} y={y + 20} fontFamily="var(--font-mono)" fontSize="9.5" fill="var(--dim)">
        {name}
      </text>
      <path d={`M${x} ${y + 30}h150`} stroke="var(--line)" />
      {lines.map((w, i) => (
        <g key={i}>
          {i === hit && <rect x={x + 1} y={y + 38 + i * 12} width="148" height="12" fill="var(--accent-soft)" />}
          {i === hit && <rect x={x + 1} y={y + 38 + i * 12} width="2" height="12" fill="var(--accent)" />}
          <text x={x + 10} y={y + 47 + i * 12} fontFamily="var(--font-mono)" fontSize="7.5" fill={i === hit ? "var(--accent-text)" : "var(--faint)"}>
            {28 + i}
          </text>
          <rect x={x + 28} y={y + 42 + i * 12} width={w} height="4" rx="2" fill={i === hit ? "var(--accent)" : bar} opacity={i === hit ? 0.9 : 1} />
        </g>
      ))}
    </g>
  )
  return (
    <svg viewBox="0 0 400 300" className={className} aria-hidden fill="none">
      {/* the answer */}
      <rect x="20" y="24" width="360" height="74" rx="8" fill="var(--surface)" stroke="var(--line-strong)" />
      <rect x="36" y="42" width="140" height="5" rx="2.5" fill="var(--dim)" />
      <rect x="182" y="40" width="14" height="10" rx="2.5" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="0.8" />
      <text x="189" y="48" textAnchor="middle" fontFamily="var(--font-mono)" fontSize="7" fill="var(--accent-text)">1</text>
      <rect x="202" y="42" width="120" height="5" rx="2.5" fill="var(--dim)" />
      <rect x="36" y="58" width="190" height="5" rx="2.5" fill={bar} />
      <rect x="232" y="56" width="14" height="10" rx="2.5" fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth="0.8" />
      <text x="239" y="64" textAnchor="middle" fontFamily="var(--font-mono)" fontSize="7" fill="var(--accent-text)">2</text>
      <rect x="36" y="74" width="96" height="5" rx="2.5" fill={bar} />

      {/* connectors */}
      <path d="M189 50 V118 Q189 126 181 126 H103 Q95 126 95 134 V214" stroke="var(--accent)" strokeWidth="1.1" className="flow-dash" />
      <path d="M239 66 V128 Q239 136 247 136 H297 Q305 136 305 144 V190" stroke="var(--accent)" strokeWidth="1.1" className="flow-dash" />
      <circle cx="95" cy="214" r="2.5" fill="var(--accent)" />
      <circle cx="305" cy="190" r="2.5" fill="var(--accent)" />

      {file(20, 150, "auth.middleware.ts", 4, [70, 92, 54, 80, 96, 40, 66])}
      {file(230, 150, "auth.service.ts", 2, [84, 60, 100, 72, 50, 88, 30])}
    </svg>
  )
}

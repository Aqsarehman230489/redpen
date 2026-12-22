import type { Mode } from "./api";

/** A tiny picture of how each engine shares the work. */
export function EngineArt({ mode }: { mode: Mode }) {
  const dot = (x: number, y: number, c: string, r = 4) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill={c} />;
  const wire = (d: string) => <path d={d} stroke="var(--faint)" strokeWidth="1.5" fill="none" />;
  const a = "var(--s1)", b = "var(--s2)", c = "var(--s3)", head = "var(--text)";
  return (
    <svg viewBox="0 0 48 40" className="h-10 w-12" aria-hidden>
      {mode === "sequential" && <>{wire("M6 20H42")}{dot(10, 20, a)}{dot(24, 20, a)}{dot(38, 20, a)}</>}
      {mode === "pthreads" && <><rect x="3" y="15" width="17" height="10" rx="2" fill="none" stroke={head} strokeWidth="1.5" />{wire("M20 20L38 6M20 20H38M20 20L38 34")}{dot(40, 6, a)}{dot(40, 20, b)}{dot(40, 34, c)}<path d="M7 18v4M11 18v4M15 18v4" stroke={head} strokeWidth="1.5" /></>}
      {mode === "openmp" && <>{wire("M4 20H12C18 20 16 6 24 6S30 20 36 20H44M12 20H36M12 20C18 20 16 34 24 34S30 20 36 20")}{dot(24, 6, a)}{dot(24, 20, b)}{dot(24, 34, c)}{dot(8, 20, head, 2.5)}{dot(40, 20, head, 2.5)}</>}
      {mode === "mpi" && <>{wire("M24 9L8 30M24 9V30M24 9L40 30")}<rect x="18" y="3" width="12" height="11" rx="3" fill={head} />{[[8, a], [24, b], [40, c]].map(([x, col]) => <rect key={x} x={Number(x) - 6} y="27" width="12" height="11" rx="3" fill={String(col)} />)}</>}
      {mode === "hybrid" && <>{wire("M24 8L12 24M24 8L36 24")}<rect x="18" y="2" width="12" height="10" rx="3" fill={head} />{[12, 36].map((x) => <rect key={x} x={x - 10} y="22" width="20" height="16" rx="4" fill="none" stroke={head} strokeWidth="1.5" />)}{dot(8, 30, a, 3)}{dot(16, 30, a, 3)}{dot(32, 30, b, 3)}{dot(40, 30, b, 3)}</>}
      {mode === "cuda" && [6, 16, 26, 36].flatMap((x) => [5, 15, 25, 35].map((y) => <rect key={`${x}.${y}`} x={x - 1} y={y - 3} width="7" height="6" rx="1.5" fill={(x + y) % 30 === 11 ? b : c} />))}
    </svg>
  );
}

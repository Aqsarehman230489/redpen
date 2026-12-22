/** Everything the red pen draws: ticks, crosses, rings and the circled score.
    All shapes are centred on 0,0 and sized by `s`, so they work inside any svg. */

export const red = "#e0143c";
const stroke = { fill: "none", stroke: red, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, pathLength: 1, className: "ink" };

export function Glyph({ kind, x, y, s, delay = 0 }: { kind: string; x: number; y: number; s: number; delay?: number }) {
  const style = { animationDelay: `${delay}s` };
  const w = s * 0.14;
  return (
    <g transform={`translate(${x} ${y})`}>
      {kind === "tick" && <path {...stroke} style={style} strokeWidth={w} d={`M${-s * 0.45} ${-s * 0.02} L${-s * 0.12} ${s * 0.36} L${s * 0.55} ${-s * 0.5}`} />}
      {kind === "cross" && <path {...stroke} style={style} strokeWidth={w} d={`M${-s * 0.38} ${-s * 0.4} L${s * 0.38} ${s * 0.4} M${s * 0.4} ${-s * 0.38} L${-s * 0.4} ${s * 0.38}`} />}
      {kind === "half" && <path {...stroke} style={style} strokeWidth={w} d={`M${-s * 0.45} ${-s * 0.02} L${-s * 0.12} ${s * 0.36} L${s * 0.55} ${-s * 0.5} M${s * 0.08} ${-s * 0.3} L${s * 0.42} ${s * 0.06}`} />}
      {kind === "review" && (
        <g>
          <circle r={s * 0.52} fill="#ffd43b" opacity={0.85} />
          <text textAnchor="middle" dominantBaseline="central" fontSize={s * 0.85} fontWeight={800} fill="#4d3500">?</text>
        </g>
      )}
      {kind === "ring" && <path {...stroke} style={style} strokeWidth={w * 0.6} d={ring(s * 0.62, s * 0.56)} />}
      {kind === "answer" && <path {...stroke} style={style} strokeWidth={w * 0.6} strokeDasharray="0.09 0.06" className="" d={ring(s * 0.62, s * 0.56)} />}
    </g>
  );
}

/** a slightly open hand drawn oval */
const ring = (rx: number, ry: number) =>
  `M${rx * 0.55} ${-ry * 0.92} C${rx * 0.1} ${-ry * 1.12}, ${-rx * 1.08} ${-ry * 0.82}, ${-rx} ${ry * 0.04} C${-rx * 0.94} ${ry * 0.94}, ${rx * 0.9} ${ry * 1.12}, ${rx * 1.02} ${ry * 0.02} C${rx * 1.1} ${-ry * 0.66}, ${rx * 0.5} ${-ry * 1.08}, ${-rx * 0.1} ${-ry}`;

export function ScoreMark({ x, y, s, score, max, delay = 0 }:
  { x: number; y: number; s: number; score: number; max: number; delay?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(-6)`}>
      <path {...stroke} style={{ animationDelay: `${delay}s` }} strokeWidth={s * 0.07} d={ring(s * 1.05, s * 0.72)} />
      <text textAnchor="middle" dominantBaseline="central" fontFamily="Caveat" fontWeight={700} fontSize={s * (String(score).length > 2 ? 0.66 : 0.8)} fill={red} className="pop" style={{ animationDelay: `${delay + 0.2}s`, transformBox: "fill-box", transformOrigin: "center" }}>
        {score}/{max}
      </text>
    </g>
  );
}

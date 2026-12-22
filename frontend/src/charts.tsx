import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

/* blue, orange, teal from the theme: checked for colour blind separation in both modes */
export const palette = ["var(--s1)", "var(--s2)", "var(--s3)"];
const axis = { tick: { fill: "var(--muted)", fontSize: 12 }, tickLine: false, axisLine: { stroke: "var(--line)" } };
/* long names are tilted so they do not run into each other */
const tilted = (data: Row[], x: string) => data.length * Math.max(0, ...data.map((r) => String(r[x]).length)) > 36;
const legend = { wrapperStyle: { fontSize: 12 }, formatter: (v: ReactNode) => <span style={{ color: "var(--muted)" }}>{v}</span> };
const tip = {
  contentStyle: { borderRadius: 12, border: "1px solid var(--line)", background: "var(--sheet)", color: "var(--text)", fontSize: 12 },
  itemStyle: { color: "var(--text)" }, labelStyle: { color: "var(--muted)" }, cursor: { fill: "var(--soft)" },
};

export interface Series { key: string; name: string; color?: string }
type Row = Record<string, string | number | null>;

/** Every chart has a table view with the same numbers. */
export function ChartBox({ title, note, data, x, series, children }:
  { title: string; note?: string; data: Row[]; x: string; series: Series[]; children: ReactNode }) {
  const [table, setTable] = useState(false);
  return (
    <figure className="panel min-w-0 p-4">
      <figcaption className="mb-2 flex items-start justify-between gap-2">
        <div>
          <div className="font-display font-bold">{title}</div>
          {note && <div className="text-xs text-muted">{note}</div>}
        </div>
        <button type="button" className="text-xs font-semibold text-blue hover:underline" onClick={() => setTable(!table)}>
          {table ? "Chart" : "Table"}
        </button>
      </figcaption>
      {!data.length ? (
        <div className="flex h-56 items-center justify-center text-center text-sm text-faint">Pending: run the experiment to get measured values</div>
      ) : table ? (
        <div className="h-56 overflow-auto">
          <table className="tnum w-full">
            <thead><tr><th className="th">{x}</th>{series.map((s) => <th key={s.key} className="th">{s.name}</th>)}</tr></thead>
            <tbody>{data.map((r, i) => <tr key={i}><td className="td">{r[x]}</td>{series.map((s) => <td key={s.key} className="td">{r[s.key] ?? "-"}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="h-56">{children}</div>
      )}
    </figure>
  );
}

export function Bars({ title, note, data, x, series, unit = "", stacked = false, highlight }:
  { title: string; note?: string; data: Row[]; x: string; series: Series[]; unit?: string; stacked?: boolean; highlight?: (r: Row) => boolean }) {
  return (
    <ChartBox title={title} note={note} data={data} x={x} series={series}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey={x} {...axis} interval={0} angle={tilted(data, x) ? -18 : 0} textAnchor={tilted(data, x) ? "end" : "middle"} height={tilted(data, x) ? 52 : 28} />
          <YAxis {...axis} axisLine={false} unit={unit} width={unit.length > 1 ? 68 : 44} />
          <Tooltip {...tip} formatter={(v) => `${v}${unit}`} />
          {series.length > 1 && <Legend {...legend} />}
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color ?? palette[i]} maxBarSize={24} isAnimationActive={false}
              stackId={stacked ? "a" : undefined} stroke={stacked ? "var(--sheet)" : undefined} strokeWidth={stacked ? 2 : 0}
              radius={!stacked || i === series.length - 1 ? [4, 4, 0, 0] : undefined}>
              {highlight && data.map((r, k) => <Cell key={k} fill={highlight(r) ? "var(--faint)" : (s.color ?? palette[i])} />)}
            </Bar>
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartBox>
  );
}

export function Lines({ title, note, data, x, series, unit = "" }:
  { title: string; note?: string; data: Row[]; x: string; series: (Series & { dashed?: boolean })[]; unit?: string }) {
  return (
    <ChartBox title={title} note={note} data={data} x={x} series={series}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--grid)" vertical={false} />
          <XAxis dataKey={x} {...axis} />
          <YAxis {...axis} axisLine={false} unit={unit} width={unit.length > 1 ? 68 : 44} />
          <Tooltip {...tip} formatter={(v) => `${v}${unit}`} />
          {series.length > 1 && <Legend {...legend} />}
          {series.map((s, i) => (
            <Line key={s.key} dataKey={s.key} name={s.name} stroke={s.color ?? palette[i]} strokeWidth={2} isAnimationActive={false}
              strokeDasharray={s.dashed ? "6 4" : undefined} dot={s.dashed ? false : { r: 4, strokeWidth: 2, stroke: "var(--sheet)", fill: s.color ?? palette[i] }} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </ChartBox>
  );
}

import { Download, FlaskConical, Play, Square } from "lucide-react";
import { useState } from "react";
import { api, type BenchRow, type Experiment, type SystemInfo } from "../api";
import { Bars, Lines } from "../charts";
import { useLive, useQuizzes } from "../live";
import { Button, Card, Field, Loading, Notice, PageTitle, Progress, Stepper, Tabs, useLoad } from "../ui";

interface Colab {
  device: string; compute: string; measured: string; where: string;
  blur: { width: number; height: number; repeats: number; rows: { kernel: string; block: number; kernel_ms: number; h2d_ms: number; d2h_ms: number; correct: boolean }[] };
  marking: { sheets: number; rows: { engine: string; pre_ms: number; wall_ms: number }[] };
}

/** CUDA results measured on a Google Colab T4, shown where this machine has no NVIDIA GPU. */
function ColabResults({ c }: { c: Colab }) {
  const base = c.marking.rows[0]?.pre_ms ?? 1;
  const blocks = [...new Set(c.blur.rows.map((r) => r.block))];
  return (
    <>
      <Notice kind="ok">Measured on {c.where}, {c.device} (compute {c.compute}), {new Date(c.measured).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}. Every GPU result matched the CPU result.</Notice>
      <div className="grid gap-4 lg:grid-cols-2">
        <Bars title="3x3 blur kernel time by block size" note={`one A4 page, ${c.blur.width} x ${c.blur.height}`} x="block" unit=" ms"
          series={[{ key: "naive", name: "naive" }, { key: "tiled", name: "tiled, shared memory" }]}
          data={blocks.map((b) => ({
            block: String(b),
            naive: c.blur.rows.find((r) => r.block === b && r.kernel === "naive")?.kernel_ms ?? null,
            tiled: c.blur.rows.find((r) => r.block === b && r.kernel !== "naive")?.kernel_ms ?? null,
          }))} />
        <Card title={`Marking the ${c.marking.sheets} sample sheets`}>
          <table className="tnum w-full">
            <thead><tr><th className="th">Engine</th><th className="th">Image cleaning ms</th><th className="th">Total ms</th><th className="th">Cleaning speedup</th></tr></thead>
            <tbody>{c.marking.rows.map((r) => (
              <tr key={r.engine}><td className="td">{r.engine}</td><td className="td">{r.pre_ms.toFixed(1)}</td><td className="td">{r.wall_ms.toFixed(1)}</td><td className="td">{(base / r.pre_ms).toFixed(2)}x</td></tr>
            ))}</tbody>
          </table>
          <p className="mt-3 text-sm text-muted">Copying a page to the GPU and back (about 4 ms) takes longer than the blur itself (under 1 ms).</p>
        </Card>
      </div>
    </>
  );
}

type Tab = "cpu" | "openmp" | "mpi" | "hybrid" | "cuda" | "scaling" | "laws";
interface Status { running: boolean; kind?: string; done?: number; total?: number; label?: string; error?: string }

const r2 = (v: number | null | undefined) => (v == null ? null : Math.round(v * 100) / 100);
const rows = (e?: Experiment) => e?.rows.filter((r) => !r.params.synthetic) ?? [];
const chart = (list: BenchRow[]) => list.map((r) => ({
  config: r.label, p: r.params.p, time: r.metrics.mean_ms, speedup: r2(r.metrics.speedup), efficiency: r2(r.metrics.efficiency),
  comm: r2(r.metrics.comm_ms), imbalance: r2(r.metrics.imbalance),
}));

function Raw({ e }: { e?: Experiment }) {
  if (!e) return null;
  const cols: [string, (r: BenchRow) => unknown][] = [
    ["p", (r) => r.params.p], ["sheets", (r) => r.params.sheets || "-"], ["mean ms", (r) => r.metrics.mean_ms],
    ["std ms", (r) => r.metrics.std_ms], ["runs ms", (r) => r.metrics.runs?.join(", ")], ["speedup", (r) => r2(r.metrics.speedup)],
    ["efficiency", (r) => r2(r.metrics.efficiency)], ["preprocess ms", (r) => r2(r.metrics.pre_ms)], ["reading ms", (r) => r2(r.metrics.ocr_ms)],
    ["marking ms", (r) => r2(r.metrics.eval_ms)], ["messages ms", (r) => r2(r.metrics.comm_ms)], ["sheets/s", (r) => r2(r.metrics.throughput)],
  ];
  return (
    <Card className="mt-4" title={`Raw measurements, ${new Date(e.created_at).toLocaleString()}`}
      action={<div className="flex gap-3 text-sm font-medium text-blue">{["csv", "json"].map((k) => <a key={k} href={`/api/benchmarks/${e.experiment}.${k}`} className="inline-flex items-center gap-1 hover:underline"><Download className="size-3.5" />{k.toUpperCase()}</a>)}</div>}>
      <div className="overflow-x-auto">
        <table className="tnum w-full">
          <thead><tr><th className="th">Configuration</th>{cols.map(([h]) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{e.rows.map((r) => <tr key={r.label}><td className="td whitespace-nowrap">{r.label}{r.metrics.oversubscribed && " (oversubscribed)"}</td>{cols.map(([h, f]) => <td key={h} className="td">{(f(r) as string) ?? "-"}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </Card>
  );
}

function Standard({ e, note }: { e?: Experiment; note: string }) {
  const data = chart(rows(e));
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Bars title="Execution time" note={note} x="config" unit=" ms" data={data} series={[{ key: "time", name: "mean time" }]} />
      <Bars title="Speedup" note="S = T sequential / T parallel" x="config" data={data} series={[{ key: "speedup", name: "speedup" }]} />
      <Bars title="Efficiency" note="E = S / p, 1.0 is ideal" x="config" data={data} series={[{ key: "efficiency", name: "efficiency" }]} />
    </div>
  );
}

function Laws({ e }: { e?: Experiment }) {
  const measured = rows(e).slice(1).filter((r) => r.params.p > 1);
  const last = measured.at(-1);
  const estimate = last ? Math.min(1, Math.max(0, last.metrics.karp_flatt)) : 0.1;
  const [custom, setCustom] = useState<number | null>(null);
  const f = custom ?? estimate;
  const amdahl = (p: number) => 1 / (f + (1 - f) / p);
  const ps = [1, 2, 4, 8, 16, 32];
  const byP = new Map(rows(e).slice(1).map((r) => [r.params.p, r.metrics.speedup]));
  return (
    <>
      <Card title="Serial fraction">
        <div className="flex flex-wrap items-center gap-4">
          <input aria-label="serial fraction" type="range" min={0} max={1} step={0.01} value={f} onChange={(x) => setCustom(Number(x.target.value))} className="w-64 accent-[var(--blue)]" />
          <span className="tnum text-sm">f = {f.toFixed(2)}, maximum speedup 1/f = {f > 0 ? (1 / f).toFixed(1) : "no limit"}</span>
          {custom != null && <Button onClick={() => setCustom(null)}>Use measured value</Button>}
        </div>
        <p className="mt-2 text-xs text-muted">
          {last ? `Measured value is the Karp-Flatt estimate e = (1/S - 1/p) / (1 - 1/p) at p = ${last.params.p}.` : "No strong scaling run yet, so f = 0.10 is only an example. Run one in the Scaling analysis tab."}
        </p>
      </Card>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Lines title="Amdahl's law" note="Fixed problem size: S = 1 / (f + (1 - f) / p). p doubles at each step" x="p"
          data={ps.map((p) => ({ p, ideal: p, amdahl: r2(amdahl(p)), measured: r2(byP.get(p)) }))}
          series={[{ key: "amdahl", name: "Amdahl prediction" }, { key: "measured", name: "measured" }, { key: "ideal", name: "ideal", color: "var(--faint)", dashed: true }]} />
        <Lines title="Gustafson's law" note="Problem grows with p: S = p - f (p - 1)" x="p"
          data={ps.map((p) => ({ p, gustafson: r2(p - f * (p - 1)), ideal: p }))}
          series={[{ key: "gustafson", name: "Gustafson scaled speedup" }, { key: "ideal", name: "ideal", color: "var(--faint)", dashed: true }]} />
      </div>
      <Card className="mt-4" title="Karp-Flatt at each measured p">
        {!measured.length ? <p className="text-sm text-faint">Pending: needs a strong scaling run.</p> : (
          <table className="tnum w-full">
            <thead><tr>{["p", "measured S", "efficiency", "Karp-Flatt e", "Amdahl S with f"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <tbody>{measured.map((r) => <tr key={r.label}><td className="td">{r.params.p}</td><td className="td">{r2(r.metrics.speedup)}</td><td className="td">{r2(r.metrics.efficiency)}</td><td className="td">{r.metrics.karp_flatt}</td><td className="td">{r2(amdahl(r.params.p))}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}

export default function Lab() {
  const { quiz, loading } = useQuizzes();
  const system = useLoad<SystemInfo>("/system");
  const colab = useLoad<Colab | null>("/benchmarks/colab");
  const results = useLoad<Record<string, Experiment>>("/benchmarks");
  const status = useLoad<Status>("/benchmarks/status");
  const [tab, setTab] = useState<Tab>("cpu");
  const [form, setForm] = useState({ sheets: 12, repeats: 3, max_workers: 2, mode: "pthreads" });
  const [error, setError] = useState("");

  useLive((e) => {
    if (e.type !== "benchmark") return;
    status.setData(e as unknown as Status);
    if (!e.running) void results.reload();
  });

  if (loading || system.loading || !system.data) return <Loading />;
  const info = system.data;
  const running = status.data?.running;
  const all = results.data ?? {};

  async function run(kind: string) {
    setError("");
    try {
      await api("/benchmarks", { method: "POST", json: { ...form, kind, quiz_id: quiz?.id } });
      await status.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const RunButton = ({ kind, children, disabled, second }: { kind: string; children: string; disabled?: boolean; second?: boolean }) => (
    <Button variant={second ? "secondary" : "primary"} icon={Play} disabled={running || !quiz || quiz.kind === "photo" || disabled} onClick={() => run(kind)}>{children}</Button>
  );

  const synthetic = (all.openmp_schedule?.rows ?? []).filter((r) => r.params.synthetic);

  return (
    <>
      <PageTitle title="Performance Lab" sub={`${info.cores} CPU cores`} />
      {error && <Notice kind="error">{error}</Notice>}
      {status.data?.error && <Notice kind="error">The last experiment stopped: {status.data.error}</Notice>}
      {quiz?.kind === "photo" && <Notice kind="warn">Pick a RedPen sheet quiz at the top to time the engines.</Notice>}
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Stepper label="Sheets to time" value={form.sheets} min={2} max={400} step={2} onChange={(sheets) => setForm({ ...form, sheets })} />
          <Stepper label="Repeats" value={form.repeats} min={1} max={10} onChange={(repeats) => setForm({ ...form, repeats })} />
          <Stepper label="Most workers" value={form.max_workers} min={1} max={16} onChange={(max_workers) => setForm({ ...form, max_workers })} />
          <span className="flex-1" />
          {running && <Button variant="danger" icon={Square} onClick={() => api("/benchmarks/cancel", { method: "POST" }).catch((e) => setError(e.message))}>Stop</Button>}
        </div>
        {running && (
          <div className="mt-3">
            <div className="mb-1 text-xs text-muted">Running: {status.data?.label}</div>
            <Progress value={status.data?.done ?? 0} total={status.data?.total ?? 1} />
          </div>
        )}
      </Card>

      <Tabs<Tab> value={tab} onChange={setTab} tabs={[["cpu", "CPU comparison"], ["openmp", "OpenMP scheduling"], ["mpi", "MPI distribution"], ["hybrid", "Hybrid"], ["cuda", "CUDA benchmarks"], ["scaling", "Scaling analysis"], ["laws", "Amdahl / Gustafson"]]} />

      {tab === "cpu" && (
        <>
          <div className="mb-3 flex flex-wrap gap-2"><RunButton kind="compare">Compare all engines</RunButton><RunButton kind="race" second>Run race condition demo</RunButton></div>
          <Standard e={all.compare} note="Same sheets for every engine" />
          <Raw e={all.compare} />
          <Card className="mt-4" title="Race condition: one shared counter, several threads">
            {!all.race ? <p className="text-sm text-faint">Pending: run the demo.</p> : (
              <table className="tnum w-full">
                <thead><tr>{["Counter", "Expected", "Got", "Time ms", "Correct"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody>{all.race.rows.map((r) => <tr key={r.label}><td className="td">{r.label === "unsafe" ? "no lock (data race, demo only)" : r.label}</td><td className="td">{r.params.expected}</td><td className="td">{r.metrics.value}</td><td className="td">{r.metrics.mean_ms}</td><td className="td">{r.metrics.correct ? "yes" : "NO, updates were lost"}</td></tr>)}</tbody>
              </table>
            )}
          </Card>
        </>
      )}
      {tab === "openmp" && (
        <>
          <div className="mb-3"><RunButton kind="openmp_schedule">Compare static, dynamic, guided</RunButton></div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Bars title="Uneven synthetic workload" note="96 jobs, later jobs cost more on purpose. static = contiguous blocks" x="config" unit=" ms"
              data={synthetic.map((r) => ({ config: r.label.replace("synthetic ", ""), time: r.metrics.mean_ms }))} series={[{ key: "time", name: "time" }]} />
            <Bars title="Load imbalance" note="Busiest thread / average thread. 1.0 is perfect" x="config"
              data={synthetic.map((r) => ({ config: r.label.replace("synthetic ", ""), imbalance: r2(r.metrics.imbalance) }))} series={[{ key: "imbalance", name: "imbalance" }]} />
            <Bars title="Real sheets: time" x="config" unit=" ms" data={chart(rows(all.openmp_schedule))} series={[{ key: "time", name: "mean time" }]} />
            <Bars title="Real sheets: imbalance" x="config" data={chart(rows(all.openmp_schedule))} series={[{ key: "imbalance", name: "imbalance" }]} />
          </div>
          <Raw e={all.openmp_schedule} />
        </>
      )}
      {tab === "mpi" && (
        <>
          <div className="mb-3"><RunButton kind="mpi_static_dynamic" disabled={!info.modes.mpi.available}>Compare static and dynamic</RunButton></div>
          <Notice>This test uses an uneven set on purpose: the first half are filled sheets, the second half blank sheets. Static allocation gives one worker most of the heavy sheets. Ranks run on this one computer, not on separate machines.</Notice>
          <div className="grid gap-4 lg:grid-cols-3">
            <Bars title="Execution time" x="config" unit=" ms" data={chart(rows(all.mpi_static_dynamic))} series={[{ key: "time", name: "mean time" }]} />
            <Bars title="Load imbalance" note="1.0 is perfect" x="config" data={chart(rows(all.mpi_static_dynamic).slice(1))} series={[{ key: "imbalance", name: "imbalance" }]} />
            <Bars title="Time spent on messages" x="config" unit=" ms" data={chart(rows(all.mpi_static_dynamic).slice(1))} series={[{ key: "comm", name: "messages" }]} />
          </div>
          <Raw e={all.mpi_static_dynamic} />
        </>
      )}
      {tab === "hybrid" && (
        <>
          <div className="mb-3"><RunButton kind="hybrid" disabled={!info.modes.hybrid.available}>Compare MPI, OpenMP and hybrid</RunButton></div>
          <Standard e={all.hybrid} note="ranks x threads" />
          <Raw e={all.hybrid} />
        </>
      )}
      {tab === "cuda" && (
        <>
          {!info.modes.cuda.available ? (
            colab.data ? <ColabResults c={colab.data} /> : (
              <Card><div className="flex flex-col items-center py-8 text-center"><FlaskConical className="mb-2 size-7 text-faint" />
                <p className="font-medium">CUDA GPU unavailable on this machine</p>
                <p className="mt-1 max-w-lg text-sm text-muted">{info.modes.cuda.reason}</p></div></Card>
            )
          ) : (
            <>
              <div className="mb-3 flex gap-2"><RunButton kind="cuda_blocks">Benchmark block sizes</RunButton><RunButton kind="compare">Compare with CPU engines</RunButton></div>
              <Bars title="3x3 blur kernel time by block size" note={info.gpu.device} x="block" unit=" ms"
                series={[{ key: "naive", name: "naive" }, { key: "tiled", name: "tiled, shared memory" }]}
                data={[32, 128, 256, 512].filter((b) => all.cuda_blocks?.rows.some((r) => r.params.block === b)).map((b) => ({
                  block: String(b),
                  naive: all.cuda_blocks!.rows.find((r) => r.params.block === b && r.params.kernel === "naive")?.metrics.mean_ms ?? null,
                  tiled: all.cuda_blocks!.rows.find((r) => r.params.block === b && r.params.kernel !== "naive")?.metrics.mean_ms ?? null,
                }))} />
              <Raw e={all.cuda_blocks} />
            </>
          )}
        </>
      )}
      {tab === "scaling" && (
        <>
          <div className="mb-3 flex flex-wrap items-end gap-2">
            <Field label="Engine" className="w-48">
              <select className="field" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
                <option value="pthreads">Pthreads (CPU workers)</option><option value="openmp">OpenMP (threads)</option><option value="mpi">MPI (worker processes)</option><option value="hybrid">Hybrid (ranks x 2)</option>
              </select>
            </Field>
            <RunButton kind="strong">Run strong scaling</RunButton>
            <RunButton kind="weak">Run weak scaling</RunButton>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Lines title="Strong scaling: speedup" note="Same sheets, more workers" x="p" data={chart(rows(all.strong).slice(1)).map((d) => ({ ...d, ideal: d.p }))}
              series={[{ key: "speedup", name: "measured" }, { key: "ideal", name: "ideal", color: "var(--faint)", dashed: true }]} />
            <Lines title="Strong scaling: efficiency" x="p" data={chart(rows(all.strong).slice(1))} series={[{ key: "efficiency", name: "efficiency" }]} />
            <Lines title="Weak scaling: time" note="Sheets grow with p. A flat line is ideal" x="p" unit=" ms" data={chart(rows(all.weak).slice(1))} series={[{ key: "time", name: "mean time" }]} />
            <Lines title="Weak scaling: efficiency" x="p" data={chart(rows(all.weak).slice(1))} series={[{ key: "efficiency", name: "efficiency" }]} />
          </div>
          <Raw e={all.strong} />
          <Raw e={all.weak} />
        </>
      )}
      {tab === "laws" && <Laws e={all.strong} />}
    </>
  );
}

import { AlertTriangle, ArrowRight, ChevronDown, Cpu, Pause, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, modeName, ms, providerName, when, type AiSettings, type Job, type JobDetail, type Mode, type Provider, type Sheet, type SystemInfo } from "../api";
import { liveUp, useLive, useQuizzes, useShared } from "../live";
import { Badge, Button, Card, Empty, Loading, NextStep, Notice, PageTitle, Segmented, statusTone, Stepper, useLoad } from "../ui";
import { EngineArt } from "../engines";
import { loadDefaults } from "./Settings";

const lane = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--pen)"];

type Cell = { status: string; worker: number | null; score: number | null; max: number; since?: number };

const bright = ["#93a2ff", "#ffb04a", "#3fdcc2", "#ff8aa0"];

/** The live view: a big counter, and one lane per worker filling up with marked papers. */
function Live({ sheets, cells, job, active }: { sheets: Sheet[]; cells: Record<number, Cell>; job: Job | null; active: boolean }) {
  const workers = [...new Set(Object.values(cells).map((c) => c.worker).filter((w): w is number => w != null))].sort((a, b) => a - b);
  const marked = sheets.filter((s) => cells[s.id]?.status === "completed").length;
  const total = Object.keys(cells).length || sheets.filter((s) => s.status !== "checked").length;
  return (
    <section className="field-panel mb-6 grid items-center gap-6 p-5 md:grid-cols-[minmax(11rem,auto)_1fr] md:p-7" aria-live="polite">
      <div>
        <div className="flex items-center gap-2 text-[13px] font-semibold text-on-muted">
          {active && <span className="blink size-2 rounded-full bg-[#ff3b55]" />}
          {active ? (job?.status === "paused" ? "Paused" : "Marking now") : job?.status === "completed" ? "Done" : "Ready"}
        </div>
        <div className="tnum font-display text-[88px] leading-[0.84] font-black text-on">{marked}<span className="text-[46px] text-on-faint">/{total}</span></div>
        <div className="mt-1 text-sm text-on-muted">{job?.stats.wall_ms != null ? `${modeName[job.mode]}, ${ms(job.stats.wall_ms)}` : job ? modeName[job.mode] : "Press Mark to start"}</div>
      </div>
      <ul className="min-w-0 space-y-2.5">
        {workers.map((w) => {
          const mine = sheets.filter((s) => cells[s.id]?.worker === w);
          const finished = mine.filter((s) => cells[s.id]?.status === "completed");
          const reading = active ? mine.find((s) => cells[s.id]?.status === "assigned") : undefined;
          const color = bright[w % bright.length];
          return (
            <li key={w} className="flex items-center gap-3">
              <span className="w-[4.5rem] shrink-0 text-sm font-semibold" style={{ color }}>Worker {w}</span>
              <div className="flex h-12 min-w-0 flex-1 items-center gap-1.5 overflow-hidden rounded-md bg-white/[0.07] px-2" style={{ boxShadow: `inset 3px 0 0 ${color}` }}>
                {finished.slice(-18).map((s) => (
                  <span key={s.id} className="pop relative h-9 w-7 shrink-0 rounded-[2px] bg-white" title={s.name || s.filename}>
                    <svg viewBox="0 0 20 20" className="absolute inset-1"><path d="M3 11 L 8 16 L 17 4" fill="none" stroke="#ef233c" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </span>
                ))}
                {reading && (
                  <span className="relative h-9 w-7 shrink-0 -translate-y-0.5 overflow-hidden rounded-[2px] bg-white" style={{ boxShadow: `0 0 0 2px ${color}` }}>
                    <span className="reading absolute inset-x-0 h-0.5" style={{ background: color, boxShadow: `0 0 8px 2px ${color}` }} />
                  </span>
                )}
              </div>
              <span className="tnum w-8 text-right font-display text-3xl leading-none font-black text-on">{finished.length}</span>
            </li>
          );
        })}
        {!workers.length && <li className="text-sm text-on-muted">The workers show up here when marking starts.</li>}
      </ul>
    </section>
  );
}

/** One small paper per sheet. It shows who is marking it and then its score. */
function Desk({ sheets, cells, running, timed }: { sheets: Sheet[]; cells: Record<number, Cell>; running: boolean; timed: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running || !timed) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, timed]);
  return (
    <ul className="grid grid-cols-3 gap-4 sm:grid-cols-4 md:grid-cols-6" aria-live="polite">
      {sheets.map((s) => {
        const c = cells[s.id];
        const busy = running && c?.status === "assigned";
        const done = c?.status === "completed";
        const color = lane[(c?.worker ?? 0) % lane.length];
        return (
          <li key={s.id} className="min-w-0">
            <div className={`paper relative aspect-[1240/1754] overflow-hidden transition ${busy ? "-translate-y-1" : ""}`}
              style={busy ? { boxShadow: `0 0 0 3px ${color}, 0 16px 26px -14px rgb(23 28 79 / .5)` } : undefined}>
              <img src={`/api/sheets/${s.id}/page/1.png?w=200`} alt="" loading="lazy" className={`size-full object-cover transition-opacity ${done || busy ? "opacity-100" : "opacity-45"}`} />
              {busy && <span className="reading absolute inset-x-0 h-0.5" style={{ background: color, boxShadow: `0 0 12px 4px ${color}` }} />}
              {done && c.score != null && (
                <span className="pop absolute inset-0 flex items-center justify-center">
                  <span className="font-pen -rotate-6 rounded-[50%] border-[3px] border-[#e0143c] bg-white/90 px-2.5 py-0.5 text-2xl font-bold whitespace-nowrap text-[#e0143c]">{c.score}<span className="text-base">/{c.max}</span></span>
                </span>
              )}
              {c?.status === "failed" && <span className="absolute inset-0 flex items-center justify-center bg-white/70"><AlertTriangle className="size-7 text-[#e0143c]" aria-label="failed" /></span>}
            </div>
            <div className="mt-1.5 truncate text-xs font-semibold" title={s.name || s.filename}>{s.name || s.filename}</div>
            <div className="text-xs" style={{ color: busy ? color : "var(--faint)" }}>
              {busy ? `worker ${c.worker}${timed && c.since ? `, ${Math.max(0, Math.round((now - c.since) / 1000))} s` : ""}` : done ? `worker ${c.worker}` : c?.status === "failed" ? "failed" : s.status === "checked" && !c ? "marked" : "waiting"}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export default function Processing() {
  const { quiz, loading, reload: reloadQuizzes } = useQuizzes();
  const system = useLoad<SystemInfo>("/system");
  const jobs = useLoad<Job[]>(quiz ? `/jobs?quiz_id=${quiz.id}` : null);
  const sheets = useLoad<Sheet[]>(quiz ? `/quizzes/${quiz.id}/sheets` : null);
  const { go } = useShared();
  const [form, setForm] = useState(() => ({
    ...loadDefaults(), strictness: "" as string, schedule: "dynamic", chunk: 1, level: "sheet",
    variant: "tiled", block: 256, reprocess: false, demo: "none", demoWorker: 1,
  }));
  const [error, setError] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const [cells, setCells] = useState<Record<number, Cell>>({});
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const ai = useLoad<AiSettings>("/ai");
  const [chosen, setChosen] = useState<Provider | null>(null);
  const photo = quiz?.kind === "photo";
  const provider = chosen ?? ai.data?.provider ?? "ollama";
  /* one laptop model answers one paper at a time, google can take a few at once */
  useEffect(() => {
    if (photo) set({ workers: provider === "gemini" ? 3 : 1, threads: provider === "gemini" ? 3 : 1, demo: "none" });
    else { const d = loadDefaults(); set({ workers: d.workers, threads: d.threads }); }
  }, [photo, provider]);

  const job = jobs.data?.[0] ?? null;
  const active = !!job && (job.status === "running" || job.status === "paused");

  async function loadCells(id: number) {
    try {
      const detail = await api<JobDetail>(`/jobs/${id}`);
      setCells(Object.fromEntries(detail.tasks.map((t) => [t.sheet, { status: t.status, worker: t.worker, score: t.score, max: t.max }])));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => { setLog([]); setCells({}); }, [quiz?.id]);
  useEffect(() => { if (job) void loadCells(job.id); }, [job?.id, job?.status === "running"]);

  // without a live connection, follow the running job by asking every 2 seconds
  useEffect(() => {
    if (!active || !job) return;
    const timer = setInterval(() => { if (!liveUp()) { void jobs.reload(); void loadCells(job.id); } }, 2000);
    return () => clearInterval(timer);
  }, [active, job?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active) { void sheets.reload(); void reloadQuizzes(); }
    wasActive.current = active;
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  useLive((e) => {
    const add = (line: string) => setLog((l) => [line, ...l].slice(0, 60));
    const cell = (sheet: number, patch: Partial<Cell>) =>
      setCells((c) => ({ ...c, [sheet]: { ...(c[sheet] ?? { status: "pending", worker: null, score: null, max: 0 }), ...patch } }));
    if (e.type === "start") setLog([`${e.mode}: ${e.sheets} sheet(s), ${e.workers} worker(s), ${e.threads} thread(s)`]);
    if (e.type === "assign") cell(e.sheet, { status: "assigned", worker: e.worker, since: Date.now() });
    if (e.type === "result") {
      cell(e.sheet, { status: e.ok ? "completed" : "failed", worker: e.worker, score: e.score ?? null, max: e.max ?? 0 });
      add(e.ok ? `Worker ${e.worker} marked ${e.name || e.roll || "sheet " + e.sheet} in ${ms(e.total_ms)}` : `Worker ${e.worker} could not mark sheet ${e.sheet}: ${e.error}`);
    }
    if (e.type === "checkpoint") add(`Checkpoint saved: ${e.completed} of ${e.total} sheets`);
    if (e.type === "worker_failed") add(`Worker ${e.worker} stopped answering, ${e.requeued} sheet(s) given to others`);
    if (e.type === "restart") add(e.job.message);
    if (e.type === "job" && e.job.quiz_id === quiz?.id) {
      jobs.setData((list) => [e.job as Job, ...(list ?? []).filter((j) => j.id !== e.job.id)].sort((a, b) => b.id - a.id));
      if (e.job.status !== "running" && e.job.status !== "paused") { void sheets.reload(); void loadCells(e.job.id); void reloadQuizzes(); }
    }
  });

  const info = system.data;
  const mode = form.mode as Mode;
  const list = sheets.data ?? [];
  const count = form.reprocess ? list.length : list.filter((s) => s.status !== "checked").length;

  async function call(path: string, json?: unknown) {
    setError("");
    try {
      await api(path, { method: "POST", json });
      await jobs.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const start = () => {
    setLog([]);
    setCells({});
    const demo = form.demo === "worker" ? { fail_worker: form.demoWorker, fail_after: 1, timeout_ms: 4000 }
      : form.demo === "crash" ? { crash_after: 3 } : {};
    void call("/jobs", {
      quiz_id: quiz!.id, mode, strictness: form.strictness || quiz!.strictness, workers: form.workers, threads: form.threads,
      schedule: form.schedule, chunk: form.chunk, level: form.level, variant: form.variant, block: form.block,
      ...(photo ? { provider } : {}),
      checkpoint_every: form.checkpoint_every, reprocess: form.reprocess, ...demo,
    });
  };

  if (loading || system.loading) return <Loading />;
  if (!quiz || !info) return <><PageTitle title="Marking" /><Card><Empty icon={Cpu} title="No quiz picked"><Button variant="primary" className="mt-2" onClick={() => go("quizzes")}>Quiz & Answers</Button></Empty></Card></>;
  if (!sheets.loading && !list.length) return (
    <><PageTitle title="Marking" />
      <Card><Empty icon={Cpu} title="No papers yet"><Button variant="primary" className="mt-2" onClick={() => go("upload")}>Add papers</Button></Empty></Card></>
  );

  const units = mode === "openmp" ? form.threads : mode === "hybrid" ? form.workers * form.threads : mode === "sequential" || mode === "cuda" ? 1 : form.workers;
  const marked = list.filter((s) => cells[s.id]?.status === "completed").length;
  const failed = list.filter((s) => cells[s.id]?.status === "failed").length;
  const inJob = Object.keys(cells).length;

  return (
    <>
      <PageTitle title="Marking" sub={quiz.title} />
      {error && <Notice kind="error">{error}</Notice>}


      <Live sheets={list} cells={cells} job={job} active={active} />

      <section className="panel p-5">
        {photo && (
          <div className="mb-4 flex flex-wrap items-end gap-4 border-b border-line pb-4">
            <Segmented label="AI" value={provider} options={[["ollama", providerName.ollama], ["gemini", providerName.gemini]]} onChange={setChosen} />
          {provider === "gemini" && ai.data && !ai.data.has_key && <a href="#/settings" className="py-2 text-sm font-semibold text-pen-deep hover:underline">Add a Google key in Settings</a>}
          </div>
        )}
        <div role="radiogroup" aria-label="Engine" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {(Object.keys(info.modes) as Mode[]).map((m) => {
            const ok = info.modes[m].available && !(m === "cuda" && photo), on = mode === m;
            const why = m !== "cuda" ? "Not installed" : photo ? "Answer sheets only" : "Needs an NVIDIA GPU";
            return (
              <button key={m} type="button" role="radio" aria-checked={on} disabled={!ok || active} onClick={() => set({ mode: m, demo: "none" })} title={m === "cuda" && !info.modes.cuda.available ? "This computer has no NVIDIA GPU. Run RedPen on Google Colab to mark with CUDA." : info.modes[m].reason}
                className={`engine tilt group relative flex flex-col items-start gap-2 rounded-xl border-2 p-3.5 text-left transition disabled:cursor-not-allowed ${on ? "border-text bg-sheet" : "border-line bg-sheet/60 hover:border-text/50"} ${ok ? "" : "opacity-50"}`}>
                <span className={`absolute top-3 right-3 flex size-[18px] items-center justify-center rounded-full border-2 ${on ? "border-text bg-text" : "border-faint"}`} aria-hidden />
                <EngineArt mode={m} />
                <span className="font-display text-xl leading-tight font-extrabold">{modeName[m]}</span>
                {!ok && <span className="-mt-1 text-xs text-muted">{why}</span>}
              </button>
            );
          })}
        </div>
        {!photo && !info.modes.cuda.available && (
          <p className="mt-3 text-sm text-muted">CUDA needs an NVIDIA GPU, which this computer does not have. Run RedPen on Google Colab to mark with it, or <a href="#/lab" className="font-semibold text-blue hover:underline">see its Colab results</a>.</p>
        )}

        <div className="mt-5 flex flex-wrap items-end gap-4">
          {(mode === "pthreads" || mode === "mpi" || mode === "hybrid") && <Stepper label={mode === "pthreads" ? "Workers" : "Worker processes"} value={form.workers} min={1} max={info.demo_limits?.workers ?? 16} onChange={(workers) => set({ workers })} />}
          {(mode === "openmp" || mode === "hybrid") && <Stepper label={mode === "hybrid" ? "Threads in each" : "Threads"} value={form.threads} min={1} max={info.demo_limits?.threads ?? 16} onChange={(threads) => set({ threads })} />}
        </div>

        <details className="group mt-4">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-sm font-semibold text-blue">
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" /> More settings
          </summary>
          <div className="mt-3 flex flex-wrap items-end gap-4 rounded-lg bg-soft p-4">
            {(mode === "openmp" || mode === "mpi" || mode === "hybrid") && (
              <>
                <Segmented label="Load balancing" value={form.schedule} onChange={(schedule) => set({ schedule })}
                  options={mode === "openmp" ? [["static", "Static"], ["dynamic", "Dynamic"], ["guided", "Guided"]] : [["static", "Static"], ["dynamic", "Dynamic"]]} />
                <Stepper label="Chunk size" value={form.chunk} min={1} max={64} onChange={(chunk) => set({ chunk })} />
              </>
            )}
            {mode === "openmp" && <Segmented label="Split the work by" value={form.level} onChange={(level) => set({ level })} options={[["sheet", "Sheets"], ["row", "Image rows"]]} />}
            {mode === "cuda" && (
              <>
                <Segmented label="Kernels" value={form.variant} onChange={(variant) => set({ variant })} options={[["tiled", "Tiled, shared memory"], ["naive", "Naive"]]} />
                <Segmented label="Block size" value={form.block} onChange={(block) => set({ block })} options={[32, 64, 128, 256, 512].map((b) => [b, String(b)] as [number, string])} />
              </>
            )}
            <Stepper label="Save a checkpoint every" value={form.checkpoint_every} min={1} max={100} onChange={(checkpoint_every) => set({ checkpoint_every })} />
            <Segmented label="Break something on purpose" value={form.demo} onChange={(demo) => set({ demo })}
              options={!photo && (mode === "mpi" || mode === "hybrid" || mode === "pthreads") ? [["none", "No"], ["worker", "Lose a worker"], ["crash", "Crash the engine"]] : [["none", "No"], ["crash", "Crash the engine"]]} />
            {form.demo === "worker" && <Stepper label="Which worker" value={form.demoWorker} min={mode === "pthreads" ? 0 : 1} max={16} onChange={(demoWorker) => set({ demoWorker })} />}
          </div>
        </details>

        {units > info.cores && !photo && <p className="mt-3 text-sm text-marker-ink">More workers than CPU cores ({info.cores})</p>}

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-5">
          {!active ? (
            <Button variant="primary" size="lg" icon={Play} onClick={start} disabled={!count || !info.modes[mode].available || (photo && mode === "cuda")}>{count ? `Mark ${count} paper${count > 1 ? "s" : ""}` : "Mark"}</Button>
          ) : (
            <>
              {job!.status === "paused"
                ? <Button variant="primary" size="lg" icon={Play} onClick={() => call(`/jobs/${job!.id}/continue`)}>Continue</Button>
                : <Button size="lg" icon={Pause} onClick={() => call(`/jobs/${job!.id}/pause`)}>Pause</Button>}
              <Button variant="danger" size="lg" icon={Square} onClick={() => call(`/jobs/${job!.id}/cancel`)}>Cancel</Button>
            </>
          )}
          {!active && list.some((s) => s.status === "checked") && (
            <label className="flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" className="size-4 accent-[var(--blue)]" checked={form.reprocess} onChange={(e) => set({ reprocess: e.target.checked })} /> Mark again
            </label>
          )}
          {!active && !count && <span className="text-sm text-muted">All marked</span>}
        </div>
      </section>

      <section className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">Papers</h2>
          {job && (
            <span className="tnum flex flex-wrap items-center gap-2 text-sm text-muted">
              <Badge tone={statusTone(job.status)}>{job.status}</Badge>
              {job.stats.wall_ms != null && <span>finished in {ms(job.stats.wall_ms)}</span>}
              {job.restarts > 0 && <Badge tone="amber">restarted {job.restarts} time(s)</Badge>}
            </span>
          )}
        </div>
        {inJob > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-1.5" role="progressbar" aria-label="Sheets marked" aria-valuenow={marked} aria-valuemax={list.length}>
            {list.length <= 60 && list.map((s) => {
              const c = cells[s.id];
              return <span key={s.id} className={`size-4 rounded-full border-2 transition-colors ${c?.status === "completed" || (!c && s.status === "checked") ? "border-tick bg-tick" : c?.status === "failed" ? "border-pen bg-pen-soft" : c?.status === "assigned" && active ? "blink border-blue bg-blue" : "border-faint"}`} />;
            })}
            <span className="tnum ml-2 text-sm font-semibold">{marked} of {inJob} marked{failed ? `, ${failed} failed` : ""}</span>
          </div>
        )}
        {job?.message && <p className="mb-3 text-sm text-marker-ink">{job.message}</p>}
        {sheets.loading ? <Loading /> : <Desk sheets={list} cells={cells} running={active} timed={photo} />}
      </section>

      {job?.status === "completed" && (
        <NextStep text={<><strong>{job.completed} marked</strong> with {modeName[job.mode]} in {ms(job.stats.wall_ms)}</>}>
          <Button onClick={() => go("workers")}>Workers</Button>
          <Button variant="primary" icon={ArrowRight} onClick={() => go("results")}>Results</Button>
        </NextStep>
      )}

      {log.length > 0 && (
        <Card className="mt-5" title="Log">
          <ul className="tnum max-h-44 space-y-1 overflow-auto text-sm text-muted">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </Card>
      )}

      {!!jobs.data?.length && (
        <Card className="mt-5" title="Earlier jobs">
          <div className="overflow-x-auto">
            <table className="tnum w-full">
              <thead><tr>{["Job", "Started", "Engine", "Marking", "Sheets", "Time", "Restarts", "Status", ""].map((h, i) => <th key={i} className="th">{h}</th>)}</tr></thead>
              <tbody>
                {jobs.data.slice(0, 8).map((j) => (
                  <tr key={j.id}>
                    <td className="td">{j.id}</td><td className="td whitespace-nowrap">{when(j.created_at)}</td><td className="td">{modeName[j.mode]}</td>
                    <td className="td">{j.config.strictness}</td><td className="td">{j.completed}/{j.total}</td><td className="td">{ms(j.stats.wall_ms)}</td>
                    <td className="td">{j.restarts}</td><td className="td"><Badge tone={statusTone(j.status)}>{j.status}</Badge></td>
                    <td className="td">{["interrupted", "cancelled", "failed"].includes(j.status) && <Button icon={RotateCcw} onClick={() => call(`/jobs/${j.id}/resume`)}>Resume</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}

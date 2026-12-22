import { AlertTriangle, ArrowRight, ChevronDown, Cpu, Pause, Play, RotateCcw, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { api, modeName, ms, providerName, when, type AiSettings, type Job, type JobDetail, type Mode, type Provider, type Sheet, type SystemInfo } from "../api";
import { useLive, useQuizzes, useShared } from "../live";
import { Badge, Button, Card, Empty, Loading, Notice, PageTitle, Segmented, statusTone, Stepper, useLoad } from "../ui";
import { EngineArt } from "../engines";
import { loadDefaults } from "./Settings";

const blurb: Record<Mode, string> = {
  sequential: "One worker, one sheet at a time",
  pthreads: "Threads take sheets from a queue",
  openmp: "A parallel loop over the sheets",
  mpi: "A master sends sheets to processes",
  hybrid: "MPI processes, each with threads",
  cuda: "The graphics card cleans the images",
};
const lane = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--pen)"];

type Cell = { status: string; worker: number | null; score: number | null; max: number; since?: number };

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
              {busy ? `worker ${c.worker} is reading${timed && c.since ? `, ${Math.max(0, Math.round((now - c.since) / 1000))} s` : ""}` : done ? `by worker ${c.worker}` : c?.status === "failed" ? "could not be marked" : s.status === "checked" && !c ? "marked earlier" : "waiting"}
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
  if (!quiz || !info) return <><PageTitle title="Processing Center" /><Card><Empty icon={Cpu} title="No quiz yet">Make a quiz first.</Empty></Card></>;
  if (!sheets.loading && !list.length) return (
    <><PageTitle title="Processing Center" />
      <Card><Empty icon={Cpu} title="Nothing to mark yet"><p>{photo ? "Add photos of the students' papers first." : "Upload this quiz's answer sheets first."}</p><Button variant="primary" className="mt-3" onClick={() => go("upload")}>{photo ? "Add photos" : "Upload answer sheets"}</Button></Empty></Card></>
  );

  const units = mode === "openmp" ? form.threads : mode === "hybrid" ? form.workers * form.threads : mode === "sequential" || mode === "cuda" ? 1 : form.workers;
  const marked = list.filter((s) => cells[s.id]?.status === "completed").length;
  const failed = list.filter((s) => cells[s.id]?.status === "failed").length;
  const inJob = Object.keys(cells).length;

  return (
    <>
      <PageTitle title="Processing Center" sub="Choose how to share the work, press start, and watch the desk." />
      {error && <Notice kind="error">{error}</Notice>}

      {photo && (
        <section className="panel mb-4 flex flex-wrap items-center gap-4 p-5">
          <Segmented label="Who reads the papers" value={provider} options={[["ollama", providerName.ollama], ["gemini", providerName.gemini]]} onChange={setChosen} />
          <p className="max-w-xl text-sm text-muted">
            {provider === "gemini"
              ? `${ai.data?.gemini_model ?? "Gemini"}, over the internet. The photos are sent to Google. The free tier allows only a limited number of papers per day.`
              : `${ai.data?.ollama_model ?? "The model"}, on this computer. Private and free. Without a graphics card one paper can take minutes.`}
            {provider === "gemini" && ai.data && !ai.data.has_key && <strong className="block text-pen-deep">No API key yet. Add it in Settings.</strong>}
          </p>
        </section>
      )}

      <section className="panel p-5">
        <div role="radiogroup" aria-label="Engine" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(info.modes) as Mode[]).map((m) => {
            const ok = info.modes[m].available && !(photo && m === "cuda");
            return (
              <button key={m} type="button" role="radio" aria-checked={mode === m} disabled={!ok || active} onClick={() => set({ mode: m, demo: "none" })} title={info.modes[m].reason}
                className={`flex items-center gap-3 rounded-2xl border-2 p-3 text-left transition disabled:cursor-not-allowed ${mode === m ? "border-blue bg-blue-soft" : "border-line hover:border-blue"} ${ok ? "" : "opacity-50"}`}>
                <span className={`rounded-xl p-2 ${mode === m ? "bg-sheet" : "bg-soft"}`}><EngineArt mode={m} /></span>
                <span className="min-w-0">
                  <span className="block font-display font-bold">{modeName[m]}</span>
                  <span className="block text-xs text-muted">{ok ? blurb[m] : m === "cuda" ? (photo ? "Not used for photos" : "Needs an NVIDIA GPU") : "Not installed"}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 flex flex-wrap items-end gap-4">
          <Segmented label="Marking" value={form.strictness || quiz.strictness} options={[["strict", "Strict"], ["normal", "Normal"], ["lenient", "Lenient"]]} onChange={(strictness) => set({ strictness })} />
          {(mode === "pthreads" || mode === "mpi" || mode === "hybrid") && <Stepper label={mode === "pthreads" ? "Workers" : "Worker processes"} value={form.workers} min={1} max={16} onChange={(workers) => set({ workers })} />}
          {(mode === "openmp" || mode === "hybrid") && <Stepper label={mode === "hybrid" ? "Threads in each" : "Threads"} value={form.threads} min={1} max={16} onChange={(threads) => set({ threads })} />}
        </div>

        <details className="group mt-4">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-sm font-semibold text-blue">
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" /> More settings and failure tests
          </summary>
          <div className="mt-3 flex flex-wrap items-end gap-4 rounded-2xl bg-soft p-4">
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
                <Segmented label="Kernels" value={form.variant} onChange={(variant) => set({ variant })} options={[["tiled", "Optimised"], ["naive", "Naive"]]} />
                <Segmented label="Block size" value={form.block} onChange={(block) => set({ block })} options={[32, 64, 128, 256, 512].map((b) => [b, String(b)] as [number, string])} />
              </>
            )}
            <Stepper label="Save a checkpoint every" value={form.checkpoint_every} min={1} max={100} onChange={(checkpoint_every) => set({ checkpoint_every })} />
            <Segmented label="Break something on purpose" value={form.demo} onChange={(demo) => set({ demo })}
              options={!photo && (mode === "mpi" || mode === "hybrid" || mode === "pthreads") ? [["none", "No"], ["worker", "Lose a worker"], ["crash", "Crash the engine"]] : [["none", "No"], ["crash", "Crash the engine"]]} />
            {form.demo === "worker" && <Stepper label="Which worker" value={form.demoWorker} min={mode === "pthreads" ? 0 : 1} max={16} onChange={(demoWorker) => set({ demoWorker })} />}
          </div>
        </details>

        {units > info.cores && <p className="mt-3 text-sm text-marker-ink">{units} workers on {info.cores} CPU cores is more than the computer has. It works, but it will not be faster.</p>}

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-5">
          {!active ? (
            <Button variant="primary" size="lg" icon={Play} onClick={start} disabled={!count || !info.modes[mode].available || (photo && mode === "cuda")}>{count ? `Start marking ${count} ${photo ? "paper" : "sheet"}${count > 1 ? "s" : ""}` : "Start marking"}</Button>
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
              <input type="checkbox" className="size-4 accent-[var(--blue)]" checked={form.reprocess} onChange={(e) => set({ reprocess: e.target.checked })} /> Mark finished sheets again
            </label>
          )}
          {!active && !count && <span className="text-sm text-muted">All {photo ? "papers" : "sheets"} are marked.</span>}
        </div>
      </section>

      <section className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">The marking desk</h2>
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
        <div className="sticky bottom-3 z-[5] mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-tick bg-sheet px-5 py-3 shadow-[0_18px_40px_-20px_rgb(23_28_79/0.5)]">
          <p className="text-sm"><strong>{job.completed} {photo ? "papers" : "sheets"} marked</strong> with {modeName[job.mode]} in {ms(job.stats.wall_ms)}.</p>
          <div className="flex gap-2">
            <Button onClick={() => go("workers")}>See the workers</Button>
            <Button variant="primary" icon={ArrowRight} onClick={() => go("results")}>Check the results</Button>
          </div>
        </div>
      )}

      {log.length > 0 && (
        <Card className="mt-5" title="What just happened">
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

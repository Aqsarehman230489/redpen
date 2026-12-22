import { Activity } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, modeName, ms, type Job, type JobDetail, type Task } from "../api";
import { Bars } from "../charts";
import { useLive } from "../live";
import { Badge, Card, Empty, Field, Loading, Notice, PageTitle, Progress, statusTone, useLoad } from "../ui";

export default function Workers() {
  const jobs = useLoad<Job[]>("/jobs");
  const [picked, setPicked] = useState<number | null>(null);
  const id = picked ?? jobs.data?.[0]?.id ?? null;
  const [job, setJob] = useState<JobDetail | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    if (!id) return;
    try { setJob(await api<JobDetail>(`/jobs/${id}`)); setError(""); } catch (e) { setError((e as Error).message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  useLive((e) => {
    if (e.type === "start") { setPicked(null); void jobs.reload(); }
    if (["assign", "result", "worker", "worker_failed", "job", "restart"].includes(e.type)) {
      window.clearTimeout(pending.current);
      pending.current = window.setTimeout(() => { void load(); if (e.type === "job") void jobs.reload(); }, 120);
    }
  });

  if (jobs.loading) return <Loading />;
  if (!jobs.data?.length) return <><PageTitle title="Worker Monitor" /><Card><Empty icon={Activity} title="No jobs yet">Start a job and its workers show up here.</Empty></Card></>;

  const tasks = job?.tasks ?? [];
  const mpi = job?.mode === "mpi" || job?.mode === "hybrid";
  const count = !job ? 0 : job.mode === "openmp" ? (job.config.level === "row" ? 1 : job.config.threads)
    : job.mode === "pthreads" || mpi ? job.config.workers : 1;
  const ids = Array.from({ length: count }, (_, i) => (mpi ? i + 1 : i));
  const threads = job?.mode === "hybrid" || (job?.mode === "openmp" && job.config.level === "row") ? job.config.threads : 1;
  const running = job?.status === "running" || job?.status === "paused";

  const cards = ids.map((w) => {
    const mine = tasks.filter((t) => t.worker === w);
    const records = job?.workers.filter((r) => r.worker === w) ?? [];
    const busy = records.length ? records.reduce((s, r) => s + r.busy_ms, 0)
      : mine.reduce((s, t) => s + (t.t_end != null && t.t_start != null ? t.t_end - t.t_start : 0), 0);
    const now = mine.filter((t) => t.status === "assigned");
    const failedWorker = records.some((r) => r.status === "failed");
    return {
      id: w, host: records[0]?.host, assigned: mine.length, completed: mine.filter((t) => t.status === "completed").length,
      failed: mine.filter((t) => t.status === "failed").length, busy, idle: records.length ? records.reduce((s, r) => s + r.idle_ms, 0) : null,
      status: failedWorker ? "failed" : now.length && running ? "running" : running ? "waiting" : "done", current: now.map((t) => t.label),
    };
  });

  /* timeline: only times the engine really reported */
  const end = Math.max(1, ...tasks.map((t) => t.t_end ?? t.t_start ?? 0));
  const bar = (t: Task) => {
    const open = t.t_end == null;
    const left = (100 * (t.t_start ?? 0)) / end;
    const width = open ? Math.max(100 - left, 1.5) : Math.max((100 * (t.t_end! - (t.t_start ?? 0))) / end, 0.6);
    const color = t.status === "failed" ? "bg-pen" : open ? "border border-dashed border-blue bg-blue-soft" : "bg-blue";
    return (
      <div key={t.sheet} className={`absolute top-1 h-6 overflow-hidden rounded-md px-1 text-[10px] leading-6 whitespace-nowrap ${color} ${open ? "text-blue" : "border-r-2 border-sheet text-white"}`}
        style={{ left: `${left}%`, width: `${width}%` }} title={`${t.label}: ${open ? "running" : ms(t.t_end! - t.t_start!)}`}>
        {t.label}
      </div>
    );
  };

  return (
    <>
      <PageTitle title="Worker Monitor" sub={mpi ? "MPI processes on this computer. Rank 0 is the master and only hands out work." : "Who marked what, and when."}>
        <Field label="Job" className="w-64">
          <select className="field" value={id ?? ""} onChange={(e) => setPicked(Number(e.target.value))}>
            {jobs.data.map((j) => <option key={j.id} value={j.id}>#{j.id} {modeName[j.mode]} ({j.status})</option>)}
          </select>
        </Field>
      </PageTitle>
      {error && <Notice kind="error">{error}</Notice>}
      {!job ? <Loading /> : (
        <>
          <Card className="mb-4">
            <div className="tnum mb-2 flex flex-wrap items-center gap-3 text-sm">
              <Badge tone={statusTone(job.status)}>{job.status}</Badge>
              <span>{job.completed + job.failed} of {job.total} sheets</span>
              <span className="text-muted">engine time {ms(job.stats.wall_ms)}</span>
              {job.stats.imbalance != null && <span className="text-muted">load imbalance {job.stats.imbalance.toFixed(2)} (1.00 is perfect)</span>}
              {mpi && <span className="text-muted">message time {ms(job.stats.comm_ms)}</span>}
              <span className="ml-auto text-muted">{job.checkpoints.length} checkpoint(s), {job.restarts} restart(s)</span>
            </div>
            <Progress value={job.completed + job.failed} total={job.total} />
            {job.message && <p className="mt-2 text-xs text-muted">{job.message}</p>}
          </Card>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {cards.map((c) => (
              <div key={c.id} className={`panel !border-2 p-4 ${c.status === "failed" ? "!border-pen" : c.status === "running" ? "!border-blue" : ""}`}>
                <div className="flex items-center justify-between">
                  <span className="font-display text-lg font-bold">{mpi ? "Rank" : "Worker"} {c.id}</span>
                  <Badge tone={statusTone(c.status)}>{c.status}</Badge>
                </div>
                <div className="truncate text-xs text-faint">{threads} thread(s){c.host ? ` on ${c.host}` : ""}</div>
                <dl className="tnum mt-3 grid grid-cols-3 gap-1 text-center">
                  {[["assigned", c.assigned], ["done", c.completed], ["failed", c.failed]].map(([k, v]) => (
                    <div key={k}><dd className="font-display text-2xl font-bold">{v}</dd><dt className="text-xs text-muted">{k}</dt></div>
                  ))}
                </dl>
                <div className="tnum mt-3 text-xs text-muted">busy {ms(c.busy)}{c.idle != null && `, idle ${ms(c.idle)}`}</div>
                <div className="h-4 truncate text-xs text-blue">{c.current.length > 0 && running ? `now: ${c.current.join(", ")}` : ""}</div>
              </div>
            ))}
          </div>

          <Card className="mt-4" title="Task timeline">
            {!tasks.some((t) => t.t_start != null) ? <p className="text-sm text-faint">Waiting for the first task.</p> : (
              <>
                {ids.map((w) => (
                  <div key={w} className="flex items-center gap-2">
                    <span className="w-16 shrink-0 text-xs text-muted">{mpi ? "rank" : "worker"} {w}</span>
                    <div className="relative h-7 flex-1 border-b border-line">{tasks.filter((t) => t.worker === w && t.t_start != null).map(bar)}</div>
                  </div>
                ))}
                <div className="tnum mt-1 ml-18 flex justify-between text-xs text-faint"><span>0</span><span>{ms(end / 2)}</span><span>{ms(end)}</span></div>
                {job.restarts > 0 && <p className="mt-2 text-xs text-marker-ink">After a restart the clock of the new process starts at zero again.</p>}
              </>
            )}
          </Card>

          <div className="mt-4">
            <Bars title="Worker utilisation" note="Busy and idle time of each worker, from the engine report" x="worker" unit=" ms" stacked
              series={[{ key: "busy", name: "busy" }, { key: "idle", name: "idle", color: "var(--line)" }]}
              data={job.workers.length ? cards.map((c) => ({ worker: `${mpi ? "rank" : "worker"} ${c.id}`, busy: Math.round(c.busy), idle: Math.round(c.idle ?? 0) })) : []} />
          </div>
        </>
      )}
    </>
  );
}

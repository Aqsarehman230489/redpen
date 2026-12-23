import { Cpu, Plus, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { api, modeName, ms, type Job, type Mode, type Quiz } from "../api";
import { EngineArt } from "../engines";
import { useLive, useShared } from "../live";
import { CountUp } from "../effects";
import { InkTrail, MarkingMachine } from "../machine";
import { Badge, Button, Empty, Loading, Notice, statusTone, useLoad } from "../ui";

interface Data {
  quizzes: number; students_processed: number; sheets_waiting: number; completed_jobs: number;
  avg_job_ms: number | null; avg_sheet_ms: number | null; active_workers: number;
  recent_jobs: (Job & { quiz: string })[];
  recent_quizzes: { id: number; title: string; created_at: string; sheets: number; checked: number }[];
}

export default function Overview() {
  const { data, error, reload } = useLoad<Data>("/overview");
  const { go, setQuizId, reloadQuizzes } = useShared();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const hero = useRef<HTMLElement>(null);
  useLive((e) => e.type === "job" && void reload());

  async function demo() {
    setBusy(true);
    try {
      const q = await api<Quiz>("/quizzes/demo", { method: "POST" });
      await api(`/quizzes/${q.id}/sample-sheets`, { method: "POST" });
      await reloadQuizzes();
      setQuizId(q.id);
      go("processing");
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <div className="text-on-muted"><Loading /></div>;

  return (
    <>
      {problem && <Notice kind="error">{problem}</Notice>}
      <section ref={hero} className="relative -mx-4 grid items-center gap-10 px-4 pt-4 pb-12 lg:grid-cols-[1.12fr_1fr]">
        <InkTrail area={hero} />
        <div className="relative">
          <h1 className="rise grad-text pb-2 text-[58px] leading-[0.9] sm:text-[84px] xl:text-[96px]">
            Give it the pile.<br />Get it back marked.
            <svg viewBox="0 0 40 34" className="ml-3 inline-block h-[0.6em] w-[0.7em] align-baseline" aria-hidden>
              <path d="M4 19 L 14 29 L 37 4" pathLength="1" className="ink ink-slow" style={{ animationDelay: "0.5s" }} fill="none" stroke="var(--pen)" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </h1>
          <p className="rise mt-6 max-w-md text-lg text-on-muted" style={{ animationDelay: "80ms" }}>Phone photos of the quizzes go in. Marked papers come out, checked side by side by parallel C engines.</p>
          <div className="rise mt-8 flex flex-wrap gap-3" style={{ animationDelay: "160ms" }}>
            <Button variant="primary" size="lg" icon={Plus} onClick={() => { setQuizId(0); go("quizzes"); }}>New quiz</Button>
            <Button size="lg" icon={Sparkles} busy={busy} onClick={() => void demo()} className="magnet">Try a sample</Button>
          </div>
          <p className="font-pen mt-8 -rotate-2 text-2xl text-on-faint max-[1024px]:hidden" aria-hidden>try writing on the desk with your mouse</p>
        </div>
        <MarkingMachine />
      </section>

      <dl className="tnum grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[["Quizzes", data.quizzes], ["Papers marked", data.students_processed], ["Not marked", data.sheets_waiting], ["Time per paper", ms(data.avg_sheet_ms)]].map(([k, v], i) => (
          <div key={k} className="rise" style={{ animationDelay: `${200 + i * 60}ms` }}>
            <div className="panel tilt px-5 py-5">
              <dt className="text-[13px] font-semibold text-on-muted">{k}</dt>
              <dd className="font-display text-5xl leading-none font-black text-on sm:text-6xl"><CountUp value={v} /></dd>
            </div>
          </div>
        ))}
      </dl>

      <section className="mt-14">
        <h2 className="grad-text pb-1 text-4xl sm:text-5xl">Five engines. The same marks.</h2>
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {(["sequential", "pthreads", "openmp", "mpi", "hybrid"] as Mode[]).map((m, i) => (
            <li key={m} className="rise" style={{ animationDelay: `${260 + i * 60}ms` }}>
              <div className="engine panel tilt h-full p-4">
                <span className="inline-block rounded-xl bg-sheet p-2.5 shadow-sm"><EngineArt mode={m} /></span>
                <span className="mt-3 block font-display text-2xl leading-tight font-extrabold text-on">{modeName[m]}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <div className="rise mt-12 grid gap-4 lg:grid-cols-3" style={{ animationDelay: "300ms" }}>
        <section className="panel min-w-0 p-6 lg:col-span-2">
          <h2 className="mb-3 text-3xl">Recent jobs</h2>
          {data.recent_jobs.length === 0 ? (
            <Empty icon={Cpu} title="Nothing marked yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead><tr>{["Job", "Quiz", "Engine", "Papers", "Time", "Status"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
                <tbody className="tnum">
                  {data.recent_jobs.map((j) => (
                    <tr key={j.id}>
                      <td className="td">{j.id}</td>
                      <td className="td">{j.quiz}</td>
                      <td className="td">{modeName[j.mode]}</td>
                      <td className="td">{j.completed}/{j.total}</td>
                      <td className="td">{ms(j.stats.process_ms)}</td>
                      <td className="td"><Badge tone={statusTone(j.status)}>{j.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="panel min-w-0 p-6">
          <h2 className="mb-3 text-3xl">Your quizzes</h2>
          {data.recent_quizzes.length === 0 ? <p className="text-sm text-muted">No quizzes yet.</p> : (
            <ul className="divide-y divide-line">
              {data.recent_quizzes.map((q) => (
                <li key={q.id}>
                  <button type="button" onClick={() => { setQuizId(q.id); go("results"); }} className="group flex w-full items-center gap-3 py-2.5 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold group-hover:text-pen">{q.title}</span>
                      <span className="block text-xs text-muted">{q.checked} of {q.sheets} marked</span>
                    </span>
                    <span className="font-pen text-2xl leading-none font-bold text-pen">{q.sheets ? Math.round((100 * q.checked) / q.sheets) : 0}%</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

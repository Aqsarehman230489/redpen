import { Check, Cpu, FileStack, PenLine, Plus, ScanLine, Sparkles } from "lucide-react";
import { useState } from "react";
import { api, modeName, ms, type Job, type Quiz } from "../api";
import { useLive, useShared } from "../live";
import { Glyph, ScoreMark } from "../pen";
import { stepsDone } from "../steps";
import { Badge, Button, Card, Empty, Loading, Notice, statusTone, useLoad } from "../ui";

interface Data {
  quizzes: number; students_processed: number; sheets_waiting: number; completed_jobs: number;
  avg_job_ms: number | null; avg_sheet_ms: number | null; active_workers: number;
  recent_jobs: (Job & { quiz: string })[];
  recent_quizzes: { id: number; title: string; created_at: string; sheets: number; checked: number }[];
}

/** An answer sheet being marked: what the app does, drawn. */
function HeroSheet() {
  const ink = "#171c4f";
  const rows: [number, number, string, number][] = [[158, 1, "tick", 0.5], [204, 3, "tick", 1.0], [250, 2, "cross", 1.5]];
  return (
    <div className="relative mx-auto w-[calc(100%-2rem)] max-w-[21rem]" aria-label="An answer sheet marked with red ticks and a score of 8 out of 10" role="img">
      <div className="paper absolute inset-0 translate-x-4 translate-y-3 rotate-[5deg] opacity-70" />
      <svg viewBox="0 0 320 400" className="paper relative block w-full -rotate-2">
        {[[14, 14], [294, 14], [14, 374], [294, 374]].map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="12" height="12" fill={ink} />)}
        <text x="34" y="62" fontSize="17" fontWeight="800" fill={ink} fontFamily="Bricolage Grotesque Variable">Operating Systems quiz</text>
        <text x="34" y="92" fontSize="12" fill="#6b709c">Name</text>
        <path d="M80 93 h180" stroke="#c5c9e2" />
        <text x="86" y="89" fontSize="20" fill="#2c3fbd" fontFamily="Caveat" fontWeight="600">Ayesha Khan</text>
        <path d="M34 122 h252" stroke="#e0e3f3" />
        {rows.map(([y, chosen, kind, delay], q) => (
          <g key={y}>
            <text x="34" y={y + 5} fontSize="13" fontWeight="700" fill={ink}>{q + 1}.</text>
            {[0, 1, 2, 3].map((i) => (
              <circle key={i} cx={74 + i * 34} cy={y} r="10" fill={i === chosen ? ink : "none"} stroke="#8a8fb6" strokeWidth="1.5" />
            ))}
            <Glyph kind={kind} x={236} y={y - 3} s={30} delay={delay} />
          </g>
        ))}
        <text x="34" y="300" fontSize="13" fontWeight="700" fill={ink}>4.</text>
        <rect x="54" y="284" width="190" height="70" fill="none" stroke="#c5c9e2" strokeWidth="1.5" />
        <g fill="none" stroke="#2c3fbd" strokeWidth="1.6" strokeLinecap="round" opacity="0.85">
          <path d="M64 303 q8 -9 16 0 t16 0 t18 -1 t14 2 m10 -2 q9 -7 18 0 t20 0 t17 -1 t22 1" />
          <path d="M64 322 q7 -8 14 0 t18 0 t15 1 m12 -1 q8 -8 17 0 t16 -1 t19 1 t13 -1" />
          <path d="M64 341 q9 -8 18 0 t15 0 t20 0" />
        </g>
        <Glyph kind="tick" x={266} y={316} s={30} delay={2.0} />
        <ScoreMark x={236} y={106} s={34} score={8} max={10} delay={2.4} />
      </svg>
    </div>
  );
}

const steps = [
  ["quizzes", "Quiz & Answers", FileStack],
  ["upload", "Students' Papers", ScanLine],
  ["processing", "Marking", Cpu],
  ["results", "Results", PenLine],
] as const;

export default function Overview() {
  const { data, error, reload } = useLoad<Data>("/overview");
  const { quiz, go, setQuizId, reloadQuizzes } = useShared();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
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
  if (!data) return <Loading />;
  const done = stepsDone(quiz);
  const now = done.indexOf(false);

  return (
    <>
      {problem && <Notice kind="error">{problem}</Notice>}
      <section className="grid items-center gap-10 py-4 lg:grid-cols-[1.15fr_1fr] lg:py-8">
        <div>
          <h1 className="max-w-xl text-4xl leading-[1.05] font-extrabold sm:text-5xl">Give it the pile. Get it back marked.</h1>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button variant="primary" size="lg" icon={Plus} onClick={() => go("quizzes")}>New quiz</Button>
            <Button size="lg" icon={Sparkles} busy={busy} onClick={demo}>Try a sample</Button>
          </div>
        </div>
        <HeroSheet />
      </section>

      <h2 className="mt-6 mb-3 text-xl font-bold">{quiz ? quiz.title : "Steps"}</h2>
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map(([key, title, Icon], i) => (
          <li key={key}>
            <a href={`#/${key}`} className={`panel block h-full p-4 transition hover:-translate-y-0.5 hover:border-faint ${i === now && quiz ? "!border-pen ring-3 ring-pen-soft" : ""}`}>
              <span className="flex items-center justify-between">
                <span className={`flex size-9 items-center justify-center rounded-full ${done[i] ? "bg-tick-soft text-tick" : i === now ? "bg-pen text-white" : "bg-soft text-muted"}`}>
                  {done[i] ? <Check className="size-5" strokeWidth={3} /> : <Icon className="size-[18px]" />}
                </span>
                <span className="font-pen text-2xl font-bold text-faint">{i + 1}</span>
              </span>
              <span className="mt-3 block font-display font-bold">{title}</span>
            </a>
          </li>
        ))}
      </ol>

      <dl className="panel tnum mt-6 grid grid-cols-2 divide-line max-sm:gap-y-3 sm:grid-cols-4 sm:divide-x">
        {[["Quizzes", data.quizzes], ["Papers marked", data.students_processed], ["Not marked", data.sheets_waiting], ["Time per paper", ms(data.avg_sheet_ms)]].map(([k, v]) => (
          <div key={k} className="px-5 py-4">
            <dt className="text-[13px] font-semibold text-muted">{k}</dt>
            <dd className="font-display text-3xl font-bold">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card title="Recent jobs" className="lg:col-span-2">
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
        </Card>
        <Card title="Your quizzes">
          {data.recent_quizzes.length === 0 ? <p className="text-sm text-muted">No quizzes yet.</p> : data.recent_quizzes.map((q) => (
            <button key={q.id} type="button" onClick={() => { setQuizId(q.id); go("results"); }} className="block w-full rounded-xl px-3 py-2 text-left hover:bg-soft">
              <span className="block truncate text-sm font-semibold">{q.title}</span>
              <span className="block text-xs text-muted">{q.checked} of {q.sheets} marked</span>
            </button>
          ))}
        </Card>
      </div>
    </>
  );
}

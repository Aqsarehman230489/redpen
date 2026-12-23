import { ArrowRight, Check, ChevronLeft, ChevronRight, ClipboardCheck, Download, Lock, Minus, Plus, Unlock, Users, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Answer, type Group, type MarkedPage, type Report, type StudentResult } from "../api";
import { Bars } from "../charts";
import { useLive, useQuizzes, useShared } from "../live";
import { Glyph, ScoreMark } from "../pen";
import { Badge, Button, buttonClass, Card, Empty, Loading, NextStep, Notice, PageTitle, Tabs, useLoad } from "../ui";

type Act = (path: string, json?: unknown, method?: string) => Promise<void>;

export function Confidence({ value }: { value: number }) {
  const [tone, word] = value >= 85 ? (["green", "clear"] as const) : value >= 65 ? (["amber", "fairly clear"] as const) : (["red", "unclear"] as const);
  return <Badge tone={tone}>read: {word} ({Math.round(value)}%)</Badge>;
}

/** The scanned page with the red pen on top, like a paper handed back. */
function MarkedPaper({ sheetId, pages, version }: { sheetId: number; pages: number; version: string }) {
  const marks = useLoad<{ pages: MarkedPage[] }>(`/sheets/${sheetId}/marks?v=${encodeURIComponent(version)}`);
  const [pen, setPen] = useState(true);
  return (
    <div>
      <label className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted">
        <input type="checkbox" className="size-4 accent-[var(--pen)]" checked={pen} onChange={(e) => setPen(e.target.checked)} /> Show red pen
      </label>
      <div className="space-y-4">
        {Array.from({ length: pages }, (_, i) => {
          const page = marks.data?.pages[i];
          return (
            <div key={i} className="paper relative">
              {(marks.data || marks.error) && <img src={`/api/sheets/${sheetId}/page/${i + 1}.png?turn=${page?.turn ?? 0}`} alt={`Page ${i + 1} of the paper`} className="block w-full" />}
              {pen && page && page.w > 0 && (
                <svg viewBox={`0 0 ${page.w} ${page.h}`} className="absolute inset-0 size-full" aria-hidden>
                  {page.marks.map((m, k) => m.kind === "score"
                    ? <ScoreMark key={k} x={m.at[0]} y={m.at[1]} s={page.w * 0.062} score={m.marks!} max={m.max!} delay={0.5} />
                    : <Glyph key={`${k}-${m.kind}`} kind={m.kind} x={m.at[0]} y={m.at[1]} s={page.w * 0.042} delay={Math.min(k * 0.07, 0.6)} />)}
                </svg>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A mark the teacher can type or step up and down. Saves when it changes. */
function MarkInput({ a, locked, act, compact }: { a: Answer; locked: boolean; act: Act; compact?: boolean }) {
  const [text, setText] = useState(String(a.marks));
  useEffect(() => setText(String(a.marks)), [a.marks]);
  const save = (value: number) => {
    const marks = Math.min(a.max_marks, Math.max(0, Math.round(value * 4) / 4));
    setText(String(marks));
    if (marks !== a.marks) void act(`/answers/${a.id}`, { marks });
  };
  const typed = () => { const n = Number(text); if (text.trim() === "" || Number.isNaN(n)) setText(String(a.marks)); else save(n); };
  const look = a.pending ? "bg-marker-soft text-marker-ink" : a.marks >= a.max_marks ? "text-tick" : a.marks <= 0 ? "text-pen" : "text-text";
  const box = `tnum rounded-lg border border-transparent bg-transparent text-center font-bold outline-none hover:border-line focus:border-blue focus:bg-sheet disabled:hover:border-transparent [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none ${look}`;
  if (compact) return (
    <input aria-label={`Marks for question ${a.number}`} type="number" min={0} max={a.max_marks} step={0.5} value={text} disabled={locked}
      className={`${box} !border-line w-12 px-1 py-0.5`} onClick={(e) => e.stopPropagation()} onChange={(e) => setText(e.target.value)}
      onBlur={typed} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setText(String(a.marks)); e.currentTarget.blur(); } }} />
  );
  return (
    <div className="inline-flex items-center rounded-md border border-line bg-sheet">
      <button type="button" className="p-2 text-muted disabled:opacity-30" aria-label={`Less marks for question ${a.number}`} disabled={locked || a.marks <= 0} onClick={() => save(a.marks - 0.5)}><Minus className="size-4" /></button>
      <input aria-label={`Marks for question ${a.number}`} type="number" min={0} max={a.max_marks} step={0.5} value={text} disabled={locked}
        className={`${box} w-14 py-1`} onChange={(e) => setText(e.target.value)} onBlur={typed} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      <span className="pr-1 text-sm text-muted">/ {a.max_marks}</span>
      <button type="button" className="p-2 text-muted disabled:opacity-30" aria-label={`More marks for question ${a.number}`} disabled={locked || a.marks >= a.max_marks} onClick={() => save(a.marks + 0.5)}><Plus className="size-4" /></button>
    </div>
  );
}

function AnswerCard({ a, photo, locked, act }: { a: Answer; photo: boolean; locked: boolean; act: Act }) {
  const full = a.marks >= a.max_marks;
  return (
    <li className={`rounded-lg border-2 bg-sheet p-4 ${a.pending ? "border-marker" : "border-line"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`font-pen flex size-9 items-center justify-center rounded-full text-xl font-bold ${full ? "bg-tick-soft text-tick" : a.marks <= 0 ? "bg-pen-soft text-pen-deep" : "bg-marker-soft text-marker-ink"}`}>{a.number}</span>
        <span className="min-w-0 flex-1 text-sm font-semibold">{a.question}</span>
      </div>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <div className="rounded-md bg-soft p-3"><dt className="text-xs font-semibold text-muted">Student</dt><dd className="mt-0.5 break-words">{a.text || <span className="text-faint">blank</span>}</dd></div>
        <div className="rounded-md bg-tick-soft p-3"><dt className="text-xs font-semibold text-tick">Correct</dt><dd className="mt-0.5 break-words">{a.model_answer}</dd></div>
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {a.pending && <Badge tone="amber">flagged, marked anyway</Badge>}
        {a.adjusted && <Badge tone="indigo">changed by you</Badge>}
        {photo
          ? <Badge tone={a.confidence >= 65 ? "green" : "red"}>{a.confidence >= 65 ? "read clearly" : "not clear"}</Badge>
          : <Confidence value={a.confidence} />}
        {a.qtype === "short" && <Badge tone="slate">{Math.round(a.similarity * 100)}% match</Badge>}
      </div>
      <p className="mt-2 text-xs text-muted">{a.explanation.replace(/\.$/, "")}. Suggested {a.suggested_marks} of {a.max_marks}.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <MarkInput a={a} locked={locked} act={act} />
        {a.pending && <Button variant="primary" icon={Check} disabled={locked} onClick={() => act(`/answers/${a.id}`, { marks: a.marks })}>Looks right</Button>}
      </div>
    </li>
  );
}

function Detail({ quizId, s, photo, locked, act, close, step }: { quizId: number; s: StudentResult; photo: boolean; locked: boolean; act: Act; close: () => void; step: (d: number) => void }) {
  const [who, setWho] = useState({ roll: s.roll, name: s.name });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [close]);
  return (
    <div role="dialog" aria-label={`Answer sheet of ${s.name || s.filename}`} className="fixed inset-0 z-30 overflow-auto bg-[#0b0e2b]/70 p-3 backdrop-blur-sm" onClick={close}>
      <div className="mx-auto max-w-6xl rounded-lg bg-desk p-4 lg:p-5" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Button icon={ChevronLeft} aria-label="Previous student" onClick={() => step(-1)} />
          <Button icon={ChevronRight} aria-label="Next student" onClick={() => step(1)} />
          <input aria-label="Roll number" className="field !w-28" placeholder="Roll no." value={who.roll} disabled={locked} onChange={(e) => setWho({ ...who, roll: e.target.value })} />
          <input aria-label="Student name" className="field !w-52 font-semibold" placeholder="Name" value={who.name} disabled={locked} onChange={(e) => setWho({ ...who, name: e.target.value })} />
          {(who.roll !== s.roll || who.name !== s.name) && <Button disabled={locked} onClick={() => act(`/quizzes/${quizId}/students/${s.sheet_id}`, who)}>Save name</Button>}
          <span className="font-pen tnum ml-auto text-4xl font-bold text-pen">{s.total}</span>
          <Button variant="ghost" icon={X} onClick={close} aria-label="Close" />
        </div>
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <div className="lg:max-h-[78vh] lg:overflow-auto lg:pr-1">
            <MarkedPaper sheetId={s.sheet_id} pages={s.pages} version={s.answers.map((a) => `${a.marks}${a.pending ? "?" : ""}`).join("-")} />
          </div>
          <ul className="space-y-3 lg:max-h-[78vh] lg:overflow-auto lg:pr-1">
            {!s.ok && <li><Notice kind="error">{s.error}</Notice></li>}
            {s.answers.map((a) => <AnswerCard key={`${a.id}-${a.marks}-${a.pending}`} a={a} photo={photo} locked={locked} act={act} />)}
          </ul>
        </div>
      </div>
    </div>
  );
}

function GroupCard({ g, locked, act }: { g: Group; locked: boolean; act: Act }) {
  const [marks, setMarks] = useState("");
  const [open, setOpen] = useState(g.size > 1);
  return (
    <div className="panel p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display font-bold">Question {g.number}</span>
        <Badge tone="indigo">{g.size} student{g.size > 1 ? "s" : ""}</Badge>
        {g.incorrect && <Badge tone="red">{g.size > 1 ? "same wrong answer" : "low marks"}</Badge>}
        <button type="button" className="ml-auto text-sm font-semibold text-blue hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"} answers</button>
      </div>
      <p className="mt-2 rounded-md bg-soft p-3 text-sm">{g.label}</p>
      {open && (
        <ul className="mt-2 divide-y divide-line px-1 text-sm">
          {g.members.map((m) => (
            <li key={m.answer_id} className="flex gap-3 py-2"><span className="w-28 shrink-0 truncate font-semibold">{m.name || m.roll}</span><span className="min-w-0 flex-1 break-words text-muted">{m.text}</span><span className="tnum font-bold">{m.marks}</span></li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex items-center gap-2">
        <input aria-label="Marks for the whole group" className="field !w-24" type="number" min={0} max={g.max_marks} step={0.5} placeholder={`of ${g.max_marks}`} value={marks} disabled={locked} onChange={(e) => setMarks(e.target.value)} />
        <Button disabled={locked || marks === ""} onClick={() => act(`/groups/${g.id}`, { marks: Number(marks) })}><span className="whitespace-nowrap">{g.size > 1 ? `Give to all ${g.size}` : "Give marks"}</span></Button>
      </div>
    </div>
  );
}

export default function Results() {
  const { quiz, loading, reload: reloadQuizzes } = useQuizzes();
  const report = useLoad<Report>(quiz ? `/quizzes/${quiz.id}/results` : null);
  const [tab, setTab] = useState<"students" | "groups" | "questions">("students");
  const [open, setOpen] = useState<number | null>(null);
  const [onlyReview, setOnlyReview] = useState(false);
  const [error, setError] = useState("");
  const { go, setQuizId } = useShared();
  useLive((e) => e.type === "job" && e.job.status !== "running" && void report.reload());

  const act: Act = async (path, json, method = "PUT") => {
    setError("");
    try {
      await api(path, { method, json });
      await Promise.all([report.reload(), reloadQuizzes()]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (loading) return <Loading />;
  if (!quiz) return <><PageTitle title="Results" /><Card><Empty icon={ClipboardCheck} title="No quiz picked"><Button variant="primary" className="mt-2" onClick={() => go("quizzes")}>Quiz & Answers</Button></Empty></Card></>;
  const data = report.data;
  const students = data?.students ?? [];
  const checked = students.filter((s) => s.ok);
  const pending = students.reduce((n, s) => n + s.pending_review, 0);
  const average = checked.length ? checked.reduce((n, s) => n + s.total, 0) / checked.length : 0;
  const best = checked.length ? Math.max(...checked.map((s) => s.total)) : 0;
  const locked = !!data?.finalized;
  const shown = students.filter((s) => !onlyReview || s.pending_review || !s.ok);
  const step = (d: number) => {
    const i = shown.findIndex((s) => s.sheet_id === open);
    setOpen(shown[(i + d + shown.length) % shown.length]?.sheet_id ?? null);
  };

  return (
    <>
      <PageTitle title="Results" sub={quiz.title}>
        <a href={`/api/quizzes/${quiz.id}/export.xlsx`} className={buttonClass()}><Download className="size-4" /> Excel</a>
        <a href={`/api/quizzes/${quiz.id}/export.csv`} className={buttonClass()}><Download className="size-4" /> CSV</a>
        <Button variant={locked ? "secondary" : "primary"} icon={locked ? Unlock : Lock} disabled={!students.length}
          onClick={() => act(`/quizzes/${quiz.id}/finalize?final=${!locked}`, undefined, "POST")}>
          {locked ? "Reopen" : "Finalize"}
        </Button>
      </PageTitle>
      {error && <Notice kind="error">{error}</Notice>}
      {report.error && <Notice kind="error">{report.error}</Notice>}
      {locked && <Notice kind="ok">Finalized. Press Reopen to change marks.</Notice>}
      {report.loading || !data ? <Loading /> : !students.length ? (
        <Card><Empty icon={Users} title="No results yet"><Button variant="primary" className="mt-2" onClick={() => go("upload")}>Add papers</Button></Empty></Card>
      ) : (
        <>
          <dl className="panel tnum mb-5 grid grid-cols-2 sm:grid-cols-4">
            {[["Marked", `${checked.length}/${students.length}`], ["Average", `${average.toFixed(1)} / ${data.max_total}`], ["Top score", `${best} / ${data.max_total}`], ["Flagged", `${pending}`]].map(([k, v], i) => (
              <div key={k} className={`px-5 py-4 ${i === 3 && pending ? "rounded-r-2xl bg-marker-soft" : ""}`}>
                <dt className="text-[13px] font-semibold text-muted">{k}</dt>
                <dd className="font-display text-4xl leading-none font-black">{v}</dd>
              </div>
            ))}
          </dl>
          <Tabs tabs={[["students", "Students"], ["groups", "Similar answers"], ["questions", "Questions"]]} value={tab} onChange={setTab} />
          {tab === "students" && (
            <Card action={<label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" className="size-4 accent-[var(--blue)]" checked={onlyReview} onChange={(e) => setOnlyReview(e.target.checked)} /> only flagged</label>} title="Students">
              <div className="overflow-x-auto">
                <table className="tnum w-full">
                  <thead><tr><th className="th">Roll no.</th><th className="th">Name</th>{data.questions.map((q) => <th key={q.number} className="th text-center">Q{q.number}</th>)}<th className="th">Total</th><th className="th">Review</th></tr></thead>
                  <tbody>
                    {shown.map((s) => (
                      <tr key={s.sheet_id} className="cursor-pointer hover:bg-soft" onClick={() => setOpen(s.sheet_id)}>
                        <td className="td">{s.roll || "-"}</td>
                        <td className="td"><button type="button" className="font-semibold text-blue">{s.name || s.filename}</button></td>
                        {data.questions.map((q) => {
                          const a = s.answers.find((x) => x.number === q.number);
                          return <td key={q.number} className="td text-center">{a ? <MarkInput key={`${a.id}-${a.marks}`} a={a} locked={locked} act={act} compact /> : "-"}</td>;
                        })}
                        <td className="td"><span className="font-pen text-2xl leading-none font-bold text-pen">{s.ok ? s.total : "-"}</span></td>
                        <td className="td">{!s.ok ? <Badge tone="red">failed</Badge> : s.pending_review ? <Badge tone="amber">{s.pending_review} flagged</Badge> : <Badge tone="green">done</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {tab === "groups" && (
            <>
              <div className="grid items-start gap-4 lg:grid-cols-2">{data.groups.map((g) => <GroupCard key={`${g.id}-${g.incorrect}`} g={g} locked={locked} act={act} />)}</div>
            </>
          )}
          {tab === "questions" && (
            <Bars title="Average score per question" note="%" x="question" unit="%" series={[{ key: "score", name: "average score" }]}
              data={data.questions.map((q) => {
                const got = checked.reduce((n, s) => n + (s.answers.find((a) => a.number === q.number)?.marks ?? 0), 0);
                return { question: `Q${q.number}`, score: checked.length ? Math.round((100 * got) / (checked.length * q.max_marks)) : 0 };
              })} />
          )}
        </>
      )}
      {students.length > 0 && (
        <NextStep text={locked ? <strong>Finalized. The marks are saved.</strong> : pending
          ? <><strong className="text-text">All marked.</strong> {pending} answer{pending > 1 ? "s were" : " was"} flagged for a look. Checking {pending > 1 ? "them" : "it"} is up to you.</>
          : <strong>All marked.</strong>}>
          {locked ? (
            <>
              <a href={`/api/quizzes/${quiz.id}/export.xlsx`} className={buttonClass()}><Download className="size-4" /> Excel</a>
              <Button variant="primary" icon={ArrowRight} onClick={() => { setQuizId(0); go("quizzes"); }}>Next quiz</Button>
            </>
          ) : (
            <>
              {pending > 0 && <Button onClick={() => { setTab("students"); setOnlyReview(true); scrollTo({ top: 0, behavior: "smooth" }); }}>Show flagged</Button>}
              <Button variant="primary" icon={Lock} onClick={() => act(`/quizzes/${quiz.id}/finalize?final=true`, undefined, "POST")}>Finalize marks</Button>
            </>
          )}
        </NextStep>
      )}
      {open != null && data && students.some((s) => s.sheet_id === open) && (
        <Detail key={open} quizId={quiz.id} photo={quiz.kind === "photo"} s={students.find((s) => s.sheet_id === open)!} locked={locked} act={act} close={() => setOpen(null)} step={step} />
      )}
    </>
  );
}

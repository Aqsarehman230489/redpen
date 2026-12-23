import { ArrowRight, CheckCircle2, ChevronDown, Download, FileStack, FileText, FileUp, Keyboard, Loader2, Minus, Plus, RotateCcw, Sparkles, Trash2, UploadCloud } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, providerName, type AiSettings, type Kind, type Provider, type Question, type Quiz, type Strictness } from "../api";
import { useQuizzes, useShared } from "../live";
import { Badge, Button, buttonClass, Card, Empty, Field, FileButton, Loading, NextStep, Notice, PageTitle, Segmented, Stepper, useLoad } from "../ui";

interface Draft { id: number | null; title: string; course: string; kind: Kind; strictness: Strictness; questions: Question[] }
interface Reading {
  task?: string; status: "reading" | "done" | "failed"; error?: string; title?: string; questions?: Question[];
  files?: string[]; how?: "typed" | "text" | "photo"; provider?: Provider; elapsed?: number; seconds?: number; claimed?: boolean;
}
interface Got { files: string[]; count: number; how?: Reading["how"]; seconds?: number; provider?: Provider }
type Way = "upload" | "type";

const blank = (number: number): Question => ({ number, qtype: "mcq", text: "", max_marks: 1, options: 4, answer_key: "A", keywords: "", tolerance: 0 });
const draftOf = (q: Quiz): Draft => ({ id: q.id, title: q.title, course: q.course, kind: q.kind, strictness: q.strictness, questions: q.questions });
const fresh = (): Draft => ({ id: null, title: "", course: "", kind: "photo", strictness: "normal", questions: [blank(1)] });

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Drop a photo or PDF of the quiz. A typed PDF with answers is read at once;
    anything else goes to the AI, and the page shows the file while it reads. */
function ReadQuiz({ onDone, fail, onBusy }: { onDone: (r: Reading) => void; fail: (text: string) => void; onBusy: (busy: boolean) => void }) {
  const ai = useLoad<AiSettings>("/ai");
  const [chosen, setChosen] = useState<Provider | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [phase, setPhase] = useState<"idle" | "uploading" | "reading">("idle");
  const [how, setHow] = useState<Reading["how"]>();
  const [since, setSince] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [over, setOver] = useState(false);
  const alive = useRef(true);
  const provider = chosen ?? ai.data?.provider ?? "ollama";
  useEffect(() => { alive.current = true; return () => { alive.current = false; onBusy(false); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onBusy(phase !== "idle"), [phase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!since) return;
    const tick = () => setSeconds(Math.round((Date.now() - since) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [since]);

  async function follow(task: string) {
    for (;;) {
      if (!alive.current) return;
      const r = await api<Reading>(`/ai/read-paper/${task}`);
      if (!alive.current) return;
      if (r.status === "failed") throw new Error(r.error);
      if (r.status === "done") { onDone(r); return; }
      await wait(1500);
    }
  }

  async function run(work: () => Promise<void>) {
    try { await work(); } catch (e) { if (alive.current) fail((e as Error).message); }
    finally { if (alive.current) { setPhase("idle"); setSince(0); } }
  }

  // came back to this page while a reading was going on: follow it, or pick up its result
  useEffect(() => {
    void api<Reading | null>("/ai/read-paper").then((r) => {
      if (!r?.task || !alive.current || (r.status !== "reading" && r.claimed)) return;
      setFiles(r.files ?? []);
      setHow(r.how);
      setChosen(r.provider ?? null);
      setPhase("reading");
      setSince(Date.now() - (r.elapsed ?? 0) * 1000);
      void run(() => follow(r.task!));
    }).catch(() => undefined);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function read(list: File[]) {
    if (!list.length || phase !== "idle") return;
    const form = new FormData();
    list.forEach((f) => form.append("files", f));
    setFiles(list.map((f) => f.name));
    setHow(list.every((f) => f.name.toLowerCase().endsWith(".pdf")) ? undefined : "photo");
    setPhase("uploading");
    setSince(Date.now());
    fail("");
    void run(async () => {
      const { task } = await api<{ task: string }>(`/ai/read-paper?provider=${provider}`, { method: "POST", body: form });
      setPhase("reading");
      const first = await api<Reading>(`/ai/read-paper/${task}`);
      setHow(first.how);
      if (first.status === "done") { onDone(first); return; }
      if (first.status === "failed") throw new Error(first.error);
      await wait(1000);
      await follow(task);
    });
  }

  if (phase !== "idle") {
    const laptop = provider === "ollama";
    const hint = how === "photo"
      ? laptop ? "The laptop AI needs 1 to 3 minutes for a photo. Google AI needs a few seconds." : "Google AI needs a few seconds."
      : how === "text" ? (laptop ? "Typed PDF, so the AI reads its text. A minute or two on the laptop AI." : "Typed PDF, so the AI reads its text.") : "";
    return (
      <div className="px-5 pb-5">
        <div className="rounded-lg border-2 border-pen/40 bg-pen-soft/60 p-4" role="status" aria-live="polite">
          <ul className="space-y-2">
            {files.map((name) => (
              <li key={name} className="flex items-center gap-3">
                <FileText className="size-5 shrink-0 text-pen" />
                <span className="min-w-0 flex-1 truncate font-semibold">{name}</span>
                {phase === "uploading"
                  ? <span className="flex items-center gap-1 text-sm text-muted"><Loader2 className="size-4 animate-spin" /> uploading</span>
                  : <span className="flex items-center gap-1 text-sm font-semibold text-tick"><CheckCircle2 className="size-4" /> uploaded</span>}
              </li>
            ))}
          </ul>
          {phase === "reading" && (
            <div className="mt-4 flex items-center gap-3 border-t border-line pt-3">
              <Loader2 className="size-6 shrink-0 animate-spin text-pen" />
              <div>
                <p className="font-display text-lg leading-tight font-bold">Reading the questions, {seconds} s</p>
                <p className="text-sm text-muted">{hint} You can leave this page, it keeps reading.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="px-5 pb-5">
      <label
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); read(Array.from(e.dataTransfer.files)); }}
        className={`flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-4 py-8 text-center transition focus-within:border-blue ${over ? "border-pen bg-pen-soft" : "border-line hover:border-pen"}`}>
        <UploadCloud className="size-8 text-pen" />
        <span className="font-display text-lg font-bold">Drop the quiz here</span>
        <span className="text-sm text-muted">Photo or PDF. A typed PDF with the answers is read at once.</span>
        <input type="file" multiple accept="image/*,.pdf,.heic,.heif" className="sr-only"
          onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ""; read(list); }} />
      </label>
      <div className="mt-3 flex justify-end">
        <Segmented label="Read with" value={provider} options={[["ollama", providerName.ollama], ["gemini", providerName.gemini]]} onChange={setChosen} />
      </div>
    </div>
  );
}

function QuestionRow({ q, edit, remove }: { q: Question; edit: (patch: Partial<Question>) => void; remove: () => void }) {
  return (
    <li className="grid gap-x-4 border-t border-line py-5 first:border-0 sm:grid-cols-[3rem_1fr]">
      <span className="font-pen mb-2 flex size-11 items-center justify-center rounded-full border-2 border-pen text-2xl font-bold text-pen">{q.number}</span>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Segmented label="Type" value={q.qtype} options={[["mcq", "MCQ"], ["numeric", "Number"], ["short", "Written"]]}
            onChange={(qtype) => edit({ qtype, answer_key: qtype === "mcq" ? "A" : "" })} />
          <div className="flex items-end gap-2">
            <Stepper label="Marks" value={q.max_marks} min={0.5} max={100} step={0.5} onChange={(max_marks) => edit({ max_marks })} />
            <Button variant="ghost" icon={Trash2} aria-label={`Remove question ${q.number}`} title="Remove" onClick={remove} />
          </div>
        </div>
        <input aria-label={`Question ${q.number}`} className="field !text-base font-semibold" placeholder="Question" value={q.text} onChange={(e) => edit({ text: e.target.value })} />
        {q.qtype === "mcq" && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="label !mb-0">Answer</span>
            <div role="radiogroup" aria-label={`Correct choice of question ${q.number}`} className="flex flex-wrap gap-2">
              {Array.from({ length: q.options }, (_, i) => "ABCDEFGH"[i]).map((letter) => (
                <button key={letter} type="button" role="radio" aria-checked={q.answer_key === letter} onClick={() => edit({ answer_key: letter })}
                  className={`flex size-10 items-center justify-center rounded-full border-2 text-sm font-bold transition ${q.answer_key === letter
                    ? "border-tick bg-tick text-white" : "border-line text-muted hover:border-tick"}`}>
                  {letter}
                </button>
              ))}
            </div>
            <span className="ml-auto flex items-center gap-1 text-xs text-muted">
              <Button variant="ghost" icon={Minus} aria-label="One choice less" disabled={q.options <= 2}
                onClick={() => edit({ options: q.options - 1, answer_key: q.answer_key >= "ABCDEFGH"[q.options - 1] ? "A" : q.answer_key })} />
              {q.options} choices
              <Button variant="ghost" icon={Plus} aria-label="One choice more" disabled={q.options >= 8} onClick={() => edit({ options: q.options + 1 })} />
            </span>
          </div>
        )}
        {q.qtype === "numeric" && (
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field label="Answer"><input className="field" value={q.answer_key} onChange={(e) => edit({ answer_key: e.target.value })} placeholder="0.75" /></Field>
            <Field label="Allowed difference"><input className="field" type="number" min={0} step="any" value={q.tolerance} onChange={(e) => edit({ tolerance: Number(e.target.value) })} /></Field>
          </div>
        )}
        {q.qtype === "short" && (
          <>
            <Field label="Answer"><textarea className="field" rows={2} value={q.answer_key} onChange={(e) => edit({ answer_key: e.target.value })} /></Field>
            <Field label="Key words (optional)"><input className="field" value={q.keywords} onChange={(e) => edit({ keywords: e.target.value })} placeholder="thread, shared memory" /></Field>
          </>
        )}
      </div>
    </li>
  );
}

export default function Quizzes() {
  const { data, quiz, error, loading, reload } = useQuizzes();
  const { setQuizId, go, fresh: writingNew } = useShared();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [way, setWay] = useState<Way>("type");
  const [got, setGot] = useState<Got | null>(null);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (writingNew) { if (!draft || draft.id !== null) { setDraft(fresh()); setWay("upload"); setGot(null); } return; }
    if (quiz && draft?.id !== quiz.id && !(draft && draft.id === null)) { setDraft(draftOf(quiz)); setWay("type"); }
  }, [quiz, draft, writingNew]);

  async function act(work: () => Promise<string | void>) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await work();
      if (text) setMessage({ kind: "ok", text });
    } catch (e) {
      setMessage({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const open = (q: Quiz) => { setQuizId(q.id); setDraft(draftOf(q)); setWay("type"); setGot(null); setMessage(null); };
  const start = () => { setQuizId(0); setDraft(fresh()); setWay("upload"); setGot(null); setMessage(null); };
  const saveAndGo = () => act(async () => {
    let id = draft!.id;
    if (changed) {
      const d = { ...draft!, questions: draft!.questions.map((q) => ({ ...q, text: q.text.trim() || `Question ${q.number}` })) };
      const saved = await api<Quiz>(d.id ? `/quizzes/${d.id}` : "/quizzes", { method: d.id ? "PUT" : "POST", json: d });
      await reload();
      setDraft(draftOf(saved));
      id = saved.id;
    }
    setQuizId(id);
    go("upload");
  });
  const demo = () => act(async () => {
    const q = await api<Quiz>("/quizzes/demo", { method: "POST" });
    await reload();
    open(q);
  });
  const remove = () => {
    if (!draft?.id || !confirm(`Delete "${draft.title}" with its papers and results?`)) return;
    void act(async () => {
      await api(`/quizzes/${draft.id}`, { method: "DELETE" });
      setDraft(null);
      setQuizId(null);
      await reload();
    });
  };
  const importKey = (file: File) => act(async () => {
    const form = new FormData();
    form.append("file", file);
    const questions = await api<Question[]>("/quizzes/parse-key", { method: "POST", body: form });
    setDraft({ ...draft!, questions });
    setWay("type");
  });
  const uploadPaper = (file: File) => act(async () => {
    const form = new FormData();
    form.append("file", file);
    await api(`/quizzes/${draft!.id}/paper`, { method: "POST", body: form });
    await reload();
  });

  const edit = (i: number, patch: Partial<Question>) =>
    setDraft({ ...draft!, questions: draft!.questions.map((q, k) => (k === i ? { ...q, ...patch } : q)) });
  const nextNumber = () => Math.max(0, ...draft!.questions.map((q) => q.number)) + 1;
  const saved = data?.find((q) => q.id === draft?.id);
  const total = draft?.questions.reduce((s, q) => s + (Number(q.max_marks) || 0), 0) ?? 0;
  const changed = !saved || JSON.stringify(draftOf(saved)) !== JSON.stringify(draft);
  const unanswered = draft?.questions.find((q) => !q.answer_key.trim());
  const ready = !!draft?.title.trim() && !!draft.questions.length && !unanswered && (way === "type" || !!got);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (loading) return <Loading />;
  return (
    <>
      <PageTitle title="Quiz & Answers">
        <Button icon={Sparkles} onClick={demo} busy={busy}>Sample quiz</Button>
        <Button variant="primary" icon={Plus} onClick={start}>New quiz</Button>
      </PageTitle>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}

      {!!data?.length && (
        <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
          {data.map((q) => (
            <button key={q.id} type="button" onClick={() => open(q)} aria-pressed={draft?.id === q.id}
              className={`panel tilt min-w-44 px-4 py-2.5 text-left ${draft?.id === q.id ? "!border-pen ring-3 ring-pen-soft" : ""}`}>
              <span className="block max-w-56 truncate text-sm font-bold">{q.title}</span>
              <span className="block text-xs text-muted">{q.questions.length} questions, {q.sheets} papers</span>
            </button>
          ))}
        </div>
      )}

      {!draft ? (
        <Card><Empty icon={FileStack} title="No quiz yet"><Button variant="primary" icon={Plus} className="mt-2" onClick={start}>New quiz</Button></Empty></Card>
      ) : (
        <>
          <section className="panel">
            <div className="grid gap-4 border-b border-line p-5 md:grid-cols-[1fr_auto] md:items-end">
              <Field label="Quiz name"><input className="field font-display !text-xl font-bold" placeholder="Operating Systems quiz 2" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
              <div className="flex items-end gap-2">
                <Segmented label="Marking" value={draft.strictness} options={[["strict", "Strict"], ["normal", "Normal"], ["lenient", "Lenient"]]}
                  onChange={(strictness) => setDraft({ ...draft, strictness })} />
                {saved?.finalized && <Badge tone="green">finalized</Badge>}
              </div>
            </div>

            <div className="px-5 pt-5">
              <span className="label">Questions and answers</span>
              <div role="radiogroup" aria-label="Questions and answers" className="grid gap-3 sm:grid-cols-2">
                {([["upload", "Upload the quiz", FileUp], ["type", "Type them", Keyboard]] as const).map(([key, title, Icon]) => (
                  <button key={key} type="button" role="radio" aria-checked={way === key} onClick={() => setWay(key)}
                    className={`flex items-center gap-3 rounded-lg border-2 px-4 py-3.5 text-left font-semibold transition ${way === key ? "border-pen bg-pen-soft" : "border-line hover:border-pen"}`}>
                    <Icon className={`size-5 shrink-0 ${way === key ? "text-pen" : "text-muted"}`} /> {title}
                  </button>
                ))}
              </div>
            </div>

            {way === "upload" && !got && (
              <div className="pt-4">
                <ReadQuiz key={draft.id ?? "new"} onBusy={setReading} fail={(text) => setMessage(text ? { kind: "error", text } : null)}
                  onDone={(r) => {
                    setDraft((d) => d && { ...d, title: d.title || r.title || "", questions: r.questions! });
                    setGot({ files: r.files ?? [], count: r.questions!.length, how: r.how, seconds: r.seconds, provider: r.provider });
                    setMessage(null);
                  }} />
              </div>
            )}
            {way === "upload" && got && (
              <div className="px-5 pt-4">
                <div className="flex flex-wrap items-center gap-3 rounded-lg border-2 border-tick/40 bg-tick/10 p-4" role="status">
                  <CheckCircle2 className="size-6 shrink-0 text-tick" />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      <span className="break-all">{got.files.join(", ") || "Quiz"}</span> uploaded, {got.count} question{got.count === 1 ? "" : "s"} read
                    </p>
                    <p className="text-sm text-muted">
                      {got.how === "typed" ? "The answers were taken from the PDF, no AI needed."
                        : `Read by ${providerName[got.provider ?? "ollama"]}${got.seconds ? ` in ${got.seconds} s` : ""}. Check the answers below.`}
                    </p>
                  </div>
                  <Button icon={RotateCcw} onClick={() => setGot(null)}>Upload another</Button>
                </div>
              </div>
            )}
            {(way === "type" || got) && (
              <>
                <ol className="px-5">
                  {draft.questions.map((q, i) => (
                    <QuestionRow key={i} q={q} edit={(patch) => edit(i, patch)}
                      remove={() => setDraft({ ...draft, questions: draft.questions.filter((_, k) => k !== i) })} />
                  ))}
                </ol>
                <div className="border-t border-line p-4">
                  <button type="button" onClick={() => setDraft({ ...draft, questions: [...draft.questions, blank(nextNumber())] })}
                    className="flex w-full items-center justify-center gap-2 rounded-md border-2 border-dashed border-line py-3 text-sm font-semibold text-muted hover:border-pen hover:text-pen">
                    <Plus className="size-4" /> Add question
                  </button>
                </div>
              </>
            )}

            <details className="group border-t border-line">
              <summary className="flex cursor-pointer list-none items-center gap-1 px-5 py-3 text-sm font-semibold text-blue">
                <ChevronDown className="size-4 transition-transform group-open:rotate-180" /> More options
              </summary>
              <div className="flex flex-wrap items-end gap-4 px-5 pb-5">
                <Segmented label="Students answer on" value={draft.kind} options={[["photo", "Any paper"], ["sheet", "RedPen sheet"]]}
                  onChange={(kind) => { if (!saved?.sheets) setDraft({ ...draft, kind }); }} />
                <Field label="Course" className="w-40"><input className="field" placeholder="CS-426" value={draft.course} onChange={(e) => setDraft({ ...draft, course: e.target.value })} /></Field>
                <FileButton icon={FileUp} accept=".csv,.txt" onFiles={([f]) => void importKey(f)}>Answer key (CSV)</FileButton>
                {draft.id && draft.kind === "sheet" && <FileButton icon={FileUp} accept=".pdf,image/*" onFiles={([f]) => void uploadPaper(f)}>Question paper</FileButton>}
                {draft.id && draft.kind === "sheet" && saved?.has_paper && <a className="py-2 text-sm font-semibold text-blue hover:underline" href={`/api/quizzes/${draft.id}/paper.pdf`} target="_blank" rel="noreferrer">View paper</a>}
                {draft.id && <Button variant="danger" icon={Trash2} onClick={remove} className="ml-auto">Delete quiz</Button>}
              </div>
            </details>
          </section>

          <NextStep text={way === "type" || got
            ? <><strong className="text-text">{draft.questions.length} questions, {total} marks.</strong>{unanswered ? ` Question ${unanswered.number} has no answer.` : ""}</>
            : <strong className="text-text">{reading ? "Reading the quiz..." : "Upload the quiz, or type it."}</strong>}>
            {draft.id && !changed && draft.kind === "sheet" && <a className={buttonClass()} href={`/api/quizzes/${draft.id}/template.pdf`}><Download className="size-4" /> Answer sheet</a>}
            <Button variant="primary" icon={ArrowRight} busy={busy} onClick={saveAndGo} disabled={!ready}>{changed ? "Save and continue" : "Continue"}</Button>
          </NextStep>
        </>
      )}
    </>
  );
}

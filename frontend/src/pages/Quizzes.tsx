import { ArrowRight, Camera, Download, FileStack, FileUp, Loader2, Minus, Plus, Save, ScanLine, Sparkles, Trash2, WandSparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, providerName, type AiSettings, type Kind, type Provider, type Question, type Quiz, type Strictness } from "../api";
import { useQuizzes, useShared } from "../live";
import { Badge, Button, buttonClass, Card, Empty, Field, FileButton, Loading, NextStep, Notice, PageTitle, Segmented, Stepper, useLoad } from "../ui";

interface Draft { id: number | null; title: string; course: string; kind: Kind; strictness: Strictness; questions: Question[] }
interface Reading { status: "reading" | "done" | "failed"; error?: string; title?: string; questions?: Question[] }

const blank = (number: number): Question => ({ number, qtype: "mcq", text: "", max_marks: 1, options: 4, answer_key: "A", keywords: "", tolerance: 0 });
const draftOf = (q: Quiz): Draft => ({ id: q.id, title: q.title, course: q.course, kind: q.kind, strictness: q.strictness, questions: q.questions });
const kinds: [Kind, string, string, typeof Camera][] = [
  ["photo", "Photos of their own paper", "Students answer on any paper. You take a phone photo and an AI reads it.", Camera],
  ["sheet", "RedPen answer sheet", "Students fill in a printed sheet. Marked by the C engines, without AI.", ScanLine],
];
const hints: Record<Strictness, string> = {
  strict: "Written answers must be very close to yours.",
  normal: "Partly right written answers get part marks.",
  lenient: "Gives marks more easily and allows small rounding differences.",
};

/** Upload a picture of the quiz and let the model draft the questions and answers. */
function KeyFromPhoto({ onDone, fail }: { onDone: (r: Reading) => void; fail: (text: string) => void }) {
  const ai = useLoad<AiSettings>("/ai");
  const [chosen, setChosen] = useState<Provider | null>(null);
  const [since, setSince] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const alive = useRef(true);
  const provider = chosen ?? ai.data?.provider ?? "ollama";
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - since) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [since]);

  async function read(files: File[]) {
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    setSeconds(0);
    setSince(Date.now());
    fail("");
    try {
      const { task } = await api<{ task: string }>(`/ai/read-paper?provider=${provider}`, { method: "POST", body: form });
      for (;;) {
        await new Promise((r) => setTimeout(r, 1500));
        if (!alive.current) return;
        const reading = await api<Reading>(`/ai/read-paper/${task}`);
        if (reading.status === "failed") throw new Error(reading.error);
        if (reading.status === "done") { onDone(reading); break; }
      }
    } catch (e) {
      if (alive.current) fail((e as Error).message);
    } finally {
      if (alive.current) setSince(0);
    }
  }

  return (
    <div className="m-5 mb-0 rounded-2xl border-2 border-blue/40 bg-blue-soft p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-md">
          <p className="font-display font-bold">No time to type the answers?</p>
          <p className="text-sm text-muted">Take a photo of the quiz. The AI writes the questions and its own answers below, and you correct them.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Segmented label="Read with" value={provider} options={[["ollama", providerName.ollama], ["gemini", providerName.gemini]]} onChange={setChosen} />
          {since ? (
            <span className="flex items-center gap-2 py-2 text-sm font-semibold" role="status"><Loader2 className="size-4 animate-spin" /> Reading, {seconds} s</span>
          ) : (
            <FileButton variant="primary" icon={WandSparkles} multiple accept="image/*,.pdf,.heic,.heif" onFiles={(files) => void read(files)}>Photo of the quiz</FileButton>
          )}
        </div>
      </div>
      {provider === "gemini" && <p className="mt-2 text-xs text-muted">The photo is sent to Google.</p>}
      {since > 0 && provider === "ollama" && seconds > 20 && <p className="mt-2 text-xs text-muted">A laptop without a graphics card can need a few minutes. Keep this page open.</p>}
    </div>
  );
}

function QuestionRow({ q, photo, edit, remove }: { q: Question; photo: boolean; edit: (patch: Partial<Question>) => void; remove: () => void }) {
  return (
    <li className="grid gap-x-4 border-t border-line py-5 first:border-0 sm:grid-cols-[3rem_1fr]">
      <span className="font-pen mb-2 flex size-11 items-center justify-center rounded-full border-2 border-pen text-2xl font-bold text-pen">{q.number}</span>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <Segmented label="Kind of question" value={q.qtype} options={[["mcq", "Choices"], ["numeric", "Number"], ["short", "Written"]]}
            onChange={(qtype) => edit({ qtype, answer_key: "" })} />
          <div className="flex items-end gap-2">
            <Stepper label="Marks" value={q.max_marks} min={0.5} max={100} step={0.5} onChange={(max_marks) => edit({ max_marks })} />
            <Button variant="ghost" icon={Trash2} aria-label={`Remove question ${q.number}`} title="Remove this question" onClick={remove} />
          </div>
        </div>
        <input aria-label={`Question ${q.number}`} className="field !text-base font-semibold" placeholder={photo ? "Type the question (you may leave this empty)" : "Type the question"} value={q.text} onChange={(e) => edit({ text: e.target.value })} />
        {q.qtype === "mcq" && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="label !mb-0">Tap the correct choice</span>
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
            <Field label="Correct value"><input className="field" value={q.answer_key} onChange={(e) => edit({ answer_key: e.target.value })} placeholder="0.75, 3/4 or 75%" /></Field>
            <Field label="Allowed difference (+/-)"><input className="field" type="number" min={0} step="any" value={q.tolerance} onChange={(e) => edit({ tolerance: Number(e.target.value) })} /></Field>
          </div>
        )}
        {q.qtype === "short" && (
          <>
            <Field label="Your model answer"><textarea className="field" rows={2} value={q.answer_key} onChange={(e) => edit({ answer_key: e.target.value })} /></Field>
            <Field label="Key ideas the student should mention">
              <input className="field" value={q.keywords} onChange={(e) => edit({ keywords: e.target.value })} placeholder="thread+share, process+separate, address space|memory" />
              <span className="mt-1 block text-xs text-faint">Put a comma between ideas. Use | for another wording, and + for words that must be in the same sentence part.</span>
            </Field>
          </>
        )}
      </div>
    </li>
  );
}

export default function Quizzes() {
  const { data, quiz, error, loading, reload } = useQuizzes();
  const { setQuizId, go } = useShared();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [drafted, setDrafted] = useState(false);

  useEffect(() => { if (quiz && draft?.id !== quiz.id && !(draft && draft.id === null)) setDraft(draftOf(quiz)); }, [quiz, draft]);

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

  const open = (q: Quiz) => { setQuizId(q.id); setDraft(draftOf(q)); setMessage(null); setDrafted(false); };
  const save = () => act(async () => {
    const d = { ...draft!, questions: draft!.questions.map((q) => ({ ...q, text: q.text.trim() || `Question ${q.number}` })) };
    const saved = await api<Quiz>(d.id ? `/quizzes/${d.id}` : "/quizzes", { method: d.id ? "PUT" : "POST", json: d });
    await reload();
    setQuizId(saved.id);
    setDraft(draftOf(saved));
    setDrafted(false);
    return "Quiz saved.";
  });
  const demo = () => act(async () => {
    const q = await api<Quiz>("/quizzes/demo", { method: "POST" });
    await reload();
    open(q);
    return "Sample quiz added.";
  });
  const remove = () => {
    if (!draft?.id || !confirm(`Delete "${draft.title}" with its sheets and results? This cannot be undone.`)) return;
    void act(async () => {
      await api(`/quizzes/${draft.id}`, { method: "DELETE" });
      setDraft(null);
      setQuizId(null);
      await reload();
      return "Quiz deleted.";
    });
  };
  const importKey = (file: File) => act(async () => {
    const form = new FormData();
    form.append("file", file);
    const questions = await api<Question[]>("/quizzes/parse-key", { method: "POST", body: form });
    setDraft({ ...draft!, questions });
    return `Read ${questions.length} questions from the key. Check them, then save.`;
  });
  const uploadPaper = (file: File) => act(async () => {
    const form = new FormData();
    form.append("file", file);
    await api(`/quizzes/${draft!.id}/paper`, { method: "POST", body: form });
    await reload();
    return "Question paper stored.";
  });

  const edit = (i: number, patch: Partial<Question>) =>
    setDraft({ ...draft!, questions: draft!.questions.map((q, k) => (k === i ? { ...q, ...patch } : q)) });
  const nextNumber = () => Math.max(0, ...draft!.questions.map((q) => q.number)) + 1;
  const saved = data?.find((q) => q.id === draft?.id);
  const total = draft?.questions.reduce((s, q) => s + (Number(q.max_marks) || 0), 0) ?? 0;
  const changed = !saved || JSON.stringify(draftOf(saved)) !== JSON.stringify(draft);
  const photo = draft?.kind === "photo";
  const unanswered = draft?.questions.find((q) => !q.answer_key.trim());

  if (error) return <Notice kind="error">{error}</Notice>;
  if (loading) return <Loading />;
  return (
    <>
      <PageTitle title="My Quizzes" sub="Give the questions and correct answers once. Then mark every student from them.">
        <Button icon={Sparkles} onClick={demo} busy={busy}>Add sample quiz</Button>
        <Button variant="primary" icon={Plus}
          onClick={() => { setDraft({ id: null, title: "", course: "", kind: "photo", strictness: "normal", questions: [blank(1)] }); setMessage(null); setDrafted(false); }}>
          New quiz
        </Button>
      </PageTitle>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}

      {!!data?.length && (
        <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
          {data.map((q) => (
            <button key={q.id} type="button" onClick={() => open(q)} aria-pressed={draft?.id === q.id}
              className={`panel min-w-44 px-4 py-2.5 text-left ${draft?.id === q.id ? "!border-pen ring-3 ring-pen-soft" : "hover:border-faint"}`}>
              <span className="block max-w-56 truncate text-sm font-bold">{q.title}</span>
              <span className="block text-xs text-muted">{q.questions.length} questions, {q.sheets} {q.kind === "photo" ? "photo papers" : "sheets"}</span>
            </button>
          ))}
        </div>
      )}

      {!draft ? (
        <Card><Empty icon={FileStack} title="No quiz yet">Press "New quiz", or add the sample quiz to look around first.</Empty></Card>
      ) : (
        <>
          <section className="panel">
            <div role="radiogroup" aria-label="How students answer" className="grid gap-3 px-5 pt-5 sm:grid-cols-2">
              {kinds.map(([key, title, text, Icon]) => (
                <button key={key} type="button" role="radio" aria-checked={draft.kind === key} disabled={!!saved?.sheets && saved.kind !== key}
                  onClick={() => setDraft({ ...draft, kind: key })}
                  className={`flex items-start gap-3 rounded-2xl border-2 p-3 text-left transition disabled:opacity-40 ${draft.kind === key ? "border-pen bg-pen-soft" : "border-line hover:border-pen"}`}>
                  <Icon className={`mt-0.5 size-6 shrink-0 ${draft.kind === key ? "text-pen" : "text-muted"}`} />
                  <span><span className="block font-display font-bold">{title}</span><span className="block text-xs text-muted">{text}</span></span>
                </button>
              ))}
            </div>
            <div className="grid gap-4 border-b border-line p-5 sm:grid-cols-[2fr_1fr]">
              <Field label="Quiz title"><input className="field font-display !text-xl font-bold" placeholder="For example, Operating Systems quiz 2" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
              <Field label="Course"><input className="field !py-2.5" placeholder="CS-426" value={draft.course} onChange={(e) => setDraft({ ...draft, course: e.target.value })} /></Field>
              <div className="sm:col-span-2">
                <Segmented label="How strictly to mark" value={draft.strictness} options={[["strict", "Strict"], ["normal", "Normal"], ["lenient", "Lenient"]]}
                  onChange={(strictness) => setDraft({ ...draft, strictness })} />
                <span className="ml-3 text-sm text-muted">{hints[draft.strictness]}</span>
                {saved?.finalized && <span className="ml-2"><Badge tone="green">results finalized</Badge></span>}
              </div>
            </div>

            {photo && (
              <KeyFromPhoto key={draft.id ?? "new"} fail={(text) => setMessage(text ? { kind: "error", text } : null)}
                onDone={(r) => {
                  setDraft((d) => d && { ...d, title: d.title || r.title || "", questions: r.questions! });
                  setDrafted(true);
                  setMessage({ kind: "ok", text: `The AI found ${r.questions!.length} questions. Check every answer before you save.` });
                }} />
            )}
            {drafted && <div className="mx-5 mt-4 -mb-4"><Notice kind="warn">The answers below were written by AI and some can be wrong. Read each one.</Notice></div>}
            <ol className="px-5">
              {draft.questions.map((q, i) => (
                <QuestionRow key={i} q={q} photo={photo} edit={(patch) => edit(i, patch)}
                  remove={() => setDraft({ ...draft, questions: draft.questions.filter((_, k) => k !== i) })} />
              ))}
            </ol>
            <div className="border-t border-line p-4">
              <button type="button" onClick={() => setDraft({ ...draft, questions: [...draft.questions, blank(nextNumber())] })}
                className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line py-3 text-sm font-semibold text-muted hover:border-pen hover:text-pen">
                <Plus className="size-4" /> Add a question
              </button>
            </div>
          </section>

          <section className="panel mt-4 flex flex-wrap items-center gap-2 p-4">
            <FileButton icon={FileUp} accept=".csv,.txt" onFiles={([f]) => void importKey(f)}>Import answer key (CSV)</FileButton>
            {draft.id && (
              <>
                {!photo && <FileButton icon={FileUp} accept=".pdf,image/*" onFiles={([f]) => void uploadPaper(f)}>Upload question paper</FileButton>}
                {!photo && saved?.has_paper && <a className="text-sm font-semibold text-blue hover:underline" href={`/api/quizzes/${draft.id}/paper.pdf`} target="_blank" rel="noreferrer">View paper</a>}
                <Button variant="danger" icon={Trash2} onClick={remove} className="ml-auto">Delete quiz</Button>
              </>
            )}
          </section>

          <NextStep text={<><strong className="text-text">{draft.questions.length} questions, {total} marks.</strong> {unanswered
            ? `Question ${unanswered.number} still needs a correct answer.`
            : draft.id && !changed
              ? photo ? "Now add the photos of your students' papers."
                : `Print the answer sheet for your students${saved?.pages_per_sheet ? ` (${saved.pages_per_sheet} page(s) each)` : ""}. Marking only works on this sheet.`
              : photo ? "Save the quiz, then add the photos." : "Save the quiz to get its answer sheet."}</>}>
            {draft.id && !changed && !photo && <a className={buttonClass()} href={`/api/quizzes/${draft.id}/template.pdf`}><Download className="size-4" /> Answer sheet (PDF)</a>}
            <Button variant={changed ? "primary" : "secondary"} icon={Save} busy={busy} onClick={save} disabled={!draft.title.trim() || !changed || !!unanswered || !draft.questions.length}>{changed ? "Save quiz" : "Saved"}</Button>
            {draft.id && !changed && <Button variant="primary" icon={ArrowRight} onClick={() => { setQuizId(draft.id); go("upload"); }}>{photo ? "Add photos" : "Upload answer sheets"}</Button>}
          </NextStep>
        </>
      )}
    </>
  );
}

import { ArrowRight, FileImage, Play, Sparkles, Trash2, UploadCloud, X } from "lucide-react";
import { useState } from "react";
import { api, type AiSettings, type Sheet } from "../api";
import { useLive, useQuizzes, useShared } from "../live";
import { Badge, Button, Card, Empty, Loading, NextStep, Notice, PageTitle, statusTone, useLoad } from "../ui";
import { loadDefaults } from "./Settings";

interface Outcome { added: number; skipped_duplicates: string[]; errors: string[] }

export default function Upload() {
  const { quiz, loading, reload } = useQuizzes();
  const sheets = useLoad<Sheet[]>(quiz ? `/quizzes/${quiz.id}/sheets` : null);
  const ai = useLoad<AiSettings>(quiz?.kind === "photo" ? "/ai" : null);
  const { go, setQuizId } = useShared();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Sheet | null>(null);
  const [together, setTogether] = useState(false);
  useLive((e) => e.type === "job" && void sheets.reload());

  async function act(work: () => Promise<Outcome | void>) {
    setBusy(true);
    setError("");
    setOutcome(null);
    try {
      const result = await work();
      if (result) setOutcome(result);
      await Promise.all([sheets.reload(), reload()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const send = (files: FileList | null) => {
    if (!files?.length || !quiz) return;
    const form = new FormData();
    Array.from(files).forEach((f) => form.append("files", f));
    const group = quiz.kind === "photo" && together;
    void act(() => api<Outcome>(`/quizzes/${quiz.id}/sheets?together=${group}`, { method: "POST", body: form }));
    setTogether(false);
  };
  const samples = () => act(() => api<Outcome>(`/quizzes/${quiz!.id}/sample-sheets`, { method: "POST" }));

  /** Start marking every unmarked paper with the default engine, then watch it. */
  async function markAll() {
    setBusy(true);
    setError("");
    try {
      const d = loadDefaults();
      const photo = quiz!.kind === "photo";
      const provider = ai.data?.provider ?? "ollama";
      const workers = photo ? (provider === "gemini" ? 3 : 1) : d.workers;
      await api("/jobs", { method: "POST", json: {
        quiz_id: quiz!.id, mode: d.mode, strictness: quiz!.strictness,
        workers, threads: photo ? workers : d.threads, checkpoint_every: d.checkpoint_every, ...(photo ? { provider } : {}),
      } });
      go("processing");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const noKey = ai.data?.provider === "gemini" && !ai.data.has_key;

  if (loading) return <Loading />;
  if (!quiz) return <><PageTitle title="Students' Papers" /><Card><Empty icon={FileImage} title="No quiz yet"><Button variant="primary" className="mt-2" onClick={() => { setQuizId(0); go("quizzes"); }}>New quiz</Button></Empty></Card></>;
  const list = sheets.data ?? [];
  const photo = quiz.kind === "photo";
  const waiting = list.filter((s) => s.status !== "checked").length;
  return (
    <>
      <PageTitle title="Students' Papers" sub={quiz.title} />
      {error && <Notice kind="error">{error}</Notice>}
      {sheets.error && <Notice kind="error">{sheets.error}</Notice>}
      {outcome && (
        <Notice kind={outcome.errors.length ? "warn" : "ok"}>
          Added {outcome.added}.
          {outcome.skipped_duplicates.length > 0 && ` Skipped ${outcome.skipped_duplicates.length} already added.`}
          {outcome.errors.map((e) => <div key={e}>{e}</div>)}
        </Notice>
      )}
      <label
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); send(e.dataTransfer.files); }}
        className={`panel flex cursor-pointer flex-col items-center gap-2 !border-2 !border-dashed px-4 py-10 text-center transition focus-within:!border-blue ${over ? "!border-pen bg-pen-soft" : "hover:!border-pen"}`}>
        <span className="relative mb-2 h-20 w-16" aria-hidden>
          <span className={`paper absolute inset-0 transition-transform ${over ? "-translate-x-5 -rotate-12" : "-translate-x-2 -rotate-6"}`} />
          <span className={`paper absolute inset-0 transition-transform ${over ? "translate-x-5 rotate-12" : "translate-x-2 rotate-6"}`} />
          <span className="paper absolute inset-0 flex items-center justify-center"><UploadCloud className="size-7 text-[#e5284e]" /></span>
        </span>
        <span className="font-display text-xl font-bold">{busy ? "Uploading" : "Drop all students' papers here"}</span>
        <span className="text-sm text-muted">Photos or PDF</span>
        <input type="file" multiple accept=".pdf,image/*,.heic,.heif" className="sr-only" disabled={busy} onChange={(e) => { send(e.target.files); e.target.value = ""; }} />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        {photo && (
          <label className="flex items-center gap-2 text-muted">
            <input type="checkbox" className="size-4 accent-[var(--pen)]" checked={together} onChange={(e) => setTogether(e.target.checked)} /> Next files are pages of one student
          </label>
        )}
        {!photo && <Button icon={Sparkles} busy={busy} onClick={samples}>12 sample sheets</Button>}
      </div>

      <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">{list.length ? `${list.length} papers` : "No papers yet"}</h2>
        {list.length > 0 && (
          <Button variant="danger" icon={Trash2}
            onClick={() => confirm("Delete all papers of this quiz and their results?") && void act(() => api(`/quizzes/${quiz.id}/sheets`, { method: "DELETE" }))}>
            Delete all
          </Button>
        )}
      </div>
      {sheets.loading ? <Loading /> : (
        <ul className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5">
          {list.map((s) => (
            <li key={s.id} className="group relative">
              <button type="button" onClick={() => setPreview(s)} className="paper relative block aspect-[1240/1754] w-full overflow-hidden transition group-hover:-translate-y-1 group-hover:-rotate-1" aria-label={`Open ${s.filename}`}>
                <img src={`/api/sheets/${s.id}/page/1.png?w=240`} alt="" loading="lazy" className="size-full object-cover" />
                {s.score != null && <span className="font-pen absolute top-1 right-2 -rotate-6 rounded-full border-2 border-[#e0143c] bg-white/90 px-2 text-xl font-bold text-[#e0143c]">{s.score}</span>}
              </button>
              <div className="mt-2 truncate text-sm font-semibold">{s.name || s.filename}</div>
              <div className="flex items-center justify-between gap-1">
                <Badge tone={statusTone(s.status)}>{s.status === "waiting" ? "not marked" : s.status}</Badge>
                <button type="button" className="rounded-lg p-1.5 text-faint hover:bg-pen-soft hover:text-pen" aria-label={`Delete ${s.filename}`}
                  onClick={() => confirm(`Delete ${s.filename}?`) && void act(() => api(`/sheets/${s.id}`, { method: "DELETE" }))}><Trash2 className="size-4" /></button>
              </div>
              {s.error && <div className="mt-1 text-xs text-pen-deep">{s.error}</div>}
            </li>
          ))}
        </ul>
      )}

      {list.length > 0 && (
        <NextStep text={<>
          <strong className="text-text">{waiting ? `${waiting} not marked` : "All marked"}</strong>
          {waiting > 0 && quiz.kind === "photo" && ai.data && <span className="block text-sm">{aiNote(ai.data, waiting)}</span>}
        </>}>
          {waiting
            ? <Button variant="primary" size="lg" icon={Play} busy={busy} disabled={quiz.kind === "photo" && noKey} onClick={() => void markAll()}>Mark all</Button>
            : <Button variant="primary" icon={ArrowRight} onClick={() => go("results")}>Results</Button>}
        </NextStep>
      )}

      {preview && (
        <div role="dialog" aria-label={preview.filename} className="fixed inset-0 z-30 overflow-auto bg-[#0b0e2b]/70 p-4 backdrop-blur-sm" onClick={() => setPreview(null)}>
          <div className="mx-auto max-w-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-2 text-sm font-semibold text-white">{preview.filename}
              <button type="button" className="rounded-md bg-white/15 p-2 hover:bg-white/25" aria-label="Close" onClick={() => setPreview(null)}><X className="size-4" /></button>
            </div>
            {Array.from({ length: preview.pages }, (_, i) => <img key={i} src={`/api/sheets/${preview.id}/page/${i + 1}.png`} alt={`Page ${i + 1}`} className="paper mb-3 w-full" />)}
          </div>
        </div>
      )}
    </>
  );
}

/** Which AI will read the photos, and roughly how long it takes, so a slow run is no surprise. */
function aiNote(ai: AiSettings, papers: number) {
  if (ai.provider === "gemini")
    return ai.has_key
      ? `Read by Google AI, a few seconds per paper.`
      : `Google AI has no key yet, so photos cannot be read. Add a free key in Settings (Google AI).`;
  const minutes = Math.max(1, Math.round(papers * 1.5));
  return `Read by the Laptop AI: about 1 to 3 minutes per paper, so roughly ${minutes} minutes here. Google AI (Settings) takes seconds.`;
}

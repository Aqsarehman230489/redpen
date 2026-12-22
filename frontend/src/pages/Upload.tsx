import { ArrowRight, Camera, FileImage, Sparkles, Trash2, UploadCloud, X } from "lucide-react";
import { useState } from "react";
import { api, type Sheet } from "../api";
import { useLive, useQuizzes, useShared } from "../live";
import { Badge, Button, Card, Empty, Loading, NextStep, Notice, PageTitle, Segmented, statusTone, useLoad } from "../ui";

interface Outcome { added: number; skipped_duplicates: string[]; errors: string[] }

export default function Upload() {
  const { quiz, loading, reload } = useQuizzes();
  const sheets = useLoad<Sheet[]>(quiz ? `/quizzes/${quiz.id}/sheets` : null);
  const { go } = useShared();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Sheet | null>(null);
  const [grouping, setGrouping] = useState<"each" | "together">("each");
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
    const together = quiz.kind === "photo" && grouping === "together";
    void act(() => api<Outcome>(`/quizzes/${quiz.id}/sheets?together=${together}`, { method: "POST", body: form }));
    setGrouping("each");
  };
  const samples = () => act(() => api<Outcome>(`/quizzes/${quiz!.id}/sample-sheets`, { method: "POST" }));

  if (loading) return <Loading />;
  if (!quiz) return <><PageTitle title="Upload Answer Sheets" /><Card><Empty icon={FileImage} title="No quiz yet">Make a quiz first in My Quizzes.</Empty></Card></>;
  const list = sheets.data ?? [];
  const photo = quiz.kind === "photo";
  const noun = photo ? "papers" : "sheets";
  return (
    <>
      <PageTitle title={photo ? "Add Photos" : "Upload Answer Sheets"} sub={photo ? `Phone photos of the students' papers for "${quiz.title}".` : `Sheets of "${quiz.title}". Each student has ${quiz.pages_per_sheet || "?"} page(s).`} />
      {error && <Notice kind="error">{error}</Notice>}
      {sheets.error && <Notice kind="error">{sheets.error}</Notice>}
      {outcome && (
        <Notice kind={outcome.errors.length ? "warn" : "ok"}>
          Added {outcome.added} {photo ? "paper(s)" : "sheet(s)"}.
          {outcome.skipped_duplicates.length > 0 && ` Skipped ${outcome.skipped_duplicates.length} already uploaded.`}
          {outcome.errors.map((e) => <div key={e}>{e}</div>)}
        </Notice>
      )}
      {photo && (
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <Segmented label="The files you pick next are" value={grouping} onChange={setGrouping}
            options={[["each", "One student each"], ["together", "All pages of one student"]]} />
          <p className="flex max-w-sm items-start gap-2 text-sm text-muted"><Camera className="mt-0.5 size-4 shrink-0" /> Whole page in the picture, paper flat, bright light, phone upright.</p>
        </div>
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
        <span className="font-display text-xl font-bold">{busy ? "Uploading and reading pages" : photo ? "Drop the photos here" : "Drop the scanned sheets here"}</span>
        <span className="max-w-md text-sm text-muted">{photo ? "Or click to choose. JPG, PNG, HEIC or PDF. On a phone this opens your camera or gallery." : "Or click to choose. PDF or photos, one file per student, or one class PDF with the students one after another."}</span>
        <input type="file" multiple accept=".pdf,image/*,.heic,.heif" className="sr-only" disabled={busy} onChange={(e) => { send(e.target.files); e.target.value = ""; }} />
      </label>
      {!photo && (
        <p className="mt-3 flex flex-wrap items-center gap-3 text-sm text-muted">
          Nothing to scan yet?
          <Button icon={Sparkles} busy={busy} onClick={samples}>Load 12 sample sheets</Button>
          <span className="text-xs text-faint">They fit the sample quiz only.</span>
        </p>
      )}

      <div className="mt-6 mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">{list.length ? `${list.length} ${noun}` : `No ${noun} yet`}</h2>
        {list.length > 0 && (
          <Button variant="danger" icon={Trash2}
            onClick={() => confirm(`Delete every uploaded file of this quiz and its results? This cannot be undone.`) && void act(() => api(`/quizzes/${quiz.id}/sheets`, { method: "DELETE" }))}>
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
        <NextStep text={<><strong className="text-text">{list.filter((s) => s.status !== "checked").length} {noun} waiting to be marked.</strong></>}>
          <Button variant="primary" icon={ArrowRight} onClick={() => go("processing")}>Go to marking</Button>
        </NextStep>
      )}

      {preview && (
        <div role="dialog" aria-label={preview.filename} className="fixed inset-0 z-30 overflow-auto bg-[#0b0e2b]/70 p-4 backdrop-blur-sm" onClick={() => setPreview(null)}>
          <div className="mx-auto max-w-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between gap-2 text-sm font-semibold text-white">{preview.filename}
              <button type="button" className="rounded-xl bg-white/15 p-2 hover:bg-white/25" aria-label="Close" onClick={() => setPreview(null)}><X className="size-4" /></button>
            </div>
            {Array.from({ length: preview.pages }, (_, i) => <img key={i} src={`/api/sheets/${preview.id}/page/${i + 1}.png`} alt={`Page ${i + 1}`} className="paper mb-3 w-full" />)}
          </div>
        </div>
      )}
    </>
  );
}

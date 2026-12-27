export type Strictness = "strict" | "normal" | "lenient";
export type Mode = "sequential" | "pthreads" | "openmp" | "mpi" | "hybrid" | "cuda";

export type Kind = "sheet" | "photo";
export type Provider = "ollama" | "gemini";
export interface AiSettings {
  provider: Provider; ollama_url: string; ollama_model: string; gemini_model: string; has_key: boolean;
}
export const providerName: Record<Provider, string> = { ollama: "Laptop AI", gemini: "Google AI" };
export interface Question {
  number: number; qtype: "mcq" | "numeric" | "short"; text: string; max_marks: number;
  options: number; answer_key: string; keywords: string; tolerance: number;
}
export interface Quiz {
  id: number; title: string; course: string; kind: Kind; strictness: Strictness; finalized: boolean; created_at: string;
  has_paper: boolean; sheets: number; processed: number; pages_per_sheet: number; questions: Question[];
}
export interface Sheet {
  id: number; filename: string; pages: number; status: "waiting" | "checked" | "failed";
  error: string; roll: string; name: string; score: number | null;
}
export interface SystemInfo {
  cores: number; tesseract: string; mpirun: string;
  modes: Record<Mode, { available: boolean; reason: string }>;
  gpu: { cuda: boolean; reason?: string; device?: string; memory_mb?: number; max_block?: number };
  demo?: boolean; demo_limits?: { workers: number; threads: number } | null;
}
export interface Job {
  id: number; quiz_id: number; mode: Mode; config: Record<string, any>; status: string; total: number;
  completed: number; failed: number; restarts: number; message: string; stats: Record<string, number>;
  created_at: string; finished_at: string | null;
}
export interface Task {
  sheet: number; label: string; status: "pending" | "assigned" | "completed" | "failed";
  worker: number | null; attempts: number; error: string; t_start: number | null; t_end: number | null;
  score: number | null; max: number;
}
export interface Worker {
  attempt: number; worker: number; host: string; threads: number; tasks: number; failed: number;
  busy_ms: number; idle_ms: number; status: string;
}
export interface JobDetail extends Job {
  tasks: Task[]; workers: Worker[]; checkpoints: { completed: number; total: number; at: string }[];
}
export interface Answer {
  id: number; sheet_id: number; number: number; qtype: string; question: string; model_answer: string;
  text: string; confidence: number; similarity: number; suggested_marks: number; marks: number;
  max_marks: number; adjusted: boolean; pending: boolean; explanation: string;
}
export interface StudentResult {
  sheet_id: number; roll: string; name: string; filename: string; pages: number; ok: boolean;
  error: string; total: number; pending_review: number; answers: Answer[];
}
export interface PenMark { kind: string; at: [number, number]; marks?: number; max?: number }
export interface MarkedPage { w: number; h: number; turn: number; marks: PenMark[] }
export interface Group {
  id: number; number: number; qtype: string; max_marks: number; label: string; size: number;
  incorrect: boolean;
  members: { answer_id: number; sheet_id: number; roll: string; name: string; text: string; marks: number; pending: boolean }[];
}
export interface Report {
  quiz_id: number; title: string; kind: Kind; strictness: string; finalized: boolean; max_total: number;
  questions: { number: number; qtype: string; text: string; max_marks: number }[];
  students: StudentResult[]; groups: Group[];
}
export interface BenchRow { label: string; params: Record<string, any>; metrics: Record<string, any> }
export interface Experiment { experiment: string; kind: string; created_at: string; rows: BenchRow[] }

export async function api<T>(path: string, options: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...init } = options;
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    init.headers = { "Content-Type": "application/json" };
  }
  let response: Response;
  try {
    response = await fetch(`/api${path}`, init);
  } catch {
    throw new Error("Cannot reach the RedPen server. Is it still running?");
  }
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") detail = body.detail;
      else if (Array.isArray(body.detail))
        detail = body.detail.map((d: any) => `${d.loc?.slice(1).join(" ")}: ${d.msg}`).join("; ");
    } catch { /* not json */ }
    throw new Error(detail);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export const ms = (v: number | null | undefined) =>
  v == null ? "-" : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`;
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const modeName: Record<Mode, string> = {
  sequential: "Sequential", pthreads: "Pthreads", openmp: "OpenMP", mpi: "MPI", hybrid: "Hybrid MPI + OpenMP", cuda: "CUDA GPU",
};

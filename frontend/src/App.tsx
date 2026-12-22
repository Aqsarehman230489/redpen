import { Activity, Check, Cpu, FileStack, Gauge, Home, Moon, Network, PenLine, ScanLine, Settings as Gear, Sun } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type Quiz } from "./api";
import { connectLive, SharedContext, useLive } from "./live";
import Architecture from "./pages/Architecture";
import Lab from "./pages/Lab";
import Overview from "./pages/Overview";
import Processing from "./pages/Processing";
import Quizzes from "./pages/Quizzes";
import Results from "./pages/Results";
import SettingsPage from "./pages/Settings";
import UploadPage from "./pages/Upload";
import Workers from "./pages/Workers";
import { stepsDone } from "./steps";

const pages = {
  overview: ["Overview", Home, Overview],
  quizzes: ["My Quizzes", FileStack, Quizzes],
  upload: ["Upload Papers", ScanLine, UploadPage],
  processing: ["Processing Center", Cpu, Processing],
  results: ["Results & Review", PenLine, Results],
  workers: ["Worker Monitor", Activity, Workers],
  lab: ["Performance Lab", Gauge, Lab],
  architecture: ["System Architecture", Network, Architecture],
  settings: ["Settings", Gear, SettingsPage],
} as const;
type Key = keyof typeof pages;

const flow: Key[] = ["quizzes", "upload", "processing", "results"];
const hood: Key[] = ["workers", "lab", "architecture", "settings"];

const current = (): Key => {
  const key = location.hash.replace(/^#\/?/, "") as Key;
  return key in pages ? key : "overview";
};

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function store(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* private window */ }
}

function Brand() {
  return (
    <a href="#/overview" className="block">
      <span className="font-display text-[26px] leading-none font-extrabold tracking-tight text-white">RedPen</span>
      <svg viewBox="0 0 120 12" className="mt-0.5 h-2.5 w-24" aria-hidden>
        <path d="M3 8 C 30 3, 62 3, 84 6 S 112 8, 117 3" pathLength="1" className="ink" fill="none" stroke="#ff4d6d" strokeWidth="3.5" strokeLinecap="round" />
      </svg>
    </a>
  );
}

export default function App() {
  const [page, setPage] = useState<Key>(current);
  const [quizId, setQuiz] = useState<number | null>(() => Number(stored("redpen.quiz")) || null);
  const [quizzes, setQuizzes] = useState<Quiz[] | null>(null);
  const [quizzesError, setError] = useState("");
  const [live, setLive] = useState(false);
  const [theme, setTheme] = useState(() => stored("redpen.theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    const onHash = () => { setPage(current()); scrollTo(0, 0); };
    addEventListener("hashchange", onHash);
    connectLive(setLive);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  const reloadQuizzes = useCallback(async () => {
    try { setQuizzes(await api<Quiz[]>("/quizzes")); setError(""); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void reloadQuizzes(); }, [reloadQuizzes, page]);
  useLive((e) => e.type === "job" && void reloadQuizzes());

  const setQuizId = useCallback((id: number | null) => {
    setQuiz(id);
    store("redpen.quiz", String(id ?? ""));
  }, []);
  const go = useCallback((p: string) => { location.hash = `/${p}`; }, []);
  const quiz = quizzes?.find((q) => q.id === quizId) ?? quizzes?.[0] ?? null;
  useEffect(() => { if (quiz && quiz.id !== quizId) setQuizId(quiz.id); }, [quiz, quizId, setQuizId]);
  const shared = useMemo(() => ({ quizzes, quiz, quizzesError, reloadQuizzes, setQuizId, go }),
    [quizzes, quiz, quizzesError, reloadQuizzes, setQuizId, go]);

  const [title, , Page] = pages[page];
  const done = stepsDone(quiz);
  useEffect(() => { document.title = `${title} | RedPen`; }, [title]);

  const link = (key: Key, mark?: number) => {
    const [label, Icon] = pages[key];
    const on = page === key;
    return (
      <a key={key} href={`#/${key}`} aria-current={on ? "page" : undefined}
        className={`group flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${on ? "bg-white text-[#171c4f]" : "text-rail-text hover:bg-rail-soft hover:text-white"}`}>
        {mark == null ? <Icon className={`size-[18px] ${on ? "text-[#e5284e]" : ""}`} /> : (
          <span className={`flex size-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold ${done[mark]
            ? "border-[#3fd39b] bg-[#3fd39b] text-[#08261b]" : on ? "border-[#e5284e] text-[#e5284e]" : "border-[#4a5199]"}`}>
            {done[mark] ? <Check className="size-3.5" strokeWidth={3.5} aria-label="done" /> : mark + 1}
          </span>
        )}
        {label}
      </a>
    );
  };

  return (
    <SharedContext.Provider value={shared}>
      <div className="min-h-screen lg:flex">
        <aside className="shrink-0 bg-rail lg:w-64">
          <div className="lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:overflow-y-auto">
          <div className="px-5 pt-5 pb-3"><Brand /></div>
          <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:overflow-visible">
            {link("overview")}
            <h2 className="mt-4 mb-1 hidden px-3 text-xs font-medium text-[#8088c4] lg:block">Mark a quiz</h2>
            {flow.map((key, i) => link(key, i))}
            <h2 className="mt-4 mb-1 hidden px-3 text-xs font-medium text-[#8088c4] lg:block">Under the hood</h2>
            {hood.map((key) => link(key))}
          </nav>
          <p className="mt-auto hidden px-6 py-4 text-xs leading-relaxed text-[#8088c4] lg:block">
            {["localhost", "127.0.0.1"].includes(location.hostname)
              ? "Runs on this computer. Photos leave it only if you choose Google AI."
              : "Online copy. Photos are uploaded to this server, and with Google AI they also go to Google."}
          </p>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-desk/90 px-4 py-2.5 backdrop-blur lg:px-8">
            {quizzes && quizzes.length > 0 ? (
              <label className="flex min-w-0 items-center gap-2 text-sm font-semibold text-muted">
                <span className="max-sm:sr-only">Quiz</span>
                <select className="field !w-auto max-w-[16rem] min-w-0 font-semibold" value={quiz?.id ?? ""} onChange={(e) => setQuizId(Number(e.target.value))}>
                  {quizzes.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
                </select>
              </label>
            ) : <span className="text-sm text-muted">No quiz yet</span>}
            <span className="ml-auto flex items-center gap-2 text-[13px] text-muted">
              <span className={`size-2 rounded-full ${live ? "bg-tick" : "blink bg-marker"}`} />
              <span className="max-sm:sr-only">{live ? "Live" : "Reconnecting"}</span>
            </span>
            <button type="button" className="rounded-xl border border-line bg-sheet p-2 text-muted hover:text-text"
              aria-label={theme === "dark" ? "Switch to day mode" : "Switch to night mode"}
              onClick={() => { const next = theme === "dark" ? "light" : "dark"; setTheme(next); store("redpen.theme", next); }}>
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
          </header>
          <main className="overflow-x-clip px-4 py-6 lg:px-8 lg:py-8">
            <div className="mx-auto max-w-6xl"><Page /></div>
          </main>
        </div>
      </div>
    </SharedContext.Provider>
  );
}

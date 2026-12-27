import { Activity, Check, Gauge, Home, Info, Moon, Network, Settings as Gear, Sun } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type Quiz, type SystemInfo } from "./api";
import { Effects } from "./effects";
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
  quizzes: ["Quiz & Answers", null, Quizzes],
  upload: ["Students' Papers", null, UploadPage],
  processing: ["Marking", null, Processing],
  results: ["Results", null, Results],
  workers: ["Worker Monitor", Activity, Workers],
  lab: ["Performance Lab", Gauge, Lab],
  architecture: ["System Architecture", Network, Architecture],
  settings: ["Settings", Gear, SettingsPage],
} as const;
type Key = keyof typeof pages;
type Look = "gradient" | "midnight";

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
    <a href="#/overview" className="block" aria-label="RedPen, overview">
      <span className="font-logo text-[26px] leading-none font-extrabold tracking-tight text-white">RedPen</span>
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
  const [theme, setTheme] = useState<Look>(() => (["dark", "midnight"].includes(stored("redpen.theme") ?? "") ? "midnight" : "gradient"));
  const [demo, setDemo] = useState(false);
  useEffect(() => { void api<SystemInfo>("/system").then((s) => setDemo(!!s.demo)).catch(() => undefined); }, []);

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

  /* id 0 means "a new quiz is being written": no quiz is picked, so every step starts empty */
  const setQuizId = useCallback((id: number | null) => {
    setQuiz(id);
    store("redpen.quiz", String(id || ""));
  }, []);
  const go = useCallback((p: string) => { location.hash = `/${p}`; }, []);
  const fresh = quizId === 0;
  const quiz = fresh ? null : quizzes?.find((q) => q.id === quizId) ?? quizzes?.[0] ?? null;
  useEffect(() => { if (!fresh && quiz && quiz.id !== quizId) setQuizId(quiz.id); }, [fresh, quiz, quizId, setQuizId]);
  const shared = useMemo(() => ({ quizzes, quiz, fresh, quizzesError, reloadQuizzes, setQuizId, go }),
    [quizzes, quiz, fresh, quizzesError, reloadQuizzes, setQuizId, go]);

  const [title, , Page] = pages[page];
  const done = stepsDone(quiz);
  useEffect(() => { document.title = `${title} | RedPen`; }, [title]);

  const link = (key: Key, step?: number) => {
    const [label, Icon] = pages[key];
    const on = page === key;
    return (
      <a key={key} href={`#/${key}`} aria-current={on ? "page" : undefined}
        className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold whitespace-nowrap transition-all duration-200 ${on
          ? "bg-white text-[#0a2540] shadow-[0_8px_24px_-10px_rgb(0_0_0/0.5)]" : "text-[var(--rail-text)] hover:translate-x-1 hover:bg-[var(--rail-hover)] hover:text-white"}`}>
        {step == null ? (Icon && <Icon className={`size-[18px] ${on ? "text-[var(--pen)]" : ""}`} />) : (
          <span className={`flex size-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold transition-colors ${done[step]
            ? "border-[#3fd39b] bg-[#3fd39b] text-[#08261b]" : on ? "border-[var(--pen)] text-[var(--pen)]" : "border-[var(--rail-muted)] group-hover:border-white"}`}>
            {done[step] ? <Check className="pop size-3.5" strokeWidth={3.5} aria-label="done" /> : step + 1}
          </span>
        )}
        {label}
        {on && <span className="absolute top-1/2 -left-3 h-6 w-1 -translate-y-1/2 rounded-full bg-[var(--pen)] max-lg:hidden" />}
      </a>
    );
  };

  return (
    <SharedContext.Provider value={shared}>
      <Effects />
      <div className="min-h-screen lg:flex">
        <aside className="shrink-0 lg:w-64" style={{ background: "linear-gradient(170deg, var(--rail-2) 0%, var(--rail) 45%)" }}>
          <div className="lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:overflow-y-auto">
            <div className="px-6 pt-6 pb-4"><Brand /></div>
            <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:overflow-visible lg:px-4">
              {link("overview")}
              <h2 className="mt-5 mb-1 hidden px-3 text-xs font-medium text-[var(--rail-muted)] lg:block">Mark a quiz</h2>
              {flow.map((key, i) => link(key, i))}
              <h2 className="mt-5 mb-1 hidden px-3 text-xs font-medium text-[var(--rail-muted)] lg:block">Under the hood</h2>
              {hood.map((key) => link(key))}
            </nav>
            <div className="mt-auto hidden px-6 py-5 lg:block">
              <div className="flex items-center gap-2 text-xs text-[var(--rail-muted)]">
                <span className={`size-2 rounded-full ${live ? "bg-[#3fe0a4] shadow-[0_0_10px_#3fe0a4]" : "blink bg-marker"}`} />
                {live ? "Live" : "Reconnecting"}
              </div>
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          <header className="relative z-20 flex items-center gap-3 px-4 py-3 lg:px-10">
            {quizzes && quizzes.length > 0 ? (
              <label className="flex min-w-0 items-center gap-2">
                <span className="sr-only">Quiz</span>
                <select className="panel !rounded-xl max-w-[17rem] min-w-0 px-3 py-2 text-sm font-semibold text-on outline-none"
                  value={fresh ? "new" : quiz?.id ?? ""} onChange={(e) => setQuizId(Number(e.target.value))}>
                  {fresh && <option value="new">New quiz</option>}
                  {quizzes.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
                </select>
              </label>
            ) : <span className="text-sm text-on-muted">No quiz yet</span>}
            <span className="flex-1" />
            <button type="button" className="panel !rounded-xl p-2.5 text-on"
              aria-label={theme === "midnight" ? "Switch to day mode" : "Switch to night mode"}
              onClick={() => { const next = theme === "midnight" ? "gradient" : "midnight"; setTheme(next); store("redpen.theme", next); }}>
              {theme === "midnight" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
          </header>
          {demo && (
            <div className="px-4 lg:px-10">
              <p className="panel mx-auto mb-2 flex max-w-6xl items-start gap-2 !rounded-xl px-4 py-2.5 text-sm text-on" role="note">
                <Info className="mt-0.5 size-4 shrink-0 text-blue" />
                <span><strong>Public demo.</strong> Everyone using this site can see what is uploaded, and it is all cleared when the server sleeps. Try the sample quiz, and please don't upload real student papers.</span>
              </p>
            </div>
          )}
          <main className="overflow-x-clip px-4 pt-2 pb-16 lg:px-10">
            <div key={page} className="lay mx-auto max-w-6xl"><Page /></div>
          </main>
        </div>
      </div>
    </SharedContext.Provider>
  );
}

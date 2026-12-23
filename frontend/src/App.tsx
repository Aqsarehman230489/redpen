import { Activity, Gauge, Moon, Network, Settings as Gear, Sun } from "lucide-react";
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
  overview: ["Overview", null, Overview],
  quizzes: ["Quiz & Answers", null, Quizzes],
  upload: ["Students' Papers", null, UploadPage],
  processing: ["Marking", null, Processing],
  results: ["Results", null, Results],
  workers: ["Workers", Activity, Workers],
  lab: ["Performance Lab", Gauge, Lab],
  architecture: ["Architecture", Network, Architecture],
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
    <a href="#/overview" className="block shrink-0" aria-label="RedPen, overview">
      <span className="font-logo text-[27px] leading-none font-extrabold tracking-tight text-white">RedPen</span>
      <svg viewBox="0 0 120 12" className="mt-0.5 h-2.5 w-24" aria-hidden>
        <path d="M3 8 C 30 3, 62 3, 84 6 S 112 8, 117 3" pathLength="1" className="ink" fill="none" stroke="#ff4d6d" strokeWidth="3.5" strokeLinecap="round" />
      </svg>
    </a>
  );
}

/** The four steps, joined by one red pen line that grows as the quiz moves on. */
function StepRail({ page, done }: { page: Key; done: boolean[] }) {
  const reached = done.findIndex((d) => !d);
  const progress = (reached === -1 ? 4 : reached) / 4;
  return (
    <nav aria-label="Steps" className="mx-auto max-w-6xl px-4 pt-3">
      <ol className="grid grid-cols-4 gap-1 sm:gap-3">
        {flow.map((key, i) => {
          const on = page === key;
          return (
            <li key={key} className="min-w-0">
              <a href={`#/${key}`} aria-current={on ? "page" : undefined} className="group flex items-end gap-2 rounded-md pt-1 pb-2 sm:gap-3">
                <span className="relative shrink-0 font-display text-[38px] leading-[0.8] font-black sm:text-[58px]">
                  <span className={on || done[i] ? "text-on" : "outline-num transition group-hover:[-webkit-text-stroke-color:var(--on)]"}>{i + 1}</span>
                  {on && (
                    <svg viewBox="0 0 60 60" className="absolute -top-2.5 -left-3 size-[calc(100%+1.5rem)] overflow-visible sm:-top-3 sm:-left-4" aria-hidden>
                      <path key={page} d="M38 7 C 18 2, 4 16, 6 32 C 8 50, 30 58, 46 50 C 60 42, 58 18, 44 9 C 38 5, 30 4, 26 6" pathLength="1" className="ink" fill="none" stroke="var(--pen)" strokeWidth="3" strokeLinecap="round" />
                    </svg>
                  )}
                  {done[i] && !on && (
                    <svg viewBox="0 0 30 30" className="absolute -top-2 -right-4 size-6 sm:size-8" aria-hidden>
                      <path d="M4 16 L 12 24 L 27 4" pathLength="1" className="ink" fill="none" stroke="var(--pen)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
                <span className={`min-w-0 pb-0.5 text-[11px] leading-tight font-semibold sm:text-sm ${on ? "text-on" : "text-on-muted group-hover:text-on"}`}>{pages[key][0]}</span>
              </a>
            </li>
          );
        })}
      </ol>
      <svg viewBox="0 0 1000 14" preserveAspectRatio="none" className="block h-3.5 w-full" aria-hidden>
        <path d="M3 8 C 160 2, 330 12, 500 7 S 840 3, 997 8" fill="none" stroke="rgb(255 255 255 / 0.14)" strokeWidth="3" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <path d="M3 8 C 160 2, 330 12, 500 7 S 840 3, 997 8" pathLength="1" fill="none" stroke="var(--pen)" strokeWidth="4" strokeLinecap="round" vectorEffect="non-scaling-stroke"
          style={{ strokeDasharray: "1 2", strokeDashoffset: 1 - progress, transition: "stroke-dashoffset 0.9s cubic-bezier(.6,.05,.3,1)" }} />
      </svg>
    </nav>
  );
}

export default function App() {
  const [page, setPage] = useState<Key>(current);
  const [quizId, setQuiz] = useState<number | null>(() => Number(stored("redpen.quiz")) || null);
  const [quizzes, setQuizzes] = useState<Quiz[] | null>(null);
  const [quizzesError, setError] = useState("");
  const [live, setLive] = useState(false);
  const [theme, setTheme] = useState(() => stored("redpen.theme") ?? "light");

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

  return (
    <SharedContext.Provider value={shared}>
      <div className="min-h-screen overflow-x-clip">
        <header className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-5">
          <Brand />
          {quizzes && quizzes.length > 0 && (
            <label className="flex min-w-0 items-center gap-2">
              <span className="sr-only">Quiz</span>
              <select className="max-w-[15rem] min-w-0 rounded-md border border-white/25 bg-white/10 px-2.5 py-1.5 text-sm font-semibold text-on outline-none hover:bg-white/15"
                value={fresh ? "new" : quiz?.id ?? ""} onChange={(e) => setQuizId(Number(e.target.value))}>
                {fresh && <option value="new" className="text-[#10133a]">New quiz</option>}
                {quizzes.map((q) => <option key={q.id} value={q.id} className="text-[#10133a]">{q.title}</option>)}
              </select>
            </label>
          )}
          <span className="flex-1" />
          <nav aria-label="Under the hood" className="flex flex-wrap items-center gap-1">
            {hood.map((key) => {
              const [label, Icon] = pages[key];
              return (
                <a key={key} href={`#/${key}`} aria-current={page === key ? "page" : undefined} title={label}
                  className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-semibold text-on-muted transition hover:bg-white/10 hover:text-on aria-[current=page]:bg-white aria-[current=page]:text-[#10133a]">
                  {Icon && <Icon className="size-4" />}<span className="max-lg:sr-only">{label}</span>
                </a>
              );
            })}
          </nav>
          <span className="flex items-center gap-1.5 text-[13px] text-on-muted" title={live ? "Live" : "Reconnecting"}>
            <span className={`size-2 rounded-full ${live ? "bg-[#3fe0a4] shadow-[0_0_10px_#3fe0a4]" : "blink bg-marker"}`} />
            <span className="sr-only">{live ? "Live" : "Reconnecting"}</span>
          </span>
          <button type="button" className="rounded-md border border-white/20 bg-white/10 p-2 text-on hover:bg-white/20"
            aria-label={theme === "dark" ? "Switch to day mode" : "Switch to night mode"}
            onClick={() => { const next = theme === "dark" ? "light" : "dark"; setTheme(next); store("redpen.theme", next); }}>
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </header>

        <StepRail page={page} done={done} />

        <main className="mx-auto max-w-6xl px-4 pt-6 pb-20">
          {page === "overview" ? <Page /> : (
            <div key={page} className="sheet lay">
              <span className="corner top-3 left-3" /><span className="corner top-3 right-3" />
              <span className="corner bottom-3 left-3" /><span className="corner right-3 bottom-3" />
              <Page />
            </div>
          )}
        </main>
      </div>
    </SharedContext.Provider>
  );
}

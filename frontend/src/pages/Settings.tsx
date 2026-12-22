import { PlugZap, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { api, modeName, providerName, type AiSettings, type Mode, type Provider, type SystemInfo } from "../api";
import { Badge, Button, Card, Field, Loading, Notice, PageTitle, Segmented, Stepper, useLoad } from "../ui";

export interface Defaults { mode: Mode; workers: number; threads: number; checkpoint_every: number }
const base: Defaults = { mode: "pthreads", workers: 2, threads: 2, checkpoint_every: 5 };

export function loadDefaults(): Defaults {
  try { return { ...base, ...JSON.parse(localStorage.getItem("redpen.defaults") ?? "{}") }; } catch { return base; }
}

function AiCard() {
  const saved = useLoad<AiSettings>("/ai");
  const [form, setForm] = useState<AiSettings | null>(null);
  const [key, setKey] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState("");
  useEffect(() => { if (saved.data && !form) setForm(saved.data); }, [saved.data, form]);
  if (saved.error) return <Notice kind="error">{saved.error}</Notice>;
  if (!form) return <Loading />;
  const set = (patch: Partial<AiSettings>) => setForm({ ...form, ...patch });

  async function save(test?: Provider) {
    setBusy(test ?? "save");
    setResult(null);
    try {
      const { has_key: _, ...values } = form!;
      const next = await api<AiSettings>("/ai", { method: "PUT", json: { ...values, ...(key.trim() ? { gemini_key: key.trim() } : {}) } });
      setForm(next);
      setKey("");
      setResult(test ? await api(`/ai/check?provider=${test}`, { method: "POST" }) : { ok: true, message: "Saved." });
    } catch (e) {
      setResult({ ok: false, message: (e as Error).message });
    } finally {
      setBusy("");
    }
  }

  return (
    <Card title="AI that reads photos" className="mb-4">
      <Segmented label="Use by default" value={form.provider} onChange={(provider) => set({ provider })}
        options={[["ollama", providerName.ollama], ["gemini", providerName.gemini]]} />
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="space-y-3 rounded-2xl border-2 border-line p-4">
          <p><span className="block font-display font-bold">Laptop AI (Ollama)</span><span className="block text-xs text-muted">Private and free, works without internet. Install it once with: bash scripts/setup_ai.sh</span></p>
          <Field label="Model">
            <input className="field" list="local-models" value={form.ollama_model} onChange={(e) => set({ ollama_model: e.target.value })} />
            <datalist id="local-models"><option value="qwen3.5:4b" /><option value="qwen3.5:9b" /></datalist>
            <span className="mt-1 block text-xs text-faint">qwen3.5:4b is the smaller, faster one. qwen3.5:9b should read better but is slower.</span>
          </Field>
          <Field label="Address"><input className="field" value={form.ollama_url} onChange={(e) => set({ ollama_url: e.target.value })} /></Field>
          <Button icon={PlugZap} busy={busy === "ollama"} onClick={() => save("ollama")}>Save and test</Button>
        </div>
        <div className="space-y-3 rounded-2xl border-2 border-line p-4">
          <p><span className="block font-display font-bold">Google AI (Gemini)</span><span className="block text-xs text-muted">Faster on a weak laptop. Photos are sent to Google, which may use free tier uploads to improve its products.</span></p>
          <Field label="API key">
            <input className="field" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={form.has_key ? "A key is saved. Paste a new one to change it" : "Paste your key"} />
            <span className="mt-1 block text-xs text-faint">Get a free key at <a className="font-semibold text-blue hover:underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>. It stays in RedPen's data folder.</span>
          </Field>
          <Field label="Model">
            <input className="field" list="google-models" value={form.gemini_model} onChange={(e) => set({ gemini_model: e.target.value })} />
            <datalist id="google-models"><option value="gemini-3.5-flash-lite" /><option value="gemini-3.8-flash" /></datalist>
            <span className="mt-1 block text-xs text-faint">Flash-Lite allows more papers per day. Flash should read better.</span>
          </Field>
          <Button icon={PlugZap} busy={busy === "gemini"} onClick={() => save("gemini")}>Save and test</Button>
        </div>
      </div>
      {result && <div className="mt-4 -mb-4"><Notice kind={result.ok ? "ok" : "error"}>{result.message}</Notice></div>}
      <Button variant="primary" icon={Save} className="mt-4" busy={busy === "save"} onClick={() => save()}>Save</Button>
    </Card>
  );
}

export default function Settings() {
  const system = useLoad<SystemInfo>("/system");
  const [form, setForm] = useState(loadDefaults);
  const [message, setMessage] = useState("");
  if (system.error) return <Notice kind="error">{system.error}</Notice>;
  if (!system.data) return <Loading />;
  const info = system.data;

  const save = () => {
    try { localStorage.setItem("redpen.defaults", JSON.stringify(form)); setMessage("Saved in this browser."); }
    catch { setMessage("This browser does not allow saving."); }
  };

  return (
    <>
      <PageTitle title="Settings" sub="The AI for photos, what a new marking job starts with, and what this computer can run." />
      {message && <Notice kind="ok">{message}</Notice>}
      <AiCard />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Defaults for new jobs">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Engine">
              <select className="field" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as Mode })}>
                {(Object.keys(info.modes) as Mode[]).filter((m) => info.modes[m].available).map((m) => <option key={m} value={m}>{modeName[m]}</option>)}
              </select>
            </Field>
            <span />
            <Stepper label="Workers" value={form.workers} min={1} max={16} onChange={(workers) => setForm({ ...form, workers })} />
            <Stepper label="Threads" value={form.threads} min={1} max={16} onChange={(threads) => setForm({ ...form, threads })} />
            <Stepper label="Checkpoint every" value={form.checkpoint_every} min={1} max={100} onChange={(checkpoint_every) => setForm({ ...form, checkpoint_every })} />
          </div>
          <Button variant="primary" icon={Save} className="mt-3" onClick={save}>Save</Button>
        </Card>
        <Card title="Engines on this machine">
          <table className="w-full">
            <tbody>
              {(Object.keys(info.modes) as Mode[]).map((m) => (
                <tr key={m}><td className="td">{modeName[m]}</td><td className="td"><Badge tone={info.modes[m].available ? "green" : "amber"}>{info.modes[m].available ? "available" : "unavailable"}</Badge></td><td className="td text-xs text-muted">{info.modes[m].reason}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted">{info.cores} CPU cores. {info.tesseract}. Marking runs on this computer.</p>
        </Card>
      </div>
    </>
  );
}

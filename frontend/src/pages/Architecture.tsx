import { ArrowDown, ArrowRight } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { modeName, type Mode, type SystemInfo } from "../api";
import { Badge, Card, Loading, Notice, PageTitle, Segmented, useLoad } from "../ui";

function Box({ title, sub, on = true, tone = "slate" }: { title: string; sub: ReactNode; on?: boolean; tone?: "slate" | "indigo" | "violet" }) {
  const t = { slate: "border-line bg-sheet", indigo: "border-blue bg-blue-soft", violet: "border-pen bg-pen-soft" }[tone];
  return (
    <div className={`min-w-0 flex-1 rounded-xl border-2 px-3 py-2 text-center ${t} ${on ? "" : "border-dashed opacity-50"}`}>
      <div className="font-display text-sm font-bold">{title}</div>
      <div className="text-xs text-muted">{sub}</div>
    </div>
  );
}
const Row = ({ children }: { children: ReactNode[] }) => (
  <div className="flex flex-col items-stretch gap-1 md:flex-row md:items-center">
    {children.map((c, i) => <Fragment key={i}>{i > 0 && <ArrowRight className="size-4 shrink-0 self-center text-faint max-md:rotate-90" />}{c}</Fragment>)}
  </div>
);
const Down = ({ label }: { label: string }) => <div className="flex items-center justify-center gap-1 py-1 text-xs text-faint"><ArrowDown className="size-4" />{label}</div>;

export default function Architecture() {
  const system = useLoad<SystemInfo>("/system");
  const [mode, setMode] = useState<Mode>("mpi");
  if (system.error) return <Notice kind="error">{system.error}</Notice>;
  if (!system.data) return <Loading />;
  const info = system.data;
  const mpi = mode === "mpi" || mode === "hybrid";
  const available = info.modes[mode].available;

  const workerText: Record<Mode, [string, string]> = {
    sequential: ["One thread", "sheets one after another"],
    pthreads: ["Worker thread", "takes tasks from a bounded queue"],
    openmp: ["OpenMP thread", "loop iterations are sheets"],
    mpi: ["Worker rank", "separate process, own memory"],
    hybrid: ["Worker rank + threads", "OpenMP team inside each rank"],
    cuda: ["One CPU thread", "sends image work to the GPU"],
  };
  const master: Record<Mode, [string, string]> = {
    sequential: ["Main loop", "no scheduling"],
    pthreads: ["Producer thread", "mutex + condition variables"],
    openmp: ["OpenMP runtime", "static, dynamic or guided"],
    mpi: ["Master, rank 0", "Bcast, Scatterv, Send, Recv, Gather"],
    hybrid: ["Master, rank 0", "sends batches to ranks"],
    cuda: ["Main loop", "cudaMemcpy to and from the GPU"],
  };
  const workers = mode === "sequential" || mode === "cuda" ? 1 : 3;

  return (
    <>
      <PageTitle title="System Architecture" sub="The real pipeline. Pick an engine to see how the work is split.">
        <Segmented label="Engine" value={mode} onChange={setMode} options={(Object.keys(info.modes) as Mode[]).map((m) => [m, modeName[m]] as [Mode, string])} />
      </PageTitle>
      {!available && <Notice kind="warn">{modeName[mode]} is implemented but cannot run on this machine: {info.modes[mode].reason}.</Notice>}
      <Card>
        <Row>
          {[<Box key="a" title="Teacher dashboard" sub="React, WebSocket" />, <Box key="b" title="FastAPI server" sub="Python: web requests, database" />,
            <Box key="c" title="Document pipeline" sub="PDF or image to PPM pages" />, <Box key="d" title="Job manifest" sub="key, layout, sheet list" />]}
        </Row>
        <Down label="starts one C program and reads one JSON line per event" />
        <div className="mx-auto flex max-w-sm"><Box title="Supervisor (C)" sub="checkpoints, restarts after a crash or silence, pause" tone="violet" /></div>
        <Down label="runs the engine as a child process" />
        <div className={`rounded-2xl border-2 border-blue/40 p-3 ${available ? "" : "border-dashed opacity-60"}`}>
          <div className="mb-2 flex items-center justify-between text-sm font-bold text-blue">{modeName[mode]} engine <Badge tone={available ? "green" : "amber"}>{available ? "available here" : "unavailable here"}</Badge></div>
          <div className="flex justify-center"><div className="w-full max-w-sm"><Box title={master[mode][0]} sub={master[mode][1]} tone="violet" /></div></div>
          <Down label={mpi ? "MPI messages: tasks down, results up" : mode === "cuda" ? "function calls" : "shared memory"} />
          <div className="flex flex-col gap-2 md:flex-row">
            {Array.from({ length: workers }, (_, i) => <Box key={i} tone="indigo" title={`${workerText[mode][0]}${workers > 1 ? (i === 2 ? " N" : ` ${mpi ? i + 1 : i}`) : ""}`} sub={workerText[mode][1]} />)}
          </div>
          <Down label="each sheet goes through the same C code" />
          <Row>
            {[<Box key="1" title="Preprocess" sub={mode === "cuda" ? "GPU: grey, blur, contrast, threshold" : mode === "openmp" ? "CPU, rows can be shared by threads" : "CPU: grey, blur, contrast, threshold"} on={available} />,
              <Box key="2" title="Align page" sub="corner squares, homography" />, <Box key="3" title="Read answers" sub="bubbles + Tesseract OCR" />, <Box key="4" title="Mark" sub="MCQ, number, text similarity" />]}
          </Row>
        </div>
        <Down label="results collected by the server" />
        <Row>
          {[<Box key="a" title="SQLite database" sub="tasks, results, checkpoints" />, <Box key="b" title="Similarity groups" sub="TF-IDF clustering (Python)" />,
            <Box key="c" title="Teacher review" sub="change any mark" />, <Box key="d" title="Export" sub="Excel and CSV" />]}
        </Row>
      </Card>
      <Card className="mt-4" title="Photo quizzes use the same engines">
        <p className="mb-3 text-sm text-muted">The unit of work is still one student, shared out the same way. Only the steps inside it change.</p>
        <Row>
          {[<Box key="1" title="Prepare photos" sub="C: shrink, JPEG" />, <Box key="2" title="Read the writing" sub="vision model: Ollama here, or Gemini" tone="violet" />,
            <Box key="3" title="Mark choices and numbers" sub="our own C rules" />, <Box key="4" title="Judge written answers" sub="the same model, text only" tone="violet" />]}
        </Row>
      </Card>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card title="This machine">
          <ul className="space-y-1 text-sm">
            <li>{info.cores} CPU cores</li><li>OCR: {info.tesseract}</li><li>MPI launcher: {info.mpirun || "not found"}</li>
            <li>GPU: {info.gpu.cuda ? info.gpu.device : `unavailable (${info.gpu.reason})`}</li>
          </ul>
        </Card>
        <Card title="Not implemented">
          <ul className="list-disc space-y-1 pl-4 text-sm text-muted">
            <li>Meaning based marking on answer sheet quizzes. Their matching is lexical.</li><li>Guaranteed handwriting reading. A model can misread, so the teacher checks.</li><li>Our own trained model. Photo quizzes use a pre trained one.</li>
            <li>Tested run on several physical computers.</li><li>Recovery of a crashed MPI rank inside the same MPI job.</li><li>Teacher login and user accounts.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}

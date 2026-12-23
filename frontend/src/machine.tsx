import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const font = (size: number, weight = 600) => `${weight} ${size}px "Instrument Sans Variable", system-ui, sans-serif`;
const PEN = "#ff3b55";

/** Fit a canvas to its box, sharp on high resolution screens. */
function fit(canvas: HTMLCanvasElement, box: HTMLElement) {
  const r = box.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  canvas.getContext("2d")!.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w: r.width, h: r.height };
}

/**
 * The task farm, drawn. A pile of papers, a few workers, and each worker takes
 * the next paper as soon as it is free (dynamic scheduling, like our engines).
 * It is a simulation with made up work times, and it says so on screen.
 */
export function MarkingMachine() {
  const [workers, setWorkers] = useState(4);
  const [run, setRun] = useState(0);
  const [read, setRead] = useState({ done: 0, total: 24, time: 0, speedup: 0, finished: false });
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current!, ctx = el.getContext("2d")!;
    const N = 24;
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const work = Array.from({ length: N }, () => 0.5 + rnd() * 1.4);        /* seconds a paper needs */
    const score = Array.from({ length: N }, () => 4 + Math.floor(rnd() * 7));
    const serial = work.reduce((a, b) => a + b, 0);
    const lanes: ({ paper: number; start: number } | null)[] = Array(workers).fill(null);
    const done: { paper: number; at: number; lane: number }[] = [];
    let next = 0, t = 0, finished = 0, last = performance.now(), raf = 0, shown = 0;
    let size = fit(el, box.current!);
    const ro = new ResizeObserver(() => { size = fit(el, box.current!); draw(); });
    ro.observe(box.current!);

    function step(dt: number) {
      t += dt;
      for (let w = 0; w < workers; w++) {
        const l = lanes[w];
        if (l && t - l.start >= work[l.paper]) { done.push({ paper: l.paper, at: t, lane: w }); lanes[w] = null; }
        if (!lanes[w] && next < N) lanes[w] = { paper: next++, start: t };
      }
      if (done.length === N && !finished) finished = t;
    }

    function sheet(x: number, y: number, w: number, h: number, tilt = 0) {
      ctx.save();
      ctx.translate(x + w / 2, y + h / 2);
      ctx.rotate(tilt);
      ctx.shadowColor = "rgba(2,4,30,.45)"; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
      ctx.fillStyle = "#fff";
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = "#cfd5f3"; ctx.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        const ly = -h / 2 + 7 + i * (h - 12) / 4;
        ctx.beginPath(); ctx.moveTo(-w / 2 + 4, ly); ctx.lineTo(w / 2 - 4 - (i % 2) * 5, ly); ctx.stroke();
      }
      ctx.restore();
    }

    function tick(x: number, y: number, s: number, p: number) {
      const pts: [number, number][] = [[x, y + s * 0.55], [x + s * 0.35, y + s * 0.9], [x + s, y]];
      const segs = [Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]), Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1])];
      let left = (segs[0] + segs[1]) * Math.min(1, p);
      ctx.strokeStyle = PEN; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.beginPath(); ctx.moveTo(...pts[0]);
      for (let i = 0; i < 2 && left > 0; i++) {
        const f = Math.min(1, left / segs[i]);
        ctx.lineTo(pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f);
        left -= segs[i];
      }
      ctx.stroke();
    }

    function draw() {
      const { w: W, h: H } = size;
      ctx.clearRect(0, 0, W, H);
      const pw = 26, ph = 34;
      const pileX = 16, laneX0 = 92, laneX1 = W - 104, doneX = W - 70, top = 34;
      const room = H - top - 10;
      const laneH = Math.min(70, room / workers);
      const laneTop = top + (room - laneH * workers) / 2;
      const stackTop = top + room / 2 - 70;
      ctx.font = font(11); ctx.fillStyle = "rgba(196,202,255,.85)";
      ctx.fillText("Pile", pileX, 18); ctx.fillText("Workers take the next paper", laneX0, 18); ctx.fillText("Marked", doneX - 6, 18);

      /* the pile on the left */
      const left = N - next;
      for (let i = 0; i < Math.min(left, 10); i++) sheet(pileX + (i % 3) - 1, stackTop + 6 + (10 - i) * 3, pw + 8, ph + 10, ((i * 37) % 7 - 3) * 0.012);
      ctx.font = font(30, 800); ctx.fillStyle = "#fff"; ctx.textAlign = "center";
      ctx.fillText(String(left), pileX + (pw + 8) / 2, stackTop + ph + 84);
      ctx.textAlign = "left";

      /* one lane per worker */
      const colors = ["#7c8cff", "#ffb04a", "#36d1b8", "#ff7a93", "#b49bff", "#8fe36b", "#5cc8ff", "#ffd84a"];
      for (let w = 0; w < workers; w++) {
        const y = laneTop + w * laneH + laneH / 2;
        ctx.strokeStyle = "rgba(255,255,255,.13)"; ctx.setLineDash([4, 6]); ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(laneX0 + 24, y); ctx.lineTo(laneX1, y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = colors[w % colors.length];
        ctx.beginPath(); ctx.arc(laneX0 + 8, y, 6, 0, Math.PI * 2); ctx.fill();
        const l = lanes[w];
        if (l) {
          const p = Math.min(1, (t - l.start) / work[l.paper]);
          const s = Math.min(1.35, laneH / 46);
          const x = laneX0 + 30 + p * (laneX1 - laneX0 - 30 - pw * s);
          sheet(x, y - (ph * s) / 2, pw * s, ph * s, Math.sin((t + w) * 6) * 0.03);
          ctx.strokeStyle = colors[w % colors.length]; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(x - 2, y - (ph * s) / 2 + p * ph * s); ctx.lineTo(x + pw * s + 2, y - (ph * s) / 2 + p * ph * s); ctx.stroke();
          if (p > 0.7) tick(x + 5 * s, y - 7 * s, 15 * s, (p - 0.7) / 0.3);
        }
      }

      /* the marked stack on the right, newest on top with its score */
      for (let i = 0; i < Math.min(done.length, 10); i++) sheet(doneX + (i % 3) - 1, stackTop + 6 + (10 - i) * 3, pw + 8, ph + 10, ((i * 53) % 7 - 3) * 0.012);
      const fresh = done[done.length - 1];
      if (fresh) {
        const age = t - fresh.at;
        const k = Math.min(1, age / 0.25);
        const cx = doneX + (pw + 8) / 2, cy = stackTop + 6 + (10 - Math.min(done.length - 1, 9)) * 3 + (ph + 10) / 2;
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(-0.12); ctx.scale(1.5 - 0.5 * k, 1.5 - 0.5 * k); ctx.globalAlpha = k;
        ctx.strokeStyle = PEN; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(0, 0, 15, 10, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = PEN; ctx.font = font(13, 700); ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(`${score[fresh.paper]}/10`, 0, 1);
        ctx.restore();
        ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
      }
      ctx.font = font(30, 800); ctx.fillStyle = "#fff"; ctx.textAlign = "center";
      ctx.fillText(String(done.length), doneX + (pw + 8) / 2, stackTop + ph + 84);
      ctx.textAlign = "left";
    }

    const report = () => setRead({ done: done.length, total: N, time: finished || t, speedup: finished ? serial / finished : 0, finished: !!finished });
    function frame(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      step(dt);
      draw();
      if (now - shown > 120) { shown = now; report(); }
      if (finished && t > finished + 0.5) { report(); return; }
      raf = requestAnimationFrame(frame);
    }
    if (reduced()) { while (!finished) step(0.05); t = finished + 1; draw(); report(); }
    else raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [workers, run]);

  return (
    <div className="field-panel rise relative overflow-hidden border border-white/15 p-4 sm:p-5" style={{ animationDelay: "120ms" }}>
      <div ref={box} className="relative h-[300px] w-full sm:h-[330px]">
        <canvas ref={canvas} className="absolute inset-0 size-full" aria-label={`Simulation: ${read.done} of ${read.total} papers marked by ${workers} workers`} role="img" />
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-3 border-t border-white/15 pt-4">
        <label className="min-w-40 flex-1">
          <span className="mb-1 flex items-baseline justify-between text-[13px] font-semibold text-on-muted">Workers <span className="font-display text-2xl font-extrabold text-on">{workers}</span></span>
          <input type="range" min={1} max={8} value={workers} onChange={(e) => setWorkers(Number(e.target.value))} className="w-full accent-[#ff3b55]" aria-label="Workers" />
        </label>
        <div>
          <div className="text-[13px] font-semibold text-on-muted">Time</div>
          <div className="tnum font-display text-3xl leading-none font-extrabold text-on">{read.time.toFixed(1)} s</div>
        </div>
        <div>
          <div className="text-[13px] font-semibold text-on-muted">Speedup</div>
          <div className="tnum font-display text-3xl leading-none font-extrabold text-[#ff8597]">{read.finished ? `${read.speedup.toFixed(1)}x` : "..."}</div>
        </div>
        <button type="button" onClick={() => setRun((r) => r + 1)} className="inline-flex items-center gap-1.5 rounded-md border-2 border-white/60 px-3 py-1.5 text-sm font-semibold text-on hover:bg-white/10">
          <RotateCcw className="size-4" /> Run again
        </button>
      </div>
      <p className="mt-2 text-xs text-on-faint">A simulation with made up work times. Real timings are in the Performance Lab.</p>
    </div>
  );
}

/** Lets the visitor write on the desk with the red pen. The ink dries and fades. */
export function InkTrail({ area }: { area: RefObject<HTMLElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const zone = area.current, el = canvas.current;
    if (!zone || !el || reduced() || matchMedia("(pointer: coarse)").matches) return;
    const ctx = el.getContext("2d")!;
    let size = fit(el, zone), raf = 0;
    const points: { x: number; y: number; at: number; gap: boolean }[] = [];
    const life = 1400;
    const ro = new ResizeObserver(() => { size = fit(el, zone); });
    ro.observe(zone);
    function frame() {
      const now = performance.now();
      while (points.length && now - points[0].at > life) points.shift();
      ctx.clearRect(0, 0, size.w, size.h);
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        if (b.gap) continue;
        const k = 1 - (now - b.at) / life;
        ctx.strokeStyle = `rgba(255, 59, 85, ${0.85 * k})`;
        ctx.lineWidth = 1.5 + 3 * k;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      raf = points.length ? requestAnimationFrame(frame) : 0;
    }
    let lastAt = 0;
    const move = (e: PointerEvent) => {
      const r = zone.getBoundingClientRect();
      const now = performance.now();
      points.push({ x: e.clientX - r.left, y: e.clientY - r.top, at: now, gap: now - lastAt > 90 });
      lastAt = now;
      if (!raf) raf = requestAnimationFrame(frame);
    };
    zone.addEventListener("pointermove", move);
    return () => { zone.removeEventListener("pointermove", move); cancelAnimationFrame(raf); ro.disconnect(); };
  }, [area]);
  return <canvas ref={canvas} className="pointer-events-none absolute inset-0 size-full" aria-hidden />;
}

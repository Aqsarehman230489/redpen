import { useEffect, useRef, useState } from "react";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The small things that make the app feel alive:
 * a soft glow that follows the mouse, cards that light up and tilt under it,
 * main buttons that lean towards it, and a red pen tick wherever you click.
 * All of it is switched off for people who ask their system for less motion.
 */
export function Effects() {
  const aura = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (calm()) return;
    const fine = matchMedia("(pointer: fine)").matches;
    let x = innerWidth / 2, y = innerHeight / 3, tx = x, ty = y, raf = 0;
    let tilted: HTMLElement | null = null, pulled: HTMLElement | null = null;

    const glide = () => {
      x += (tx - x) * 0.14;
      y += (ty - y) * 0.14;
      if (aura.current) aura.current.style.transform = `translate3d(${x - 260}px, ${y - 260}px, 0)`;
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.5 ? requestAnimationFrame(glide) : 0;
    };
    const reset = (el: HTMLElement | null, ...props: string[]) => el && props.forEach((p) => el.style.removeProperty(p));

    const move = (e: PointerEvent) => {
      tx = e.clientX; ty = e.clientY;
      if (!raf) raf = requestAnimationFrame(glide);
      const target = e.target as Element | null;
      if (!target?.closest) return;

      const card = target.closest<HTMLElement>(".panel, .glow");
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - r.left}px`);
        card.style.setProperty("--my", `${e.clientY - r.top}px`);
      }

      const tilt = fine ? target.closest<HTMLElement>(".tilt") : null;
      if (tilted && tilted !== tilt) reset(tilted, "--rx", "--ry");
      tilted = tilt;
      if (tilt) {
        const r = tilt.getBoundingClientRect();
        tilt.style.setProperty("--rx", `${((e.clientY - r.top) / r.height - 0.5) * -9}deg`);
        tilt.style.setProperty("--ry", `${((e.clientX - r.left) / r.width - 0.5) * 9}deg`);
      }

      const magnet = fine ? target.closest<HTMLElement>(".magnet") : null;
      if (pulled && pulled !== magnet) reset(pulled, "--tx", "--ty");
      pulled = magnet;
      if (magnet) {
        const r = magnet.getBoundingClientRect();
        magnet.style.setProperty("--tx", `${(e.clientX - r.left - r.width / 2) * 0.18}px`);
        magnet.style.setProperty("--ty", `${(e.clientY - r.top - r.height / 2) * 0.28}px`);
      }
    };

    const leave = () => { reset(tilted, "--rx", "--ry"); reset(pulled, "--tx", "--ty"); tilted = pulled = null; };

    /* the red pen ticks wherever you click (but not while you type) */
    const click = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!layer.current || e.button !== 0 || target?.closest?.("input, textarea, select, [contenteditable]")) return;
      const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      mark.setAttribute("viewBox", "0 0 40 34");
      mark.setAttribute("class", "click-tick");
      mark.style.left = `${e.clientX}px`;
      mark.style.top = `${e.clientY}px`;
      mark.style.rotate = `${Math.random() * 16 - 8}deg`;
      mark.innerHTML = '<path d="M4 19 L 14 29 L 37 4" pathLength="1" fill="none" stroke="var(--pen)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>';
      layer.current.appendChild(mark);
      setTimeout(() => mark.remove(), 900);
    };

    addEventListener("pointermove", move, { passive: true });
    addEventListener("pointerdown", click, { passive: true });
    document.addEventListener("pointerleave", leave);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerdown", click);
      document.removeEventListener("pointerleave", leave);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <>
      <div className="aurora" aria-hidden><span /><span /><span /><span /></div>
      <div ref={aura} className="aura" aria-hidden />
      <div ref={layer} className="pointer-events-none fixed inset-0 z-[60]" aria-hidden />
    </>
  );
}

/** A number that counts up when it first appears. */
export function CountUp({ value, className = "" }: { value: number | string; className?: string }) {
  const target = typeof value === "number" ? value : Number.NaN;
  const [shown, setShown] = useState(Number.isFinite(target) && !calm() ? 0 : target);
  useEffect(() => {
    if (!Number.isFinite(target) || calm()) { setShown(target); return; }
    const start = performance.now(), from = 0, length = 900;
    let raf = requestAnimationFrame(function step(now) {
      const k = Math.min(1, (now - start) / length);
      setShown(Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return <span className={className}>{Number.isFinite(target) ? shown : value}</span>;
}

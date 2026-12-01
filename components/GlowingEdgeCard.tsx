"use client";

import { useEffect, useRef, type HTMLAttributes, type PointerEvent, type ReactNode } from "react";
import "./GlowingEdgeCard.css";

export interface GlowingEdgeCardProps extends HTMLAttributes<HTMLDivElement> {
  /** "auto" follows the visitor's light/dark setting. */
  mode?: "auto" | "dark" | "light";
  /** Paint the card with the host app's `--surface` / `--line` CSS variables instead of the built-in gradient. */
  surface?: boolean;
  /** Play the one-off glow sweep shortly after mount. Skipped for visitors who prefer reduced motion. */
  intro?: boolean;
  children?: ReactNode;
}

const round = (value: number, precision = 3) => parseFloat(value.toFixed(precision));
const clamp = (value: number, min = 0, max = 100) => Math.min(Math.max(value, min), max);

/** Angle (deg, 0 = straight up, clockwise) from the card centre towards the pointer. */
function angleFromPointer(dx: number, dy: number): number {
  if (dx === 0 && dy === 0) return 0;
  const deg = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
  return deg < 0 ? deg + 360 : deg;
}

/** 0 at the centre -> 1 at the card's edge, along the line through the pointer. */
function closenessToEdge(width: number, height: number, x: number, y: number): number {
  const cx = width / 2;
  const cy = height / 2;
  const dx = x - cx;
  const dy = y - cy;
  const kx = dx !== 0 ? cx / Math.abs(dx) : Infinity;
  const ky = dy !== 0 ? cy / Math.abs(dy) : Infinity;
  return clamp(1 / Math.min(kx, ky), 0, 1);
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInCubic = (t: number) => t * t * t;

const ANGLE_START = 110;
const ANGLE_END = 465;

/**
 * Card with a colored mesh-gradient border and glowing edges that follow the pointer.
 * Wrap anything in it; style the card itself (width, height, padding) with `className` / `style`.
 */
export function GlowingEdgeCard({ mode = "auto", surface = false, intro = true, className, children, onPointerMove, ...rest }: GlowingEdgeCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const playing = useRef(false);

  const stopIntro = () => {
    playing.current = false;
    cancelAnimationFrame(frame.current);
    ref.current?.classList.remove("gec--animating");
  };

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    onPointerMove?.(e);
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (playing.current) stopIntro(); // the visitor took over
    el.style.setProperty("--pointer-x", `${round(clamp((100 / rect.width) * x))}%`);
    el.style.setProperty("--pointer-y", `${round(clamp((100 / rect.height) * y))}%`);
    el.style.setProperty("--pointer-deg", `${round(angleFromPointer(x - rect.width / 2, y - rect.height / 2))}deg`);
    el.style.setProperty("--pointer-d", `${round(closenessToEdge(rect.width, rect.height, x, y) * 100)}`);
  }

  useEffect(() => {
    const el = ref.current;
    if (!el || !intro) return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let start = 0;
    const tick = (now: number) => {
      if (!playing.current || !el) return;
      const elapsed = now - start;
      // glow fades in
      if (elapsed > 500 && elapsed < 1000) el.style.setProperty("--pointer-d", `${easeOutCubic((elapsed - 500) / 500) * 100}`);
      // sweep around the border in two eased halves
      if (elapsed > 500 && elapsed < 2000) {
        const t = easeInCubic((elapsed - 500) / 1500);
        el.style.setProperty("--pointer-deg", `${(ANGLE_END - ANGLE_START) * (t * 0.5) + ANGLE_START}deg`);
      }
      if (elapsed >= 2000 && elapsed < 4250) {
        const t = easeOutCubic((elapsed - 2000) / 2250);
        el.style.setProperty("--pointer-deg", `${(ANGLE_END - ANGLE_START) * (0.5 + t * 0.5) + ANGLE_START}deg`);
      }
      // glow fades out
      if (elapsed > 3000 && elapsed < 4500) el.style.setProperty("--pointer-d", `${(1 - easeInCubic((elapsed - 3000) / 1500)) * 100}`);
      if (elapsed < 4500) {
        frame.current = requestAnimationFrame(tick);
      } else {
        stopIntro();
      }
    };

    const timer = window.setTimeout(() => {
      // Set the class directly (not via React state) so the loop's first frame already sees it.
      playing.current = true;
      el.classList.add("gec--animating");
      el.style.setProperty("--pointer-deg", `${ANGLE_START}deg`);
      start = performance.now();
      frame.current = requestAnimationFrame(tick);
    }, 500);

    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame.current);
      playing.current = false;
    };
  }, [intro]);

  return (
    <div ref={ref} className={["gec", `gec--${mode}`, surface && "gec--surface", className].filter(Boolean).join(" ")} onPointerMove={handlePointerMove} {...rest}>
      <div className="gec__edge" aria-hidden="true" />
      <div className="gec__tint" aria-hidden="true" />
      <div className="gec__glow" aria-hidden="true" />
      <div className="gec__content">{children}</div>
    </div>
  );
}

export default GlowingEdgeCard;

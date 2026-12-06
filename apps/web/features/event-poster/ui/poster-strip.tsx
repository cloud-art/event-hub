"use client";

import { useEffect, useRef, type ReactNode } from "react";

export function PosterStrip({ slides, label }: { slides: ReactNode[]; label: string }) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = strip.current;
    if (!el || slides.length < 2) return;
    const items = Array.from(el.children) as HTMLElement[];
    const center = (i: number) => items[i].offsetLeft - (el.clientWidth - items[i].offsetWidth) / 2;
    const nearest = () =>
      items.reduce(
        (best, _, i) =>
          Math.abs(center(i) - el.scrollLeft) < Math.abs(center(best) - el.scrollLeft) ? i : best,
        1,
      );
    const snap = () => {
      const i = nearest();
      if (i === 0 || i === items.length - 1)
        el.scrollTo({ left: center(i ? 1 : slides.length), behavior: "instant" });
    };
    const reset = () => el.scrollTo({ left: center(1), behavior: "instant" });
    reset();
    const observer = new ResizeObserver(reset);
    observer.observe(el);
    let start: { x: number; left: number } | null = null;
    let dragged = false;
    const down = (e: PointerEvent) => {
      dragged = false;
      if (e.pointerType === "mouse" && !e.button) start = { x: e.clientX, left: el.scrollLeft };
    };
    const move = (e: PointerEvent) => {
      if (!start || !e.buttons || (Math.abs(e.clientX - start.x) < 6 && !dragged)) return;
      dragged = true;
      el.setPointerCapture(e.pointerId);
      el.style.scrollSnapType = "none";
      el.scrollLeft = start.left + start.x - e.clientX;
    };
    const up = () => {
      start = null;
      if (dragged) {
        const i = nearest();
        el.style.scrollSnapType = "";
        el.scrollTo({ left: center(i), behavior: "instant" });
        snap();
      }
    };
    const click = (e: MouseEvent) => {
      if (dragged && e.detail) e.preventDefault();
      dragged = false;
    };
    const preventDrag = (e: DragEvent) => e.preventDefault();
    const interval = window.setInterval(() => {
      if (
        !document.hidden &&
        !start &&
        !el.matches(":hover,:focus-within") &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches
      )
        el.scrollTo({
          left: center(Math.min(nearest() + 1, items.length - 1)),
          behavior: "smooth",
        });
    }, 6500);
    el.addEventListener("scrollend", snap);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    el.addEventListener("click", click, true);
    el.addEventListener("dragstart", preventDrag);
    return () => {
      observer.disconnect();
      clearInterval(interval);
      el.removeEventListener("scrollend", snap);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      el.removeEventListener("click", click, true);
      el.removeEventListener("dragstart", preventDrag);
    };
  }, [slides]);
  return (
    <section
      aria-label={label}
      ref={strip}
      className="poster-strip relative flex snap-x snap-mandatory gap-1.5 overflow-x-auto select-none min-[681px]:gap-3 [&>div]:flex [&>div]:min-w-0 [&>div]:basis-full [&>div]:shrink-0 [&>div]:snap-center"
    >
      {slides.length > 1 && (
        <div inert aria-hidden="true" className="hidden! [@media(scripting:enabled)]:flex!">
          {slides.at(-1)}
        </div>
      )}
      {slides.map((slide, i) => (
        <div key={i}>{slide}</div>
      ))}
      {slides.length > 1 && (
        <div inert aria-hidden="true" className="hidden! [@media(scripting:enabled)]:flex!">
          {slides[0]}
        </div>
      )}
    </section>
  );
}

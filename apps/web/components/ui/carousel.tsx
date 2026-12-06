"use client";

import Autoplay from "embla-carousel-autoplay";
import useEmblaCarousel from "embla-carousel-react";
import { useEffect, useMemo, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Carousel({
  slides,
  label,
  className,
  autoplayDelay,
}: {
  slides: ReactNode[];
  label: string;
  className?: string;
  autoplayDelay?: number;
}) {
  const multiple = slides.length > 1;
  const plugins = useMemo(
    () =>
      multiple && autoplayDelay
        ? [Autoplay({ delay: autoplayDelay, playOnInit: false, stopOnFocusIn: false })]
        : [],
    [multiple, autoplayDelay],
  );
  const [viewport, api] = useEmblaCarousel(
    {
      active: multiple,
      align: "center",
      loop: true,
      breakpoints: { "(prefers-reduced-motion: reduce)": { duration: 0 } },
    },
    plugins,
  );

  useEffect(() => {
    if (!api || !plugins.length) return;
    const root = api.rootNode();
    const doc = root.ownerDocument;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let dragging = false;
    const sync = () => {
      const autoplay = api.plugins().autoplay;
      if (dragging || doc.hidden || motion.matches || root.matches(":hover,:focus-within"))
        autoplay.stop();
      else autoplay.play();
    };
    const down = () => {
      dragging = true;
      sync();
    };
    const up = () => {
      dragging = false;
      sync();
    };
    // При смене фокуса проверяем уже новый активный элемент.
    const blur = () => queueMicrotask(sync);
    api.on("pointerDown", down).on("pointerUp", up).on("reInit", sync);
    root.addEventListener("mouseenter", sync);
    root.addEventListener("mouseleave", sync);
    root.addEventListener("focusin", sync);
    root.addEventListener("focusout", blur);
    motion.addEventListener("change", sync);
    doc.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      api.off("pointerDown", down).off("pointerUp", up).off("reInit", sync);
      root.removeEventListener("mouseenter", sync);
      root.removeEventListener("mouseleave", sync);
      root.removeEventListener("focusin", sync);
      root.removeEventListener("focusout", blur);
      motion.removeEventListener("change", sync);
      doc.removeEventListener("visibilitychange", sync);
    };
  }, [api, plugins]);

  return (
    <section
      ref={multiple ? viewport : undefined}
      aria-label={label}
      data-ready={api && multiple ? "" : undefined}
      className={cn(
        "overflow-x-auto snap-x snap-mandatory data-ready:overflow-clip data-ready:snap-none data-ready:touch-pan-y",
        className,
      )}
      onKeyDown={(event) => {
        if (!api || !multiple || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        if (event.key === "ArrowRight") api.scrollNext();
        else api.scrollPrev();
        api
          .slideNodes()
          [api.selectedScrollSnap()].querySelector<HTMLElement>("a[href],button")
          ?.focus({
            preventScroll: true,
          });
      }}
    >
      <div className="flex gap-1.5 select-none min-[681px]:gap-3">
        {slides.map((slide, i) => (
          <div key={i} className="flex min-w-0 flex-[0_0_100%] snap-center">
            {slide}
          </div>
        ))}
      </div>
    </section>
  );
}

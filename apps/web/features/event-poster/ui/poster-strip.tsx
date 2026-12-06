"use client";

import type { ReactNode } from "react";
import { Carousel } from "@/components/ui/carousel";

export function PosterStrip({ slides, label }: { slides: ReactNode[]; label: string }) {
  return <Carousel slides={slides} label={label} className="poster-strip" autoplayDelay={6500} />;
}

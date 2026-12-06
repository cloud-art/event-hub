import Image from "next/image";
import press from "./press.svg";
import plan from "./plan.svg";

export function EventArtwork({ theme, className }: { theme?: string | null; className: string }) {
  const image = theme === "Печать" ? press : theme === "История" ? plan : null;
  return image ? (
    <Image
      alt=""
      src={image}
      unoptimized
      loading="eager"
      className={`block object-cover ${className}`}
    />
  ) : (
    <div aria-hidden="true" className={`bg-muted ${className}`} />
  );
}

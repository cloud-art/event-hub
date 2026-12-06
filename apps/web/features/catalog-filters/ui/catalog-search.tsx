"use client";

import { useEffect, useState, type ComponentProps } from "react";

export function CatalogSearch({
  pendingLabel,
  children,
  ...props
}: ComponentProps<"form"> & { pendingLabel: string }) {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const restored = () => setPending(false);
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  return (
    <form {...props} onSubmit={() => setPending(true)}>
      {children}
      {pending && (
        <p className="col-span-full" role="status">
          {pendingLabel}
        </p>
      )}
    </form>
  );
}

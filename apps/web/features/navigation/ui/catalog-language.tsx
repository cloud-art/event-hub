"use client";

import { useSearchParams } from "next/navigation";

export function CatalogLanguage({ en }: { en: boolean }) {
  const search = useSearchParams();
  const query = new URLSearchParams(search?.toString());
  query.set("lang", en ? "ru" : "en");
  return (
    <a
      href={`/?${query}`}
      hrefLang={en ? "ru" : "en"}
      lang={en ? "ru" : "en"}
      onClick={(e) => {
        e.currentTarget.hash = location.hash;
      }}
    >
      {en ? "Русский" : "English"}
    </a>
  );
}

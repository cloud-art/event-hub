import { headers } from "next/headers";
import { PosterMessage } from "../features/event-poster";
import { publicLang } from "./events";

export default async function Loading() {
  const lang = publicLang((await headers()).get("x-eventhub-catalog-lang"));
  return <main><PosterMessage state="loading" lang={lang} /></main>;
}

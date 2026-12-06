import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";

const dist = new URL("../.next/", import.meta.url);
const chunks = new URL("static/chunks/", dist);
const files = readdirSync(chunks).filter((name) => name.endsWith(".js"));
const manifest = JSON.parse(readFileSync(new URL("build-manifest.json", dist), "utf8"));
const separate = new Set();
let raw = 0;
let gz = 0;
for (const name of files) {
  const data = readFileSync(new URL(name, chunks));
  raw += data.length;
  gz += gzipSync(data).length;
  const js = data.toString();
  for (const marker of ["autoplay:timerset", '"data-day"']) {
    if (!js.includes(marker)) continue;
    separate.add(marker);
    for (const [page, urls] of Object.entries(manifest.pages)) {
      assert.ok(!urls.includes(`static/chunks/${name}`), `${marker}: ${page}`);
    }
    for (const [page, { otherChunks }] of Object.entries(manifest.pagesChunkGroupBootstrapParams)) {
      if (page !== "/page")
        assert.ok(!otherChunks.includes(`static/chunks/${name}`), `${marker}: ${page}`);
    }
  }
}
assert.equal(separate.size, 2, "В сборке должны присутствовать код календаря и автопрокрутки");
console.log(`${files.length} JS; ${raw} байт; gzip ${gz} байт.`);

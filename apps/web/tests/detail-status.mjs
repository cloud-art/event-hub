import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const [event] = JSON.parse(
  await readFile(new URL("../../../infra/source/events.json", import.meta.url)),
);
let status = 200;
const api = createServer((req, res) => {
  const code = req.url === `/api/v1/events/${event.id}` ? status : 404;
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(code === 200 ? event : { error: code === 410 ? "gone" : "not_found" }));
});
api.listen(0, "127.0.0.1");
await once(api, "listening");
const web = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "0"],
  {
    cwd: new URL("../", import.meta.url),
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      API_BASE_URL: `http://127.0.0.1:${api.address().port}`,
    },
  },
);
const exit = once(web, "exit");
try {
  const base = await Promise.race([
    new Promise((resolve) =>
      web.stdout.on("data", (chunk) => {
        const match = chunk.toString().match(/http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/);
        if (match) resolve(`http://127.0.0.1:${match[1]}`);
      }),
    ),
    exit.then(() => {
      throw Error("Сервер завершился до проверки");
    }),
    delay(15000, null, { ref: false }).then(() => {
      throw Error("Сервер не запустился");
    }),
  ]);
  for (const [id, expected] of [
    [event.id, 200],
    [event.id, 410],
    ["unknown", 404],
    ["draft-session", 404],
    [event.id, 503],
    [event.id, 200],
  ]) {
    status = expected;
    const response = await fetch(`${base}/events/${id}`, { signal: AbortSignal.timeout(45000) });
    const html = await response.text();
    assert.equal(response.status, expected, html.match(/"message":"(.{1,1700}?)","/)?.[1]);
    assert.equal(html.includes(event.title), expected === 200);
    assert.equal(html.includes(event.description), expected === 200);
  }
  console.log("HTTP-статусы карточки и отсутствие её содержимого в ошибках проверены.");
} finally {
  web.kill("SIGTERM");
  await exit;
  api.close();
}

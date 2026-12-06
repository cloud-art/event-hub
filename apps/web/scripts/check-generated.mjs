import { mkdtemp, rm, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

async function files(dir, prefix = "") {
  const entries = await readdir(join(dir, prefix), { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((e) =>
        e.isDirectory() ? files(dir, join(prefix, e.name)) : join(prefix, e.name),
      ),
    )
  ).flat();
}

const expected = process.argv[2] ?? "lib/generated";
const output = await mkdtemp(join(tmpdir(), "eventhub-kubb-"));
try {
  execFileSync("npm", ["run", "api:generate"], {
    env: { ...process.env, KUBB_OUTPUT: output },
    stdio: "inherit",
    timeout: 90000,
  });
  const a = new Set(await files(expected)),
    b = new Set(await files(output));
  for (const path of new Set([...a, ...b])) {
    const reason = !a.has(path)
      ? "Отсутствует"
      : !b.has(path)
        ? "Лишний"
        : !(await readFile(join(expected, path))).equals(await readFile(join(output, path)))
          ? "Изменён"
          : null;
    if (reason) {
      console.error(`${reason}: ${path}`);
      process.exitCode = 1;
    }
  }
} finally {
  await rm(output, { recursive: true, force: true });
}

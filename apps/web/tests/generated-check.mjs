import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("Проверка различает изменённый, новый и лишний файлы и не исправляет копию", async () => {
  const copy = await mkdtemp(join(tmpdir(), "eventhub-drift-"));
  try {
    await cp("lib/generated", copy, { recursive: true });
    const changed = join(copy, "clients/getAvailability.ts");
    await writeFile(changed, "// тест\n");
    await rename(join(copy, "clients/getExport.ts"), join(copy, "clients/oldExport.ts"));
    const result = spawnSync(process.execPath, ["scripts/check-generated.mjs", copy], {
      encoding: "utf8",
      timeout: 60000,
    });
    assert.equal(result.status, 1);
    for (const message of [
      "Изменён: clients/getAvailability.ts",
      "Отсутствует: clients/getExport.ts",
      "Лишний: clients/oldExport.ts",
    ]) {
      assert.ok(result.stderr.includes(message), `${message}\n${result.stdout}\n${result.stderr}`);
    }
    assert.equal(await readFile(changed, "utf8"), "// тест\n");
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
});

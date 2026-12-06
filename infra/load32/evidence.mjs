import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assess } from "../../apps/web/tests/load-handoff.mjs";

const [state, path] = process.argv.slice(2);
const read = file => readFileSync(join(state, file));
const digest = data => createHash("sha256").update(data).digest("hex");
const raw = read("report.json");
const { report, after, before, samples, result } = JSON.parse(raw);
const project = report.profile.composeProject;
if (!/^eh-load32-[a-z0-9]{8}$/.test(project)) throw Error("Неверный проект");
const cmd = (name, args, options = {}) => execFileSync(name, args, { timeout: 10000, ...options });
const services = Object.fromEntries(["web","fpm","api","entry","db","browser","smtp","confirmations"].map(service => {
  const [id, cpuLimit, memoryLimit] = cmd("docker", ["inspect", "-f",
    "{{.Image}} {{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}", `${project}-${service}-1`]).toString().trim().split(" ");
  return [service, { id, nanoCpus: Number(cpuLimit), memoryBytes: Number(memoryLimit) }];
}));
if (services.web.id !== read("web.id").toString().trim()) throw Error("Не совпадает ID образа сайта");
const webSources = digest(cmd("tar", ["--sort=name","--mtime=@0","--owner=0","--group=0","-cf","-",
  "app","pages","features","lib","components","package.json","package-lock.json","next.config.mjs","postcss.config.mjs",
  "tsconfig.json","proxy.ts","instrumentation-client.ts"], {cwd:"apps/web"}));
if (webSources !== process.env.BUILT_SOURCE_SHA256) throw Error("Исходники изменились с момента сборки");
const checked = assess(report, after, samples);
if (JSON.stringify(checked) !== JSON.stringify(result)) throw Error("Результат не воспроизводится");
const [cpus, memory, engine] = cmd("docker", ["info","--format","{{.NCPU}} {{.MemTotal}} {{.ServerVersion}}"]).toString().trim().split(" ");
const orders = report.results.filter(r => r.kind === "registration");
const evidence = {
  startedAt: report.startedAt, revision: cmd("git", ["rev-parse","HEAD"]).toString().trim(), webSources,
  snapshotSha256: digest(read("snapshot.json")), reportSha256: digest(raw),
  host: {cpus:Number(cpus), memoryBytes:Number(memory), docker:engine}, services, profile:report.profile,
  visitorCount:report.visitorCount, durationMs:report.durationMs, elapsedMs:report.elapsedMs,
  lastVisitorStartMs:Math.max(...report.results.filter(r=>["web-catalog","api-events"].includes(r.kind)).map(r=>r.startedMs)),
  byKind:report.byKind, summary:report.summary, resources:report.resources, result,
  outcomes:Object.fromEntries(Object.entries(Object.groupBy(orders, r=>r.outcome ?? "error")).map(([k,v])=>[k,v.length])),
  inventory:[before, after].map(i=>({capacity:i.capacity, seats:i.seats, registrations:i.registrations, groups:i.groups.length})),
  observed:samples.map(s=>({remaining:s.remaining,elapsedMs:s.ms-report.monotonicStartMs})),
};
writeFileSync(path, `${JSON.stringify(evidence,null,2)}\n`, {flag:"wx"});
console.log(JSON.stringify({passed:result.passed, checks:result.checks, outcomes:evidence.outcomes,
  maxTabDelayMs:Math.max(...result.delaysMs), snapshots:report.resources.length, byKind:report.byKind}));

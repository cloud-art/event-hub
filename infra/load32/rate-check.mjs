import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash, randomUUID} from "node:crypto";
import {readFileSync, writeFileSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";

const [state, output] = process.argv.slice(2);
assert.match(state, /^\/tmp\/eh-load32-[A-Za-z0-9]{8}$/);
const project = state.slice(5).toLowerCase();
const docker = args => execFileSync("docker", args, {encoding:"utf8",timeout:5000}).trim();
const origin = docker(["port",`${project}-entry-1`,"8080/tcp"]);
assert.match(origin, /^127\.0\.0\.1:\d+$/);
const sql = query => docker(["exec",`${project}-db-1`,"psql","-XAt","-U","load32","-d","load32","-c",query]);
const groups = () => sql("SELECT row_to_json(g) FROM registration_groups g ORDER BY id");
const before = groups();
assert.equal(before.split("\n").length,100);
const accounts = JSON.parse(readFileSync(`${state}/accounts.json`));
const observations = [];
async function attempt(index, label, expected) {
  const {token,email} = accounts[index];
  const r = await fetch(`http://${origin}/api/v1/events/print-studio/registrations`, {
    method:"POST", signal:AbortSignal.timeout(5000), redirect:"error",
    headers:{ Authorization:`Bearer ${token}`, "Idempotency-Key":randomUUID(), "Content-Type":"application/json"},
    body:JSON.stringify({participants:[{name:"Тест",email,mode:"hall"}]})
  });
  const {error} = await r.json();
  const retry = r.headers.get("Retry-After");
  observations.push({account:label,status:r.status,error,retryAfter:retry});
  assert.equal(r.status,expected);
  assert.equal(error,expected===429?"rate_limited":"insufficient");
  if(expected===429) assert.match(retry,/^(?:[1-9]|[1-5][0-9]|60)$/);
  else assert.equal(retry,null);
  return Number(retry);
}
for(let i=0;i<5;i++) await attempt(110,"A",409);
const wait = await attempt(110,"A",429);
await attempt(111,"B",409);
await sleep(wait*1000+100);
await attempt(110,"A",409);
assert.equal(groups(),before);
writeFileSync(output,JSON.stringify({observations,groupsBefore:100,groupsAfter:100,
  unchangedGroupsSha256:createHash("sha256").update(before).digest("hex")},null,2)+"\n",{flag:"wx"});
console.log(JSON.stringify(observations));

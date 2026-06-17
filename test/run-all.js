// test/run-all.js — runs every milestone verification against a FRESH hub (so persistent
// topology changes from one test never leak into the next), then the self-contained KPI
// harness. Prints a single pass/fail summary. Fully offline.

import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const CHECKS = ["m1-check.js", "m2-check.js", "m3-check.js", "m4-check.js", "m5-check.js", "stretch-check.js"];
const PORT = 8099;

function run(cmd, args, env = {}) {
  return new Promise((res) => {
    const p = spawn(cmd, args, { stdio: "inherit", env: { ...process.env, ...env } });
    p.on("exit", (code) => res(code ?? 1));
  });
}

async function withHub(fn) {
  const hub = spawn("node", ["src/server/hub.js"], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  await delay(1500);
  try {
    return await fn();
  } finally {
    hub.kill();
    await delay(400);
  }
}

const results = [];
for (const c of CHECKS) {
  console.log(`\n########## ${c} ##########`);
  const code = await withHub(() => run("node", ["test/" + c], { HUB_URL: `ws://localhost:${PORT}` }));
  results.push([c, code === 0]);
}

console.log(`\n########## kpi-harness.js ##########`);
const kpiCode = await run("node", ["test/kpi-harness.js"], { KPI_PORT: "8092" });
results.push(["kpi-harness.js", kpiCode === 0]);

console.log("\n================ SUMMARY ================");
let all = true;
for (const [name, ok] of results) { all = all && ok; console.log(`  ${ok ? "PASS ✅" : "FAIL ❌"}  ${name}`); }
console.log("========================================");
console.log(all ? "  ALL MILESTONES PASS ✅\n" : "  SOME CHECKS FAILED ❌\n");
process.exit(all ? 0 : 1);

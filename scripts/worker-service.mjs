import { spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";

let stopping = false;
let child;
const controller = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => {
  stopping = true; controller.abort(); child?.kill(signal);
});
while (!stopping) {
  const code = await new Promise(resolve => {
    child = spawn(process.execPath, ["apps/worker/dist/production.js"], { stdio: "inherit", env: process.env });
    child.on("error", () => resolve(1));
    child.on("exit", code => resolve(code ?? 1));
  });
  child = undefined;
  console.log(JSON.stringify({ event: "worker_sweep", time: new Date().toISOString(), ok: code === 0 }));
  if (!stopping) await setTimeout(code === 0 ? 5000 : 30000, undefined, { signal: controller.signal }).catch(() => {});
}

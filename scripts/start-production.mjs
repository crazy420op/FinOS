import { spawn } from "node:child_process";
import pg from "pg";
import { Db, assertRuntimeRole } from "@finos/database";
import { productionConfig } from "./production-config.mjs";

try {
  const config = productionConfig(process.env);
  const workspace = new Db({ connectionString: config.workspace });
  const identity = new pg.Pool({ connectionString: config.identity, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
  try {
    await assertRuntimeRole(workspace.pool, "workspace");
    await assertRuntimeRole(identity, "identity");
  } finally { await Promise.all([workspace.end(), identity.end()]); }
  const child = spawn(process.execPath, [".next/standalone/server.js"], {
    stdio: "inherit", env: { ...process.env, NODE_ENV: "production" },
  });
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
  child.on("error", () => { console.error("Production server could not start."); process.exitCode = 1; });
  child.on("exit", (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
} catch {
  // Driver errors may contain connection details. Never print them to deployment logs.
  console.error("Production preflight failed. Check runtime configuration, database availability and restricted role grants.");
  process.exitCode = 1;
}

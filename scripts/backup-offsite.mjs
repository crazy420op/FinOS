import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile, chmod } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { calculateFileSha256 } from "./backup-common.mjs";

const exec = promisify(execFile);
try {
  for (const name of ["FINOS_BACKUP_DATABASE_URL", "FINOS_BACKUP_DIRECTORY", "RESTIC_REPOSITORY", "RESTIC_PASSWORD_FILE"]) {
    if (!process.env[name]) throw new Error("Missing backup configuration");
  }
  // Require local matching PostgreSQL tools; never accept a skipped TOC check.
  await exec("pg_dump", ["--version"]);
  await exec("pg_restore", ["--version"]);
  await exec("restic", ["version"]);
  const directory = join(resolve(process.env.FINOS_BACKUP_DIRECTORY), `${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}`);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const archive = join(directory, "database.dump");
  await exec(process.execPath, ["scripts/backup.mjs", "--output", archive], {
    env: { ...process.env, FINOS_DATABASE_URL: process.env.FINOS_BACKUP_DATABASE_URL },
    timeout: 3600000, maxBuffer: 1024 * 1024,
  });
  await chmod(archive, 0o600);
  await exec("pg_restore", ["--list", archive], { timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  await writeFile(join(directory, "manifest.json"), JSON.stringify({
    createdAt: new Date().toISOString(), sha256: await calculateFileSha256(archive), archive: "database.dump",
  }, null, 2), { mode: 0o600 });
  await exec("restic", ["backup", "--tag", "finos-pilot", directory], { timeout: 3600000, maxBuffer: 1024 * 1024 });
  console.log(JSON.stringify({ event: "offsite_backup_complete", time: new Date().toISOString() }));
} catch {
  // Child stderr can contain connection details. Emit metadata only.
  console.error(JSON.stringify({ event: "offsite_backup_failed", time: new Date().toISOString() }));
  process.exitCode = 1;
}

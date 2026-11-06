// Postgres singletons for the Next.js server. One `Db` pool and one
// `WorkspaceRepo` per process, memoized on `globalThis` so route modules and
// workers share them (and HMR reloads don't open new pools).
import { Db, WorkspaceRepo, type DbConfig } from "@finos/database";

const globalForPg = globalThis as unknown as {
  finosDb?: Db;
  finosWorkspaceRepo?: WorkspaceRepo;
};

export function databaseConfig(): DbConfig {
  const connectionString = process.env.FINOS_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "finOS: no Postgres connection configured. Set DATABASE_URL (or FINOS_DATABASE_URL); " +
        "see .env.example and docker-compose.yml.",
    );
  }
  return { connectionString };
}

/** Shared connection pool (runtime role `finos_app`, RLS-scoped). */
export function pg(): Db {
  globalForPg.finosDb ??= new Db(databaseConfig());
  return globalForPg.finosDb;
}

/** Workspace repository: hydrate / flush / version-guarded persist. */
export function workspaceRepo(): WorkspaceRepo {
  globalForPg.finosWorkspaceRepo ??= new WorkspaceRepo(pg());
  return globalForPg.finosWorkspaceRepo;
}

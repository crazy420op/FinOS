// Server-side snapshot of the seed data — used by /api/v1 routes.
// Imports from seedBuilder.ts (no "use client") so the server can call it.
// Production: replace with Prisma queries.

import { buildSeed } from "@/lib/seedBuilder";

export type ServerSnapshot = ReturnType<typeof buildSeed>;

let cached: ServerSnapshot | null = null;

export function getServerStoreSnapshot(): ServerSnapshot {
  if (cached) return cached;
  cached = buildSeed();
  return cached;
}

// Server-only copilot entry point. Do NOT import from client components —
// this barrel transitively touches provider config (apiKey) and context
// redaction. Add `"server-only"` semantics via `import "server-only"` when
// Next.js lint rules are enabled; the runtime check in provider.ts is the
// hard guard.

export * from "./explain";
export * from "./context";
export * from "./provider";

import type pg from "pg";

/** Identity crosses tenants by design; it must never read or modify the books. */
export async function assertRuntimeRole(pool: pg.Pool, kind: "workspace" | "identity"): Promise<void> {
  const result = await pool.query<{
    unsafe: boolean; owns_tables: boolean; ledger_access: boolean; expected_role: boolean; rls_active: boolean;
  }>(`SELECT
    EXISTS (SELECT 1 FROM pg_roles granted
      WHERE pg_has_role(current_user, granted.oid, 'MEMBER')
        AND (granted.rolsuper OR granted.rolcreatedb OR granted.rolcreaterole
          OR ($1 = 'workspace' AND granted.rolbypassrls))) AS unsafe,
    (row_security_active('finos.journals') AND row_security_active('finos.journal_lines')) AS rls_active,
    EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'finos' AND c.relkind IN ('r','p')
        AND pg_has_role(current_user, c.relowner, 'MEMBER')) AS owns_tables,
    (has_table_privilege(current_user, 'finos.journals', 'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege(current_user, 'finos.journal_lines', 'SELECT,INSERT,UPDATE,DELETE')) AS ledger_access,
    pg_has_role(current_user, CASE WHEN $1 = 'workspace' THEN 'finos_app' ELSE 'finos_identity' END, 'MEMBER') AS expected_role
    FROM pg_roles r WHERE r.rolname = current_user`, [kind]);
  const row = result.rows[0];
  if (!row || row.unsafe || row.owns_tables || !row.expected_role ||
    (kind === "workspace" && !row.rls_active) || (kind === "identity" && row.ledger_access)) {
    throw new Error(`Unsafe ${kind} database role; provision a restricted runtime connection.`);
  }
}

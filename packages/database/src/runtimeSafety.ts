import type pg from "pg";

export type RuntimeRoleKind = "workspace" | "identity" | "worker";

/**
 * Identity crosses tenants by design; it must never read or modify the books.
 * The worker only enrols, claims and finishes outbox deliveries and records an
 * audited operator recovery; it must never write accounting tables.
 */
export async function assertRuntimeRole(pool: pg.Pool, kind: RuntimeRoleKind): Promise<void> {
  const result = await pool.query<{
    unsafe: boolean;
    owns_tables: boolean;
    ledger_access: boolean;
    expected_role: boolean;
    ledger_rls: boolean;
    delivery_rls: boolean;
    delivery_grants: boolean;
    forbidden_write: boolean;
  }>(`SELECT
    EXISTS (
      SELECT 1 FROM pg_roles granted
      WHERE pg_has_role(current_user, granted.oid, 'MEMBER')
        AND (granted.rolsuper OR granted.rolcreatedb OR granted.rolcreaterole
          OR (($1 IN ('workspace', 'worker')) AND granted.rolbypassrls)
          OR ($1 = 'worker' AND granted.rolname IN ('finos_app', 'finos_identity')))
    ) AS unsafe,
    (row_security_active('finos.journals') AND row_security_active('finos.journal_lines')) AS ledger_rls,
    (row_security_active('finos.outbox') AND row_security_active('finos.outbox_delivery')) AS delivery_rls,
    EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'finos' AND c.relkind IN ('r','p')
        AND pg_has_role(current_user, c.relowner, 'MEMBER')) AS owns_tables,
    (has_table_privilege(current_user, 'finos.journals', 'SELECT,INSERT,UPDATE,DELETE')
      OR has_table_privilege(current_user, 'finos.journal_lines', 'SELECT,INSERT,UPDATE,DELETE')) AS ledger_access,
    pg_has_role(current_user, CASE $1
      WHEN 'workspace' THEN 'finos_app'
      WHEN 'identity' THEN 'finos_identity'
      ELSE 'finos_worker' END, 'MEMBER') AS expected_role,
    (has_table_privilege(current_user, 'finos.outbox', 'SELECT')
      AND has_table_privilege(current_user, 'finos.outbox_delivery', 'SELECT')
      AND has_table_privilege(current_user, 'finos.outbox_delivery', 'INSERT')
      AND has_table_privilege(current_user, 'finos.outbox_delivery', 'UPDATE')
      AND has_table_privilege(current_user, 'finos.audit_events', 'SELECT')
      AND has_table_privilege(current_user, 'finos.audit_events', 'INSERT')
      AND has_table_privilege(current_user, 'finos.business_state', 'SELECT')
      AND has_table_privilege(current_user, 'finos.business_state', 'UPDATE')) AS delivery_grants,
    (has_table_privilege(current_user, 'finos.outbox', 'INSERT')
      OR has_table_privilege(current_user, 'finos.outbox', 'UPDATE')
      OR has_table_privilege(current_user, 'finos.outbox', 'DELETE')
      OR has_table_privilege(current_user, 'finos.outbox_delivery', 'DELETE')
      OR has_table_privilege(current_user, 'finos.journals', 'INSERT')
      OR has_table_privilege(current_user, 'finos.journals', 'UPDATE')
      OR has_table_privilege(current_user, 'finos.journals', 'DELETE')
      OR has_table_privilege(current_user, 'finos.journal_lines', 'INSERT')
      OR has_table_privilege(current_user, 'finos.journal_lines', 'UPDATE')
      OR has_table_privilege(current_user, 'finos.journal_lines', 'DELETE')
      OR has_table_privilege(current_user, 'finos.invoices', 'INSERT')
      OR has_table_privilege(current_user, 'finos.invoices', 'UPDATE')
      OR has_table_privilege(current_user, 'finos.invoices', 'DELETE')
      OR has_table_privilege(current_user, 'finos.bills', 'INSERT')
      OR has_table_privilege(current_user, 'finos.bills', 'UPDATE')
      OR has_table_privilege(current_user, 'finos.bills', 'DELETE')
      OR has_table_privilege(current_user, 'finos.audit_events', 'UPDATE')
      OR has_table_privilege(current_user, 'finos.audit_events', 'DELETE')
      OR has_table_privilege(current_user, 'finos.business_state', 'INSERT')
      OR has_table_privilege(current_user, 'finos.business_state', 'DELETE')) AS forbidden_write
    FROM pg_roles r WHERE r.rolname = current_user`, [kind]);
  const row = result.rows[0];
  if (!row || row.unsafe || row.owns_tables || !row.expected_role ||
    (kind === "workspace" && !row.ledger_rls) ||
    (kind === "identity" && row.ledger_access) ||
    (kind === "worker" && (!row.delivery_rls || !row.delivery_grants || row.forbidden_write || row.ledger_access))) {
    throw new Error(`Unsafe ${kind} database role; provision a restricted runtime connection.`);
  }
}

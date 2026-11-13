import { randomBytes, randomUUID, scrypt as derive } from "node:crypto";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Db, WorkspaceRepo } from "@finos/database";
import { MemoryStore, standardChart, bankAccount, CatalogueService, Decimal, newId } from "@finos/domain";

const scrypt = promisify(derive);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function required(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > 500) throw new Error(`${label} is required (maximum 500 characters).`);
  return value.trim();
}
async function passwordHash(password) {
  if (typeof password !== "string" || password.length < 12 || password.length > 1024 || password === "change-this-password") throw new Error("Choose a unique password of 12–1024 characters.");
  const salt = randomBytes(16).toString("hex");
  const hash = await scrypt(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 80 * 1024 * 1024 });
  return `scrypt$65536$8$1$${salt}$${hash.toString("hex")}`;
}

/** Operator-only transaction. Never expose this helper as a web route. */
export async function administerPilot(db, command, input, password) {
  if (!["create-business", "invite-user", "reset-password", "revoke-member"].includes(command)) throw new Error("Unknown pilot administration command.");
  const reason = required(input.reason, "reason");
  const businessId = input.businessId;
  if (!uuid.test(businessId ?? "")) throw new Error("businessId must be a UUID.");
  const email = required(input.email, "email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Invalid email.");
  const hash = command === "revoke-member" ? undefined : await passwordHash(password);
  const role = command === "create-business" ? "OWNER" : input.role;
  if (command === "invite-user" && !["OWNER", "ACCOUNTANT", "STAFF", "SUPPORT"].includes(role)) throw new Error("Invalid role.");
  const repo = new WorkspaceRepo(db);
  return db.withBusiness(businessId, async client => {
    if (command === "create-business") {
      const name = required(input.name, "name");
      const stateCode = required(input.stateCode, "stateCode");
      if (!/^\d{2}$/.test(stateCode)) throw new Error("stateCode must have two digits.");
      await client.query(`INSERT INTO finos.businesses (id, legal_name, name, state_code, place_of_supply, invoice_prefix)
        VALUES ($1,$2,$2,$3,$3,$4)`, [businessId, name, stateCode, required(input.invoicePrefix, "invoicePrefix")]);
      const store = new MemoryStore();
      store.seedAccounts([...standardChart(businessId), bankAccount(businessId, "primary", required(input.bankName, "bankName"))]);
      // Optional accountant-approved master data; never invent tax rates or opening balances.
      const catalogue = new CatalogueService(store);
      const categories = new Map();
      for (const category of input.taxCategories ?? []) {
        const key = required(category.key, "tax category key");
        if (categories.has(key)) throw new Error("Duplicate tax category key.");
        const created = catalogue.createTaxCategory(businessId, required(category.name, "tax category name"));
        categories.set(key, created.id);
        const rules = new Set();
        for (const rule of category.rules ?? []) {
          if (!["INTRASTATE", "INTERSTATE"].includes(rule.supplyType) || !/^\d{4}-\d{2}-\d{2}$/.test(rule.effectiveFrom ?? "") ||
            new Date(rule.effectiveFrom).toISOString().slice(0, 10) !== rule.effectiveFrom ||
            !Array.isArray(rule.components) || !rule.components.length || rule.components.length > 10) throw new Error("Invalid tax rule.");
          const ruleKey = `${rule.supplyType}:${rule.effectiveFrom}`;
          if (rules.has(ruleKey)) throw new Error("Duplicate tax rule.");
          rules.add(ruleKey);
          const codes = new Set();
          const components = rule.components.map(component => {
            if (!["CGST", "SGST", "IGST", "CESS", "EXEMPT"].includes(component.code) || codes.has(component.code) ||
              typeof component.rate !== "string" || !/^(0(\.\d{1,6})?|1(\.0{1,6})?)$/.test(component.rate) ||
              (component.inputEligible !== undefined && typeof component.inputEligible !== "boolean")) throw new Error("Invalid tax component.");
            codes.add(component.code);
            return { code: component.code, rate: Decimal.fromString(component.rate), inputEligible: component.inputEligible ?? false };
          });
          store.insertTaxRule({ id: newId(), businessId, taxCategoryId: created.id, supplyType: rule.supplyType,
            effectiveFrom: rule.effectiveFrom, components });
        }
      }
      for (const item of input.items ?? []) {
        const taxCategoryId = categories.get(item.taxCategoryKey);
        if (!taxCategoryId) throw new Error("Item references an unknown tax category key.");
        catalogue.createItem({ businessId, sku: required(item.sku, "sku"), name: required(item.name, "item name"),
          hsn: required(item.hsn, "hsn"), baseUnit: required(item.baseUnit, "baseUnit"), taxCategoryId });
      }
      await repo.flush(client, store.drainChanges());
      await client.query("INSERT INTO finos.business_state (business_id, version) VALUES ($1,1)", [businessId]);
    }
    // Serialize membership changes and prevent concurrent removal of the final owner.
    const business = await client.query("SELECT id FROM finos.businesses WHERE id=$1 FOR UPDATE", [businessId]);
    if (!business.rowCount) throw new Error("Business not found.");
    let userId;
    if (command === "create-business" || command === "invite-user") {
      userId = randomUUID();
      // Deliberately no upsert: an invitation must never reset an existing user's password.
      await client.query("INSERT INTO finos.users (id,email,display_name,password_hash,active) VALUES ($1,$2,$3,$4,true)",
        [userId, email, required(input.displayName, "displayName"), hash]);
      await client.query("INSERT INTO finos.memberships (business_id,user_id,role,status) VALUES ($1,$2,$3,'ACTIVE')", [businessId,userId,role]);
    } else {
      const user = await client.query(`SELECT u.id,m.role,m.status FROM finos.users u JOIN finos.memberships m ON m.user_id=u.id
        WHERE lower(u.email)=$1 AND m.business_id=$2 FOR UPDATE OF u,m`, [email,businessId]);
      if (!user.rowCount) throw new Error("Member not found.");
      userId = user.rows[0].id;
      if (command === "reset-password") {
        await client.query("UPDATE finos.users SET password_hash=$2 WHERE id=$1", [userId,hash]);
        await client.query("UPDATE finos.sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", [userId]);
      } else {
        if (user.rows[0].role === "OWNER" && user.rows[0].status === "ACTIVE") {
          const owners = await client.query("SELECT 1 FROM finos.memberships WHERE business_id=$1 AND role='OWNER' AND status='ACTIVE' AND user_id<>$2", [businessId,userId]);
          if (!owners.rowCount) throw new Error("Cannot revoke the last active owner.");
        }
        await client.query("UPDATE finos.memberships SET status='REVOKED' WHERE business_id=$1 AND user_id=$2", [businessId,userId]);
        await client.query("UPDATE finos.sessions SET revoked_at=now() WHERE business_id=$1 AND user_id=$2 AND revoked_at IS NULL", [businessId,userId]);
      }
    }
    await client.query(`INSERT INTO finos.audit_events (business_id,action,target_type,target_id,reason,after)
      VALUES ($1,$2,'USER',$3,$4,jsonb_build_object('databasePrincipal',current_user,'role',$5::text))`,
      [businessId,`PILOT_${command.toUpperCase().replaceAll("-","_")}`,userId,reason,role ?? null]);
    return { businessId, userId };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let db;
  try {
    const [command, inputPath] = process.argv.slice(2);
    if (!inputPath || !process.env.FINOS_ADMIN_DATABASE_URL) throw new Error("Usage: pilot-admin.mjs COMMAND INPUT.json with FINOS_ADMIN_DATABASE_URL. Password commands require FINOS_PILOT_PASSWORD_FILE.");
    const input = JSON.parse(await readFile(inputPath, "utf8"));
    const password = command === "revoke-member" ? undefined : (await readFile(process.env.FINOS_PILOT_PASSWORD_FILE, "utf8")).replace(/\r?\n$/, "");
    db = new Db({ connectionString: process.env.FINOS_ADMIN_DATABASE_URL });
    console.log(JSON.stringify(await administerPilot(db, command, input, password)));
  } catch {
    console.error("Pilot administration failed; verify input, member uniqueness, owner protection and administrative access. No partial transaction was committed.");
    process.exitCode = 1;
  } finally { await db?.end(); }
}

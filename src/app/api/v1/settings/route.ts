import { apiOk, handleApiError, requireApiOrSession } from "../_lib";
import { authPool } from "@/lib/server/authDb";
import { invalidateWorkspace } from "@/lib/server/workspace";
import { InputError, jsonBody } from "@/lib/server/commands";

export async function PUT(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "settings.manage");
    const body = await jsonBody(request);
    const updatesBusinessProfile = Boolean(body.business && typeof body.business === "object" && !Array.isArray(body.business));
    const business = updatesBusinessProfile ? body.business as Record<string, unknown> : undefined;
    if (business && Object.hasOwn(business, "placeOfSupply") &&
      (typeof business.placeOfSupply !== "string" || !/^[0-9]{2}(?:-|$)/.test(business.placeOfSupply))) {
      throw new InputError("placeOfSupply must start with a two-digit GST state code, such as 27-Maharashtra");
    }
    const allowed = ["partner", "costCenters", "budgets", "invoiceTemplate", "customFields", "settings"];
    const payload = Object.fromEntries(allowed.filter((key) => Object.hasOwn(body, key)).map((key) => [key, body[key]]));
    const client = await authPool().connect();
    let version: string | undefined;
    try {
      await client.query("BEGIN");
      if (business) {
        const value = (key: string) => Object.hasOwn(business, key) ? business[key] : null;
        const supplied = (key: string) => Object.hasOwn(business, key);
        const financialYearStartMonth = value("financialYearStartMonth");
        if (financialYearStartMonth !== null && (!Number.isInteger(financialYearStartMonth) || Number(financialYearStartMonth) < 1 || Number(financialYearStartMonth) > 12)) {
          throw new InputError("financialYearStartMonth must be an integer from 1 to 12");
        }
        // Lock the same version row as domain commits before changing tax context.
        // The profile and bump become visible together, including on other instances.
        const updated = await client.query(`INSERT INTO finos.business_state (business_id, version, updated_at) VALUES ($1, 1, now())
          ON CONFLICT (business_id) DO UPDATE SET version = finos.business_state.version + 1, updated_at = now()
          RETURNING version`, [businessId]);
        version = String(updated.rows[0].version);
        await client.query(`UPDATE finos.businesses SET
          name = CASE WHEN $2 THEN $3 ELSE name END,
          legal_name = CASE WHEN $4 THEN $5 ELSE legal_name END,
          gstin = CASE WHEN $6 THEN NULLIF($7::text, '') ELSE gstin END,
          state = CASE WHEN $8 THEN $9 ELSE state END,
          place_of_supply = CASE WHEN $10 THEN $11 ELSE place_of_supply END,
          state_code = CASE WHEN $10 THEN NULLIF(substring($11::text from '^[0-9]{2}'), '') ELSE state_code END,
          city = CASE WHEN $12 THEN $13 ELSE city END,
          upi_id = CASE WHEN $14 THEN NULLIF($15::text, '') ELSE upi_id END,
          financial_year_start_month = CASE WHEN $16 THEN $17 ELSE financial_year_start_month END
          WHERE id = $1`, [
          businessId,
          supplied("name"), value("name"), supplied("legalName"), value("legalName"),
          supplied("gstin"), value("gstin"), supplied("state"), value("state"),
          supplied("placeOfSupply"), value("placeOfSupply"), supplied("city"), value("city"),
          supplied("upiId"), value("upiId"), supplied("financialYearStartMonth"), financialYearStartMonth,
        ]);
      }
      if (Object.keys(payload).length > 0) {
        await client.query(`INSERT INTO finos.app_settings (business_id, payload) VALUES ($1,$2::jsonb)
          ON CONFLICT (business_id) DO UPDATE SET payload = finos.app_settings.payload || EXCLUDED.payload, updated_at = now()`, [businessId, JSON.stringify(payload)]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (updatesBusinessProfile) invalidateWorkspace(businessId);
    return apiOk({ saved: true }, version ? { version } : undefined);
  } catch (error) { return handleApiError(error); }
}

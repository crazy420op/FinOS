import { apiOk, handleApiError, requireApiOrSession } from "../_lib";
import { authPool } from "@/lib/server/authDb";
import { invalidateWorkspace } from "@/lib/server/workspace";

export async function PUT(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "settings.manage");
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Settings must be an object");
    // The business profile (state_code/place_of_supply) is the source of the
    // sellerState wired into Sales/PurchasingService at workspace build time,
    // so a profile change must drop the cached working set (settings updates do
    // not bump finos.business_state.version, which is what normally triggers a
    // re-hydrate).
    const updatesBusinessProfile = Boolean(body.business && typeof body.business === "object" && !Array.isArray(body.business));
    const allowed = ["partner", "costCenters", "budgets", "invoiceTemplate", "customFields", "settings"];
    const payload = Object.fromEntries(allowed.filter((key) => Object.hasOwn(body, key)).map((key) => [key, body[key]]));
    const client = await authPool().connect();
    try {
      await client.query("BEGIN");
      if (body.business && typeof body.business === "object" && !Array.isArray(body.business)) {
        const business = body.business as Record<string, unknown>;
        const value = (key: string) => Object.hasOwn(business, key) ? business[key] : null;
        const supplied = (key: string) => Object.hasOwn(business, key);
        const financialYearStartMonth = value("financialYearStartMonth");
        if (financialYearStartMonth !== null && (!Number.isInteger(financialYearStartMonth) || Number(financialYearStartMonth) < 1 || Number(financialYearStartMonth) > 12)) {
          throw new Error("financialYearStartMonth must be an integer from 1 to 12");
        }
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
    return apiOk({ saved: true });
  } catch (error) { return handleApiError(error); }
}

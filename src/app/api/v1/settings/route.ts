import { apiOk, handleApiError, requireApiOrSession } from "../_lib";
import { authPool } from "@/lib/server/authDb";

export async function PUT(request: Request) {
  try {
    const { businessId } = await requireApiOrSession(request, "settings.manage");
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Settings must be an object");
    const allowed = ["partner", "costCenters", "budgets", "invoiceTemplate", "customFields", "settings"];
    const payload = Object.fromEntries(allowed.filter((key) => Object.hasOwn(body, key)).map((key) => [key, body[key]]));
    if (body.business && typeof body.business === "object" && !Array.isArray(body.business)) {
      const business = body.business as Record<string, unknown>;
      await authPool().query(`UPDATE finos.businesses SET name=$2, legal_name=$3, gstin=$4, state=$5, place_of_supply=$6 WHERE id=$1`,
        [businessId, business.name, business.legalName, business.gstin, business.state, business.placeOfSupply]);
    }
    await authPool().query(`INSERT INTO finos.app_settings (business_id, payload) VALUES ($1,$2::jsonb)
      ON CONFLICT (business_id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`, [businessId, JSON.stringify(payload)]);
    return apiOk({ saved: true });
  } catch (error) { return handleApiError(error); }
}

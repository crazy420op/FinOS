import { apiOk, handleApiError, requireApiOrSession, setCors } from "../_lib";
import { loadWorkspace } from "@/lib/server/workspace";
import { jsonSafe } from "@/lib/server/commands";
export async function GET(request: Request) { try { const { businessId } = await requireApiOrSession(request, "audit.view", { mutation: false }); const state = (await loadWorkspace(businessId)).store.snapshot(); return setCors(apiOk(jsonSafe(state.audit))); } catch (error) { return setCors(handleApiError(error)); } }

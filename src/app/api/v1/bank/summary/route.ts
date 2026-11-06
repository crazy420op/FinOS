import { apiOk, handleApiError, requireApiOrSession, setCors } from "../../_lib";
import { jsonSafe } from "@/lib/server/commands";
import { loadWorkspace } from "@/lib/server/workspace";
export async function GET(request: Request) { try { const { businessId } = await requireApiOrSession(request, "bank.view", { mutation: false }); const url = new URL(request.url); const accountId = url.searchParams.get("bankAccountId"); if (!accountId) return setCors(apiOk((await loadWorkspace(businessId)).store.snapshot().bankAccounts)); return setCors(apiOk(jsonSafe((await loadWorkspace(businessId)).services.banking.summary(businessId, accountId, url.searchParams.get("importId") ?? undefined)))); } catch (error) { return setCors(handleApiError(error)); } }

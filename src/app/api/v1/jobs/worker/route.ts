import { apiOk, apiOptions, handleApiError, requireApiOrSession, setCors } from "../../_lib";

export async function GET(request: Request): Promise<Response> {
  try {
    const { businessId } = await requireApiOrSession(request, "jobs.process", { mutation: false });
    return setCors(apiOk({ businessId, ready: true }));
  } catch (error) { return setCors(handleApiError(error)); }
}

export function OPTIONS(): Response { return apiOptions(); }

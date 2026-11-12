/** Keep HTTP errors useful even when a gateway returns an HTML error page. */
export async function readApiResponse<T>(response: Response): Promise<{ data: T; meta?: { version: string } }> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message ?? `Request failed (${response.status})`);
  if (!body || !Object.hasOwn(body, "data")) throw new Error("The server response could not be read. Refresh the workspace before continuing.");
  return body;
}

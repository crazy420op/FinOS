import { NextRequest } from "next/server";
import { withAuth, apiOk, setCors } from "../_lib";

export async function GET(req: NextRequest) {
  return setCors(await withAuth(req, (snap) => apiOk(snap.parties, { count: snap.parties.length })));
}

export async function OPTIONS() {
  const res = new Response(null, { status: 204 });
  return setCors(res as unknown as ReturnType<typeof apiOk>);
}

import { NextRequest } from "next/server";
import { withAuth, apiOk, setCors } from "../_lib";

export async function GET(req: NextRequest) {
  return setCors(await withAuth(req, (snap) => apiOk(snap.journals, { count: snap.journals.length })));
}

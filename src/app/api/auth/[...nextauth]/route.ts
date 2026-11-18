// Auth configuration stub - finOS uses custom session-based auth in @/lib/server/auth
// This file exists only for type compatibility with legacy imports
import { NextRequest, NextResponse } from "next/server";

export const authOptions = {
  providers: [],
  secret: process.env.NEXTAUTH_SECRET,
  // Minimal configuration to satisfy any legacy type imports
  // Actual authentication handled by @/lib/server/auth
};

// Dummy handler to satisfy Next.js App Router route validation
export async function GET(request: NextRequest) {
  return NextResponse.json({ error: "Use custom auth at /api/auth/session" }, { status: 404 });
}

export async function POST(request: NextRequest) {
  return NextResponse.json({ error: "Use custom auth at /api/auth/login" }, { status: 404 });
}
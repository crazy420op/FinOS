// Stub auth route for TypeScript compilation
import "next-auth";
// In a real deployment, this would contain NextAuth configuration
import { NextAuthOptions } from "next-auth";

export const authOptions: NextAuthOptions = {
  providers: [],
  secret: process.env.NEXTAUTH_SECRET,
  // Minimal configuration to satisfy TS without actual auth setup
};

export default function handler(req: any, res: any) {
  // No-op handler; actual auth handled by NextAuth
  return res.status(404).json({ error: "Auth endpoint stub" });
}
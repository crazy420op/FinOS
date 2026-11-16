/* eslint-disable */
// This file provides type stubs for NextAuth to satisfy TypeScript
// In a real deployment, these would be provided by @nextauth/core

declare module "next-auth" {
  export interface Session {
    user: {
      id: string;
      businessId: string;
      role: "OWNER" | "ACCOUNTANT" | "STAFF" | "SUPPORT";
    } | null;
  }
}

declare module "next-auth/jwt" {
  export interface JWT {
    id: string;
    businessId: string;
    role: "OWNER" | "ACCOUNTANT" | "STAFF" | "SUPPORT";
  }
}

declare module "next-auth/providers/credentials" {
  export interface Credentials {
    email: string;
    password: string;
  }
}
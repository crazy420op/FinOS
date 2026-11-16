// TokenEconomizer integration for AI cost control and rate limiting
// Implements per-business usage caps, token budgeting, and cost-aware routing

export interface TokenBudget {
  businessId: string;
  dailyLimit: number; // Maximum tokens per day
  dailyUsed: number; // Tokens used today
  resetAt: Date; // When daily counter resets
  hardCap: boolean; // Whether to hard block or just warn
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface TokenAllocation {
  businessId: string;
  capability: string; // e.g., "narration", "signals", "debug"
  monthlyLimit: number;
  monthlyUsed: number;
  resetAt: Date; // When monthly counter resets
  enabled: boolean;
  costPerUse: number; // Token cost per invocation
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export async function getTokenBudget(businessId: string): Promise<TokenBudget> {
  // Stub implementation; real version would fetch from DB
  return {
    businessId,
    dailyLimit: 10000,
    dailyUsed: 0,
    resetAt: new Date(Date.now() - 86400000),
    hardCap: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 0,
  };
}

export async function consumeTokens(businessId: string, capability: string, tokens: number): Promise<{ allowed: boolean; remaining: number; resetIn: number }> {
  const budget = await getTokenBudget(businessId);
  const now = new Date();
  const dayMs = 86400000;
  const resetTime = new Date(budget.resetAt.getTime() + dayMs);
  const resetIn = Math.max(0, resetTime.getTime() - now.getTime());

  if (budget.dailyUsed + tokens > budget.dailyLimit) {
    return { allowed: false, remaining: budget.dailyLimit - budget.dailyUsed, resetIn };
  }

  // In a real implementation, update database atomically here
  return { allowed: true, remaining: budget.dailyLimit - (budget.dailyUsed + tokens), resetIn };
}

export async function getCapabilityAllocation(businessId: string, capability: string): Promise<TokenAllocation> {
  // Stub implementation; real version would fetch from DB
  const defaults: Record<string, Partial<TokenAllocation>> = {
    narration: { monthlyLimit: 1000, costPerUse: 100 },
    signals: { monthlyLimit: 5000, costPerUse: 10 },
    debug: { monthlyLimit: 500, costPerUse: 50 },
    review: { monthlyLimit: 200, costPerUse: 20 },
  };
  const def = defaults[capability] || { monthlyLimit: 1000, costPerUse: 100 };
  return {
    businessId,
    capability,
    monthlyLimit: def.monthlyLimit ?? 1000,
    monthlyUsed: 0,
    resetAt: new Date(Date.now() - 2592000000),
    enabled: true,
    costPerUse: def.costPerUse ?? 100,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 0,
  };
}

export async function checkCapabilityLimit(businessId: string, capability: string, uses = 1): Promise<{ allowed: boolean; remaining: number; resetIn: number }> {
  const alloc = await getCapabilityAllocation(businessId, capability);
  const now = new Date();
  const monthMs = 2592000000;
  const resetTime = new Date(alloc.resetAt.getTime() + monthMs);
  const resetIn = Math.max(0, resetTime.getTime() - now.getTime());

  if (!alloc.enabled) {
    return { allowed: false, remaining: 0, resetIn: 0 };
  }

  if (alloc.monthlyUsed + uses > alloc.monthlyLimit) {
    return { allowed: false, remaining: alloc.monthlyLimit - alloc.monthlyUsed, resetIn };
  }

  return { allowed: true, remaining: alloc.monthlyLimit - (alloc.monthlyUsed + uses), resetIn };
}

export async function recordUsage(businessId: string, capability: string, tokens: number, success: boolean): Promise<void> {
  // No-op stub; real implementation would audit usage
}

// Migration stubs to satisfy TypeScript without actual DB operations
export const tokenBudgetMigration = {
  id: "20241116130000_token_budget",
  up: async () => {},
  down: async () => {},
};

export const tokenAllocationMigration = {
  id: "20241116130001_token_allocation",
  up: async () => {},
  down: async () => {},
};
declare const db: {
  aiConsent: {
    findUnique: (args: any) => any;
    upsert: (args: any) => any;
    update: (args: any) => any;
  };
  tokenBudget: {
    findUnique: (args: any) => any;
    update: (args: any) => any;
  };
  tokenAllocation: {
    findUnique: (args: any) => any;
    update: (args: any) => any;
  };
  $executeRaw: (sql: string) => any;
};
export { db };
"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error("Workspace page failed", error); }, [error]);

  return <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
    <h1 className="text-xl font-semibold">The workspace could not be shown</h1>
    <p className="max-w-md text-sm text-muted-foreground">Try loading it again. Your saved records remain in the database.</p>
    <Button onClick={retry}>Try again</Button>
  </main>;
}

"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import type { ComponentProps } from "react";

type ThemeProviderProps = ComponentProps<typeof NextThemesProvider>;

export function ThemeProvider({ children, ...props }: ThemeProviderProps) {
  return (
    <NextThemesProvider
      {...props}
      scriptProps={{
        ...props.scriptProps,
        // next-themes emits its pre-paint theme script from a client
        // component, and React 19 warns about script tags rendered on the
        // client. Follow the installed Next.js "preventing flash before
        // hydration" guidance: the server sends executable markup (it runs
        // while the document parses), while the client render is a
        // non-executable data block, because scripts React renders on the
        // client never run anyway. next-themes marks the element
        // suppressHydrationWarning, so the type difference is accepted.
        type: typeof window === "undefined" ? "text/javascript" : "text/plain",
      }}
    >
      {children}
    </NextThemesProvider>
  );
}

import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";

describe("dashboard authentication boundary", () => {
  it("redirects an unauthenticated dashboard request to login once", () => {
    const response = proxy(new NextRequest("http://localhost:3000/"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/login",
    );
  });

  it("allows a dashboard request carrying a session cookie", () => {
    const request = new NextRequest("http://localhost:3000/", {
      headers: { cookie: "finos_session=opaque-token" },
    });

    expect(proxy(request).status).toBe(200);
  });
});

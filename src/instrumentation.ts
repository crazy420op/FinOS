import type { Instrumentation } from "next";

/** Route templates only: URLs, messages and stacks can contain financial data. */
export const onRequestError: Instrumentation.onRequestError = (_error, request, context) => {
  console.error(JSON.stringify({
    event: "unhandled_request_error", time: new Date().toISOString(),
    method: request.method, route: context.routePath, kind: context.routeType,
  }));
};

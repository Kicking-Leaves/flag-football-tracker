import type { Instrumentation } from "next";

/** Server errors (pages, route handlers, server actions) go to the service dashboard. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const error = err as { message?: string; digest?: string };
  // Redirects and not-found aren't errors.
  if (/NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR/.test(`${error.digest ?? ""} ${error.message ?? ""}`)) return;
  const { logServerError } = await import("@/lib/activity-server");
  await logServerError(err, { path: request.path, where: `${context.routeType} ${context.routePath}` });
};

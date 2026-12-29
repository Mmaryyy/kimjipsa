import { captureRequestError } from "@sentry/nextjs";

export async function register() {
  const { initializeErrorMonitoring } =
    await import("@/shared/lib/error-monitoring");
  initializeErrorMonitoring(process.env.NEXT_PUBLIC_SENTRY_DSN);
}

export const onRequestError: typeof captureRequestError = (
  error,
  request,
  context,
) => {
  const path = request.path.split("?", 1)[0];
  if (path === "/api/mcp" || path?.startsWith("/api/mcp/")) return;
  return captureRequestError(error, request, context);
};

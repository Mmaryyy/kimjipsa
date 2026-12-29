import { notFound } from "next/navigation";
import { McpConsentPage } from "@/pages/mcp-connect";

export const dynamic = "force-dynamic";
export default function Page() {
  if (process.env.MCP_OAUTH_ENABLED !== "true") notFound();
  return <McpConsentPage />;
}

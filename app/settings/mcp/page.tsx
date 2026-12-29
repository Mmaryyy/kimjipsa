import { notFound } from "next/navigation";
import { McpConnectionsPage } from "@/pages/mcp-connect";

export const dynamic = "force-dynamic";
export default function Page() {
  if (process.env.MCP_OAUTH_ENABLED !== "true") notFound();
  return (
    <McpConnectionsPage
      url={new URL("/api/mcp", process.env.MCP_OAUTH_ORIGIN).href}
    />
  );
}

import { AppearanceSettingsPage } from "@/pages/settings";

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <AppearanceSettingsPage
      mcpEnabled={process.env.MCP_OAUTH_ENABLED === "true"}
    />
  );
}

import { mcpOAuthHandler } from "@/app/api/mcp-oauth/handler";

export const config = { api: { bodyParser: false, externalResolver: true } };
export default mcpOAuthHandler;

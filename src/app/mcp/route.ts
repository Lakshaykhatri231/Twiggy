import { mcpHandler, mcpOptions } from "@/server/mcp/server";

export const maxDuration = 60;

export { mcpHandler as GET, mcpHandler as POST, mcpHandler as DELETE };
export const OPTIONS = mcpOptions;

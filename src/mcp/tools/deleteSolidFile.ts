import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { logInfo, logError, logDebug, logWarn, startTimer, endTimer } from "../../lib/logger.js";
import { getPodAuthorizedFetchForTool } from "../../lib/auth.js";

export function registerDeleteSolidFile(server: McpServer) {
  server.registerTool(
    "delete-solid-file",
    {
      description: "Delete a resource on a Solid Pod",
      inputSchema: {
        url: z.string().url(),
        agentId: z.string().optional(),
      },
    },
    async ({ url, agentId }) => {
      const timerId = `delete-${url}`;
      startTimer(timerId);
      logDebug(`delete-solid-file called for ${url}${agentId ? ` [Agent: ${agentId}]` : ""}`, "TOOL");

      try {
        const authFetch = await getPodAuthorizedFetchForTool("delete", url, agentId);
        const resp = await authFetch(url, { method: "DELETE" });

        if (!resp.ok) {
          logWarn(`delete-solid-file ${resp.status} ${resp.statusText} for ${url}`, "TOOL");
          endTimer(timerId, "TOOL");
          return { content: [{ type: "text", text: `Delete error: ${resp.status} ${resp.statusText}. Permission missing.` }] };
        }

        const duration = endTimer(timerId, "TOOL");
        logInfo(`delete-solid-file SUCCESS for ${url} in ${duration}ms`, "TOOL");
        return { content: [{ type: "text", text: `File deleted: ${url}` }] };
      } catch (e: any) {
        logError(`delete-solid-file connection error: ${e?.message}`, "TOOL", e);
        endTimer(timerId, "TOOL");
        return { content: [{ type: "text", text: `Connection error: ${e?.message}` }] };
      }
    }
  );
}

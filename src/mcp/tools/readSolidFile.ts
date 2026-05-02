import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { logInfo, logError, logDebug, logWarn, startTimer, endTimer } from "../../lib/logger.js";
import { getPodAuthorizedFetchForTool } from "../../lib/auth.js";

export function registerReadSolidFile(server: McpServer) {
  server.registerTool(
    "read-solid-file",
    {
      description: "Read a file from a Solid Pod (e.g. RDF, profile card, text, JSON)",
      inputSchema: {
        url: z.string().url().describe("The resource URL"),
        agentId: z.string().optional().describe("Optional agent ID to authenticate with"),
      },
    },
    async ({ url, agentId }) => {
      const timerId = `read-${url}`;
      startTimer(timerId);
      logDebug(`read-solid-file called for ${url}${agentId ? ` [Agent: ${agentId}]` : ""}`, "TOOL");

      try {
        const authFetch = await getPodAuthorizedFetchForTool("read", url, agentId);
        const resp = await authFetch(url, {
          headers: { Accept: "text/turtle, application/ld+json, text/plain, application/json" },
        });

        if (!resp.ok) {
          logWarn(`read-solid-file ${resp.status} ${resp.statusText} for ${url}`, "TOOL");
          endTimer(timerId, "TOOL");
          return { content: [{ type: "text", text: `Read error: ${resp.status} ${resp.statusText}` }] };
        }

        const text = await resp.text();
        const duration = endTimer(timerId, "TOOL");
        logInfo(`read-solid-file SUCCESS (${text.length} bytes) in ${duration}ms`, "TOOL");
        return { content: [{ type: "text", text }] };
      } catch (e: any) {
        logError(`read-solid-file connection error: ${e?.message}`, "TOOL", e);
        endTimer(timerId, "TOOL");
        return { content: [{ type: "text", text: `Connection error: ${e?.message}` }] };
      }
    }
  );
}

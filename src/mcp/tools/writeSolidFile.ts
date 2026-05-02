import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { logInfo, logError, logDebug, logWarn, startTimer, endTimer } from "../../lib/logger.js";
import { getPodAuthorizedFetchForTool } from "../../lib/auth.js";

export function registerWriteSolidFile(server: McpServer) {
  server.registerTool(
    "write-solid-file",
    {
      description: "Write (create or overwrite) a resource on a Solid Pod",
      inputSchema: {
        url: z.string().url(),
        content: z.string(),
        contentType: z.string().default("text/plain"),
        agentId: z.string().optional(),
      },
    },
    async ({ url, content, contentType, agentId }) => {
      const timerId = `write-${url}`;
      startTimer(timerId);
      logDebug(`write-solid-file called for ${url} (${content.length} bytes, ${contentType})${agentId ? ` [Agent: ${agentId}]` : ""}`, "TOOL");

      try {
        const authFetch = await getPodAuthorizedFetchForTool("write", url, agentId);
        const resp = await authFetch(url, {
          method: "PUT",
          headers: { "Content-Type": contentType },
          body: content,
        });

        if (!resp.ok) {
          logWarn(`write-solid-file ${resp.status} ${resp.statusText} for ${url}`, "TOOL");
          endTimer(timerId, "TOOL");
          return { content: [{ type: "text", text: `Write error: ${resp.status} ${resp.statusText}. Permission missing.` }] };
        }

        const duration = endTimer(timerId, "TOOL");
        logInfo(`write-solid-file SUCCESS for ${url} in ${duration}ms`, "TOOL");
        return { content: [{ type: "text", text: `File written: ${url}` }] };
      } catch (e: any) {
        logError(`write-solid-file connection error: ${e?.message}`, "TOOL", e);
        endTimer(timerId, "TOOL");
        return { content: [{ type: "text", text: `Connection error: ${e?.message}` }] };
      }
    }
  );
}

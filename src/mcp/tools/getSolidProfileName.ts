import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getSolidDataset, getThing, getStringNoLocale } from "@inrupt/solid-client";
import { logInfo, logError, logDebug, logWarn, startTimer, endTimer } from "../../lib/logger.js";
import { getPodAuthorizedFetchForTool } from "../../lib/auth.js";

export function registerGetSolidProfileName(server: McpServer) {
  server.registerTool(
    "get-solid-profile-name",
    {
      description: "Load a WebID profile and extract the user's name (foaf:name or vcard:fn)",
      inputSchema: {
        webId: z.string().url(),
        agentId: z.string().optional(),
      },
    },
    async ({ webId, agentId }) => {
      const timerId = `profile-${webId}`;
      startTimer(timerId);
      logDebug(`get-solid-profile-name called for ${webId}${agentId ? ` [Agent: ${agentId}]` : ""}`, "TOOL");

      try {
        const authFetch = await getPodAuthorizedFetchForTool("read", webId, agentId);
        const dataset = await getSolidDataset(webId, { fetch: authFetch });
        const profile = getThing(dataset, webId);

        if (!profile) {
          logWarn(`get-solid-profile-name: No profile found for ${webId}`, "TOOL");
          endTimer(timerId, "TOOL");
          return { content: [{ type: "text", text: `No profile found for this WebID.` }] };
        }

        const FOAF_NAME = "http://xmlns.com/foaf/0.1/name";
        const VCARD_FN = "http://www.w3.org/2006/vcard/ns#fn";
        let name = getStringNoLocale(profile, FOAF_NAME);
        if (!name) name = getStringNoLocale(profile, VCARD_FN);

        if (name) {
          const duration = endTimer(timerId, "TOOL");
          logInfo(`get-solid-profile-name SUCCESS: found name '${name}' in ${duration}ms`, "TOOL");
          return { content: [{ type: "text", text: `The name for this WebID is: ${name}` }] };
        }

        logWarn(`get-solid-profile-name: Profile exists but contains no name for ${webId}`, "TOOL");
        endTimer(timerId, "TOOL");
        return { content: [{ type: "text", text: `Profile exists but contains no name (foaf:name or vcard:fn).` }] };
      } catch (e: any) {
        logError(`get-solid-profile-name error: ${e?.message}`, "TOOL", e);
        endTimer(timerId, "TOOL");
        return { content: [{ type: "text", text: `Error downloading or parsing dataset: ${e?.message}` }] };
      }
    }
  );
}

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { logInfo, logError, logDebug, logWarn, startTimer, endTimer } from "../../lib/logger.js";
import { getPodAuthorizedFetchForTool } from "../../lib/auth.js";

export function registerManageResourceAcl(server: McpServer) {
  server.registerTool(
    "manage-resource-acl",
    {
      description:
        "Manage Access Control List (ACL) for a Solid Pod resource. Define who can read, write, or append to a resource. Only authenticated sessions can modify ACLs; unauthorized sessions will receive pod errors.",
      inputSchema: {
        resourceUrl: z.string().url().describe("The resource URL to manage ACL for"),
        agentId: z.string().optional().describe("Optional agent ID to authenticate with"),
        action: z.enum(["get", "update"]).describe("get: retrieve current ACL, update: modify ACL rules"),
        rules: z
          .array(
            z.object({
              agent: z
                .string()
                .url()
                .optional()
                .describe("WebID of the agent (user) - optional for public"),
              agentGroup: z.string().url().optional().describe("URL of an agent group"),
              isPublic: z.boolean().optional().describe("Set to true for public access"),
              modes: z
                .array(z.enum(["Read", "Write", "Append", "Control"]))
                .describe("Access modes: Read, Write, Append, Control"),
            })
          )
          .optional()
          .describe("ACL rules to set (only for action: update)"),
      },
    },
    async ({ resourceUrl, agentId, action, rules }) => {
      const timerId = `acl-${resourceUrl}`;
      startTimer(timerId);

      logDebug(
        `manage-resource-acl [${action}] for ${resourceUrl}${agentId ? ` [Agent: ${agentId}]` : ""}`,
        "TOOL"
      );

      try {
        const authFetch = await getPodAuthorizedFetchForTool("read", resourceUrl, agentId);

        // Construct ACL URL (typically resource.acl)
        const aclUrl = resourceUrl.endsWith(".acl") ? resourceUrl : `${resourceUrl}.acl`;

        if (action === "get") {
          // Retrieve current ACL
          const resp = await authFetch(aclUrl, {
            headers: { Accept: "text/turtle, application/ld+json" },
          });

          if (!resp.ok) {
            if (resp.status === 404) {
              logWarn(`manage-resource-acl: No ACL found for ${resourceUrl}`, "TOOL");
              endTimer(timerId, "TOOL");
              return {
                content: [{ type: "text", text: `No ACL exists for this resource. Default inheritance may apply.` }],
              };
            }
            logWarn(`manage-resource-acl GET ${resp.status} ${resp.statusText}`, "TOOL");
            endTimer(timerId, "TOOL");
            return {
              content: [
                {
                  type: "text",
                  text: `Failed to retrieve ACL: ${resp.status} ${resp.statusText}. Check permissions.`,
                },
              ],
            };
          }

          const aclContent = await resp.text();
          const duration = endTimer(timerId, "TOOL");
          logInfo(`manage-resource-acl GET SUCCESS (${aclContent.length} bytes) in ${duration}ms`, "TOOL");
          return {
            content: [
              {
                type: "text",
                text: `Current ACL for ${resourceUrl}:\n\n${aclContent}`,
              },
            ],
          };
        } else if (action === "update") {
          // Update ACL with provided rules
          if (!rules || rules.length === 0) {
            logWarn(`manage-resource-acl UPDATE: No rules provided`, "TOOL");
            endTimer(timerId, "TOOL");
            return {
              content: [{ type: "text", text: `Error: No ACL rules provided for update.` }],
            };
          }

          // Build Turtle ACL document
          const aclDoc = buildAclDocument(resourceUrl, rules);

          const resp = await authFetch(aclUrl, {
            method: "PUT",
            headers: { "Content-Type": "text/turtle" },
            body: aclDoc,
          });

          if (!resp.ok) {
            logWarn(`manage-resource-acl UPDATE ${resp.status} ${resp.statusText}`, "TOOL");
            endTimer(timerId, "TOOL");
            return {
              content: [
                {
                  type: "text",
                  text: `Failed to update ACL: ${resp.status} ${resp.statusText}. You may not have Control permission.`,
                },
              ],
            };
          }

          const duration = endTimer(timerId, "TOOL");
          logInfo(`manage-resource-acl UPDATE SUCCESS in ${duration}ms (${rules.length} rules applied)`, "TOOL");
          return {
            content: [
              {
                type: "text",
                text: `ACL updated successfully for ${resourceUrl}. Applied ${rules.length} access control rule(s).`,
              },
            ],
          };
        }

        endTimer(timerId, "TOOL");
        return {
          content: [{ type: "text", text: `Invalid action: ${action}` }],
        };
      } catch (e: any) {
        logError(`manage-resource-acl error: ${e?.message}`, "TOOL", e);
        endTimer(timerId, "TOOL");
        return {
          content: [
            {
              type: "text",
              text: `Connection error: ${e?.message}`,
            },
          ],
        };
      }
    }
  );
}

// Helper function to build Turtle ACL document following Solid ACL standard format
function buildAclDocument(
  resourceUrl: string,
  rules: Array<{
    agent?: string;
    agentGroup?: string;
    isPublic?: boolean;
    modes: string[];
  }>
): string {
  const isFolder = resourceUrl.endsWith("/");
  const modeOrder = ["Control", "Read", "Write", "Append"] as const;

  // Build document with standard Solid Community Server ACL prefixes
  let doc = `@prefix : <#> .\n`;
  doc += `@prefix acl: <http://www.w3.org/ns/auth/acl#> .\n`;
  doc += `@prefix foaf: <http://xmlns.com/foaf/0.1/> .\n`;
  doc += `@prefix pub: <${isFolder ? "./" : "."}> .\n`;
  doc += `\n`;

  // Group all rules by canonical mode combination, e.g. Read, ReadWrite, ControlReadWrite.
  const groupedRules = new Map<
    string,
    {
      modes: string[];
      agents: string[];
      agentGroups: string[];
      hasPublic: boolean;
    }
  >();

  for (const rule of rules) {
    const normalizedModes = modeOrder.filter((mode) => rule.modes.includes(mode));
    if (normalizedModes.length === 0) {
      continue;
    }

    const modeKey = normalizedModes.join("|");
    const existingGroup = groupedRules.get(modeKey) ?? {
      modes: normalizedModes,
      agents: [],
      agentGroups: [],
      hasPublic: false,
    };

    if (rule.agent && !existingGroup.agents.includes(rule.agent)) {
      existingGroup.agents.push(rule.agent);
    }
    if (rule.agentGroup && !existingGroup.agentGroups.includes(rule.agentGroup)) {
      existingGroup.agentGroups.push(rule.agentGroup);
    }
    if (rule.isPublic) {
      existingGroup.hasPublic = true;
    }

    groupedRules.set(modeKey, existingGroup);
  }

  for (const [, group] of groupedRules) {
    const ruleId = `:${group.modes.join("")}`;

    doc += `${ruleId}\n`;
    doc += `    a acl:Authorization ;\n`;
    doc += `    acl:accessTo pub: ;\n`;

    for (const agent of group.agents) {
      doc += `    acl:agent <${agent}> ;\n`;
    }
    for (const agentGroup of group.agentGroups) {
      doc += `    acl:agentGroup <${agentGroup}> ;\n`;
    }
    if (group.hasPublic) {
      doc += `    acl:agentClass foaf:Agent ;\n`;
    }

    // Add default for folder/container inheritance
    doc += `    acl:default pub: ;\n`;

    const modesStr = group.modes.map((m) => `acl:${m}`).join(", ");
    doc += `    acl:mode ${modesStr} .\n`;
    doc += `\n`;
  }

  return doc;
}

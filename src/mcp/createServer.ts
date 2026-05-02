import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerReadSolidFile } from "./tools/readSolidFile.js";
import { registerWriteSolidFile } from "./tools/writeSolidFile.js";
import { registerDeleteSolidFile } from "./tools/deleteSolidFile.js";
import { registerGetSolidProfileName } from "./tools/getSolidProfileName.js";
import { registerManageResourceAcl } from "./tools/manageResourceAcl.js";

export default function createServer() {
  const server = new McpServer({
    name: "solid-mcp-server",
    version: "1.0.0",
  });

  // Register all tools
  registerReadSolidFile(server);
  registerWriteSolidFile(server);
  registerDeleteSolidFile(server);
  registerGetSolidProfileName(server);
  registerManageResourceAcl(server);

  return server;
}

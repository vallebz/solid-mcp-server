import "dotenv/config";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import express from "express";
import cors from "cors";
import { z } from "zod";
import createServer from "./mcp/createServer.js";
import {
  agentRegistry,
  agentSessions,
  describeSessionState,
  ensureAgentSession,
  loginAdminSession,
  validateAgentInput,
  loginWithInrupt,
  setActiveSessionSelection,
  validateActiveSessionSelection,
  unauthorized,
} from "./lib/auth.js";
import {
  log,
  logInfo,
  logWarn,
  logError,
  logRequest,
  logResponse,
  logAuthEvent,
  logSessionEvent,
  logDebug,
  startTimer,
  endTimer,
  logRequestDetailed,
  logResponseDetailed,
} from "./lib/logger.js";

// The MCP server and tools are created in a separate module (src/mcp/createServer.ts)
// to keep this file smaller and focused on HTTP endpoints and session lifecycle.

function getStartupAdminCredentials() {
  return {
    label: process.env.ADMIN_SESSION_LABEL ?? "admin",
    clientId: process.env.ADMIN_SESSION_CLIENT_ID,
    clientSecret: process.env.ADMIN_SESSION_CLIENT_SECRET,
    oidcIssuer: process.env.ADMIN_SESSION_OIDC_ISSUER,
  };
}

async function loginStartupAdminSession() {
  const { label, clientId, clientSecret, oidcIssuer } = getStartupAdminCredentials();

  if (!clientId || !clientSecret || !oidcIssuer) {
    logWarn("No startup admin session credentials configured. Claude defaults to unauthenticated access.", "AUTH");
    return;
  }

  try {
    const result = await loginAdminSession(clientId, clientSecret, oidcIssuer);
    logAuthEvent("Startup admin session", `'${label}' logged in as ${result.webId ?? "unknown WebID"}`, true, "AUTH");
  } catch (error: any) {
    logAuthEvent("Startup admin session", `'${label}' failed to login`, false, "AUTH");
    logError(`Login failed: ${error?.message ?? error}`, "AUTH", error);
  }
}

async function main() {

  // Use a minimal Express server; do NOT call app.use(express.json()) globally
  // because the MCP transport expects the raw request stream for /message.
  const app = express();
  app.use(cors());

  // Middleware to log detailed response information (after JSON parsing)
  app.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    const originalSend = res.send.bind(res);
    const startTime = Date.now();

    res.json = function (body) {
      const duration = Date.now() - startTime;
      const responseBody = JSON.stringify(body, null, 2);
      logResponseDetailed(req.method, req.path, res.statusCode, res.getHeaders() as Record<string, any>, responseBody, duration);
      return originalJson(body);
    };

    res.send = function (body) {
      const duration = Date.now() - startTime;
      const responseBody = typeof body === "string" ? body : JSON.stringify(body, null, 2);
      logResponseDetailed(req.method, req.path, res.statusCode, res.getHeaders() as Record<string, any>, responseBody, duration);
      return originalSend(body);
    };

    next();
  });

  const adminToken = process.env.MCP_ADMIN_TOKEN;

  await loginStartupAdminSession();

  app.get("/.well-known/oauth-protected-resource", (req, res) => {
    const serverBase = `${req.protocol}://${req.get("host")}`;
    res.json({
      resource: serverBase,
      authorization_servers: [],
      bearer_methods_supported: ["header"],
    });
  });

  app.use("/admin", express.json());

  app.post("/admin/login", async (req, res) => {
    logRequest("POST", "/admin/login", "HTTP");
    logRequestDetailed("POST", "/admin/login", req.headers as Record<string, any>, req.body);
    
    if (!adminToken || req.header("x-admin-token") !== adminToken) {
      logWarn("Unauthorized login attempt (invalid admin token)", "AUTH");
      unauthorized(res, "admin token missing or invalid");
      return;
    }

    const schema = z.object({
      clientId: z.string().min(1),
      clientSecret: z.string().min(1),
      oidcIssuer: z.string().url(),
      agentId: z.string().optional(),
    });

    try {
      const { clientId, clientSecret, oidcIssuer, agentId } = schema.parse(req.body);
      
      if (agentId && !agentRegistry.has(agentId)) {
        logWarn(`Login request for unregistered agent '${agentId}'`, "AUTH");
        res.status(400).json({ ok: false, error: `Agent '${agentId}' not found in registry. Register agent first via POST /admin/agents.` });
        return;
      }

      if (agentId) {
        const agent = agentRegistry.get(agentId);
        if (agent) {
          ensureAgentSession(agent);
          logDebug(`Created session for agent '${agentId}'`, "AUTH");
        }
      }

      const targetType = agentId ? `agent '${agentId}'` : "admin/unauthenticated session";
      logAuthEvent("Login attempt", `Starting Inrupt login for ${targetType} via ${oidcIssuer}`, true, "AUTH");
      
      const result = agentId
        ? await loginWithInrupt(clientId, clientSecret, oidcIssuer, agentId)
        : await loginAdminSession(clientId, clientSecret, oidcIssuer);
      logAuthEvent("Login success", `${agentId ? agentId : "admin"} logged in as ${result.webId ?? "unknown"}`, true, "AUTH");
      
      logResponse("POST", "/admin/login", 200, undefined, "HTTP");
      res.status(200).json({
        ok: true,
        isLoggedIn: result.isLoggedIn,
        webId: result.webId,
        agentId: agentId ?? undefined,
      });
    } catch (e: any) {
      logError(`Login validation error: ${e.message}`, "AUTH", e);
      logResponse("POST", "/admin/login", 400, undefined, "HTTP");
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  app.get("/admin/session", (req, res) => {
    logRequest("GET", "/admin/session", "HTTP");
    
    if (!adminToken || req.header("x-admin-token") !== adminToken) {
      logWarn("Unauthorized session query (invalid admin token)", "AUTH");
      unauthorized(res, "admin token missing or invalid");
      return;
    }

    const state = describeSessionState();
    logDebug(`Current active session: ${state.activeSession.scope}${state.activeSession.agentId ? ` (${state.activeSession.agentId})` : ""}`, "SESSION");
    logResponse("GET", "/admin/session", 200, undefined, "HTTP");
    res.json(state);
  });

  app.get("/admin/session/active", (req, res) => {
    logRequest("GET", "/admin/session/active", "HTTP");
    
    if (!adminToken || req.header("x-admin-token") !== adminToken) {
      logWarn("Unauthorized active session query (invalid admin token)", "AUTH");
      unauthorized(res, "admin token missing or invalid");
      return;
    }

    const state = describeSessionState();
    logDebug(`Returning active session: ${state.activeSession.scope}`, "SESSION");
    logResponse("GET", "/admin/session/active", 200, undefined, "HTTP");
    res.json({
      ok: true,
      activeSession: state.activeSession,
    });
  });

  app.post("/admin/session/active", (req, res) => {
    logRequest("POST", "/admin/session/active", "HTTP");
    logRequestDetailed("POST", "/admin/session/active", req.headers as Record<string, any>, req.body);
    
    if (!adminToken || req.header("x-admin-token") !== adminToken) {
      logWarn("Unauthorized session switch (invalid admin token)", "AUTH");
      unauthorized(res, "admin token missing or invalid");
      return;
    }

    try {
      const selection = validateActiveSessionSelection(req.body);
      logDebug(`Session switch request: ${selection.scope}${selection.agentId ? ` (${selection.agentId})` : ""}`, "SESSION");
      
      if (selection.scope === "agent") {
        const agentSession = selection.agentId ? agentSessions.get(selection.agentId) : undefined;
        if (!agentSession) {
          logWarn(`Session switch failed: agent '${selection.agentId}' not logged in`, "AUTH");
          logResponse("POST", "/admin/session/active", 400, undefined, "HTTP");
          res.status(400).json({ ok: false, error: `Agent session '${selection.agentId}' is not available. Log it in first via /admin/login.` });
          return;
        }
      }

      setActiveSessionSelection(selection);
      logSessionEvent("Switched", `${selection.scope}${selection.agentId ? ` (${selection.agentId})` : ""}, now active for Claude`);

      logResponse("POST", "/admin/session/active", 200, undefined, "HTTP");
      res.json({
        ok: true,
        activeSession: describeSessionState().activeSession,
      });
    } catch (error: any) {
      logError(`Session switch validation error: ${error.message}`, "AUTH", error);
      logResponse("POST", "/admin/session/active", 400, undefined, "HTTP");
      res.status(400).json({ ok: false, error: error.message });
    }
  });

  app.post("/admin/agents", (req, res) => {
    logRequest("POST", "/admin/agents", "HTTP");
    logRequestDetailed("POST", "/admin/agents", req.headers as Record<string, any>, req.body);
    
    if (!adminToken || req.header("x-admin-token") !== adminToken) {
      logWarn("Unauthorized agent registration (invalid admin token)", "AUTH");
      unauthorized(res, "admin token missing or invalid");
      return;
    }
    
    try {
      const agent = validateAgentInput(req.body);
      const isUpdate = agentRegistry.has(agent.id);
      agentRegistry.set(agent.id, agent);
      ensureAgentSession(agent);
      
      if (isUpdate) {
        logDebug(`Agent updated: ${agent.id} (${agent.webId})`, "AGENT");
      } else {
        logInfo(`New agent registered: ${agent.id} (${agent.webId})`, "AGENT");
      }
      
      logResponse("POST", "/admin/agents", 200, undefined, "HTTP");
      res.status(200).json({ ok: true, agentId: agent.id });
    } catch (e: any) {
      logError(`Agent validation error: ${e.message}`, "AGENT", e);
      logResponse("POST", "/admin/agents", 400, undefined, "HTTP");
      res.status(400).json({ ok: false, error: e.message });
    }
  });
  
  // IMPORTANT: Do NOT call app.use(express.json()) globally here.
  // It would consume the raw request stream and break transport.handlePostMessage.
  
  const transports = new Map<string, SSEServerTransport>();
  const sessionServers = new Map<string, McpServer>();

  app.get("/sse", async (req, res) => {
    const startTime = Date.now();
    logRequest("GET", "/sse", "MCP");
    logRequestDetailed("GET", "/sse", req.headers as Record<string, any>, "(SSE stream)");
    
    // Prevent proxies from buffering the SSE stream
    res.setHeader("X-Accel-Buffering", "no");

    const transport = new SSEServerTransport("/message", res);
    const connectionServer = createServer();

    const originalSend = transport.send.bind(transport);
    transport.send = async (message) => {
      const messageStr = JSON.stringify(message);
      logDebug(`[${transport.sessionId}] OUT: ${messageStr.substring(0, 150)}`, "MCP");
      // Log full message to file
      logRequestDetailed(`MCP_OUT[${transport.sessionId}]`, "/sse", {}, messageStr);
      return originalSend(message);
    };

    connectionServer.connect(transport).catch((err) => {
      logError(`MCP server connection error: ${err?.message}`, "MCP", err);
    });
    
    transports.set(transport.sessionId, transport);
    sessionServers.set(transport.sessionId, connectionServer);
    logSessionEvent("Created", transport.sessionId, "SSE connection established", "MCP");

    // Clean up when the HTTP connection closes
    res.on("close", () => {
      const duration = endTimer(`sse-${transport.sessionId}`, "MCP");
      logSessionEvent("Closed", transport.sessionId, `connection terminated after ${duration}ms`, "MCP");
      transports.delete(transport.sessionId);
      sessionServers.delete(transport.sessionId);
    });
    
    startTimer(`sse-${transport.sessionId}`);
  });

  app.post("/message", async (req, res) => {
    const sessionId = req.query.sessionId;
    logRequest("POST", `/message?sessionId=${sessionId}`, "MCP");
    
    if (!sessionId || typeof sessionId !== "string") {
      logWarn("POST /message received without session ID", "MCP");
      res.status(400).send("Session ID missing");
      return;
    }

    const transport = transports.get(sessionId);
    if (!transport) {
      logWarn(`POST /message: No transport session found for ID = ${sessionId}`, "MCP");
      logResponse("POST", `/message?sessionId=${sessionId}`, 404, undefined, "MCP");
      res.status(404).send("Session not found");
      return;
    }

    try {
      // IMPORTANT: This handler expects the raw request stream; do not use express.json() globally.
      startTimer(`message-${sessionId}`);
      await transport.handlePostMessage(req, res);
      const duration = endTimer(`message-${sessionId}`, "MCP");
      logDebug(`Message handling completed for session ${sessionId} in ${duration}ms`, "MCP");
      logResponse("POST", `/message?sessionId=${sessionId}`, 200, duration, "MCP");
    } catch (e: any) {
      logError(`POST /message handler error: ${e?.message || e}`, "MCP", e);
      logResponse("POST", `/message?sessionId=${sessionId}`, 500, undefined, "MCP");
    }
  });

  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    logInfo(`Server started and listening on http://0.0.0.0:${PORT}/sse`, "STARTUP");
    logInfo(`Waiting for Claude Desktop connections...`, "STARTUP");
    console.error(`\n\n[SERVER] Solid MCP Server ready`);
    console.error(`[SERVER] Use this MCP-Server URL in Postman: http://0.0.0.0:${PORT}/sse and apply HTTPS tunnel for Claude Desktop (e.g. via ngrok)`);
    console.error(`[SERVER] Admin token: ${adminToken ? "Configured" : "⚠️  MISSING - Set MCP_ADMIN_TOKEN"}\n\n`);
  });
  
  httpServer.on("error", (e: any) => {
    logError(`Failed to start web server on port ${PORT}: ${e?.message}`, "STARTUP", e);
    console.error(`\n🚨 ERROR: Could not start web server on port ${PORT}!`);
    console.error(`Probably another process is using the port. Run 'killall node' in the terminal.`);
    process.exit(1);
  });
}
main().catch((err) => {
  logError(`Critical error during startup: ${err?.message || err}`, "STARTUP", err instanceof Error ? err : undefined);
  process.exit(1);
});

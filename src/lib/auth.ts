import { z } from "zod";
import { Session } from "@inrupt/solid-client-authn-node";
import { createHash } from "node:crypto";
import { logDebug, logInfo, logError, logAuthEvent, logWarn } from "../lib/logger.js";

export type ToolAction = "read" | "write" | "delete";

export type SessionScope = "admin" | "agent" | "unauthenticated";

export interface ActiveSessionSelection {
  scope: SessionScope;
  agentId?: string;
}

export interface AgentDefinition {
  id: string;
  webId: string;
  subject?: string;
  staticTokenHash?: string;
  active: boolean;
}

export interface AgentSession {
  agent: AgentDefinition;
  session: Session;
}

export const agentRegistry = new Map<string, AgentDefinition>();
export const agentSessions = new Map<string, AgentSession>();
export const adminSession = new Session();
export const unauthenticatedSession = new Session();
export let activeAgentId: string | undefined;
export let activeSessionSelection: ActiveSessionSelection = {
  scope: "admin",
};

export function ensureAgentSession(agent: AgentDefinition) {
  const existingSession = agentSessions.get(agent.id);
  if (existingSession) {
    return existingSession;
  }

  const createdSession: AgentSession = {
    agent,
    session: new Session(),
  };
  agentSessions.set(agent.id, createdSession);
  return createdSession;
}

export function setActiveSessionSelection(selection: ActiveSessionSelection) {
  activeSessionSelection = selection;
  activeAgentId = selection.scope === "agent" ? selection.agentId : undefined;
}

export function getSessionLabel(selection: ActiveSessionSelection = activeSessionSelection) {
  if (selection.scope === "agent") {
    return selection.agentId ? `agent:${selection.agentId}` : "agent:unassigned";
  }

  return selection.scope;
}

function getLoggedInSessionFetch(sessionInstance: Session) {
  return sessionInstance.info.isLoggedIn ? sessionInstance.fetch : undefined;
}

function resolveSessionFetchBySelection(selection: ActiveSessionSelection) {
  if (selection.scope === "admin") {
    return getLoggedInSessionFetch(adminSession);
  }

  if (selection.scope === "unauthenticated") {
    return getLoggedInSessionFetch(unauthenticatedSession);
  }

  if (selection.scope === "agent" && selection.agentId) {
    const agentSession = agentSessions.get(selection.agentId);
    if (agentSession) {
      return getLoggedInSessionFetch(agentSession.session);
    }
  }

  return undefined;
}

export function sha256(input: string) {
  return createHash("sha256").update(input).digest("hex");
}

export async function getAuthFetchForTool(agentId?: string) {
  if (agentId) {
    const agentSession = agentSessions.get(agentId);
    if (agentSession && agentSession.session.info.isLoggedIn) {
      return agentSession.session.fetch;
    }
  }

  const selectedFetch = resolveSessionFetchBySelection(activeSessionSelection);
  if (selectedFetch) {
    return selectedFetch;
  }

  return fetch;
}

export function unauthorized(res: any, reason: string) {
  res.status(401).send(`Unauthorized: ${reason}`);
}

export async function getPodAuthorizedFetchForTool(action: ToolAction, resourceUrl: string, agentId?: string) {
  const authFetch = await getAuthFetchForTool(agentId);
  const selectedLabel = getSessionLabel();

  // Pod handles ACL evaluation itself. We only ensure an authenticated fetch is used.
  logDebug(`${action.toUpperCase()} on ${resourceUrl} [session: ${selectedLabel}${agentId ? `, agent: ${agentId}` : ""}]`, "AUTH");

  return authFetch;
}

export async function loginWithInrupt(clientId: string, clientSecret: string, oidcIssuer: string, agentId?: string) {
  const targetSession = agentId ? ensureAgentSession(agentRegistry.get(agentId) as AgentDefinition).session : unauthenticatedSession;

  if (targetSession.info.isLoggedIn) {
    try {
      await targetSession.logout();
      logDebug(`Logged out previous session${agentId ? ` for '${agentId}'` : ""}`, "AUTH");
    } catch {
      // ignore
    }
  }

  logDebug(`Attempting login with issuer ${oidcIssuer}${agentId ? ` for agent '${agentId}'` : ""}`, "AUTH");
  
  try {
    await targetSession.login({
      clientId,
      clientSecret,
      oidcIssuer,
      clientName: "Solid MCP Server",
    });
    
    if (agentId) {
      const agent = agentRegistry.get(agentId);
      if (agent) {
        agentSessions.set(agentId, {
          agent,
          session: targetSession,
        });
        activeAgentId = agentId;
        logAuthEvent("Created session", `agent '${agentId}' (${agent.webId})`, true, "AUTH");
      }
    } else {
      logAuthEvent("Created session", `unauthenticated (${targetSession.info.webId ?? "anonymous"})`, true, "AUTH");
    }
  } catch (err) {
    logError(`Login failed: ${err instanceof Error ? err.message : String(err)}`, "AUTH", err instanceof Error ? err : undefined);
    throw err;
  }

  return {
    isLoggedIn: targetSession.info.isLoggedIn,
    webId: targetSession.info.webId,
    agentId: agentId ?? undefined,
  };
}

export async function loginAdminSession(clientId: string, clientSecret: string, oidcIssuer: string) {
  if (adminSession.info.isLoggedIn) {
    try {
      await adminSession.logout();
      logDebug("Logged out previous admin session", "AUTH");
    } catch {
      // ignore
    }
  }

  logDebug(`Attempting admin session login with issuer ${oidcIssuer}`, "AUTH");
  
  try {
    await adminSession.login({
      clientId,
      clientSecret,
      oidcIssuer,
      clientName: "Solid MCP Server Admin Session",
    });

    setActiveSessionSelection({ scope: "admin" });
    logAuthEvent("Admin session created", adminSession.info.webId ?? "anonymous", true, "AUTH");
  } catch (err) {
    logError(`Admin session login failed: ${err instanceof Error ? err.message : String(err)}`, "AUTH", err instanceof Error ? err : undefined);
    throw err;
  }

  return {
    isLoggedIn: adminSession.info.isLoggedIn,
    webId: adminSession.info.webId,
  };
}

export function describeSessionState() {
  const agentSessionsInfo = Array.from(agentSessions.values()).map((as) => ({
    agentId: as.agent.id,
    webId: as.agent.webId,
    isLoggedIn: as.session.info.isLoggedIn,
  }));

  return {
    activeSession: activeSessionSelection,
    availableSessions: {
      admin: {
        isLoggedIn: adminSession.info.isLoggedIn,
        webId: adminSession.info.webId ?? null,
      },
      unauthenticated: {
        isLoggedIn: unauthenticatedSession.info.isLoggedIn,
        webId: unauthenticatedSession.info.webId ?? null,
      },
      agents: agentSessionsInfo,
    },
  };
}

export function validateActiveSessionSelection(input: unknown): ActiveSessionSelection {
  const schema = z.object({
    scope: z.enum(["admin", "agent", "unauthenticated"]),
    agentId: z.string().optional(),
  });

  const parsed = schema.parse(input);
  if (parsed.scope === "agent" && !parsed.agentId) {
    throw new Error("agentId is required when scope is 'agent'");
  }

  return {
    scope: parsed.scope,
    agentId: parsed.agentId,
  };
}

export function validateAgentInput(input: unknown): AgentDefinition {
  const schema = z.object({
    id: z.string().min(1),
    webId: z.string().url(),
    subject: z.string().optional(),
    staticToken: z.string().optional(),
    active: z.boolean().default(true),
  });
  const parsed = schema.parse(input);
  return {
    id: parsed.id,
    webId: parsed.webId,
    subject: parsed.subject,
    staticTokenHash: parsed.staticToken ? sha256(parsed.staticToken) : undefined,
    active: parsed.active,
  };
}

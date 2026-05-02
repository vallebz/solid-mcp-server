import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const LOG_FILE = path.join(__dirname, "..", "mcp-server.log");

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR";

// ANSI color codes for terminal output
const COLOR_RESET = "\x1b[0m";
const COLOR_GRAY = "\x1b[90m";
const COLOR_BLUE = "\x1b[94m";
const COLOR_GREEN = "\x1b[92m";
const COLOR_YELLOW = "\x1b[93m";
const COLOR_RED = "\x1b[91m";

function getColorForLevel(level: LogLevel): string {
  switch (level) {
    case "DEBUG":
      return COLOR_GRAY;
    case "INFO":
      return COLOR_BLUE;
    case "WARN":
      return COLOR_YELLOW;
    case "ERROR":
      return COLOR_RED;
  }
}

function formatMessage(timestamp: string, level: LogLevel, category: string, message: string, color: string): string {
  const levelStr = level.padEnd(5);
  return `${color}[${timestamp}] [${levelStr}] [${category.padEnd(10)}] ${message}${COLOR_RESET}`;
}

function writeToLogFile(message: string) {
  try {
    fs.appendFileSync(LOG_FILE, message + "\n");
  } catch (e) {
    console.error("Error writing log:", e);
  }
}

export function log(message: string, level: LogLevel = "INFO", category: string = "APP") {
  const timestamp = new Date().toISOString();
  const color = getColorForLevel(level);
  const formattedMessage = formatMessage(timestamp, level, category, message, color);

  // Write to log file (without colors)
  const logFileMessage = `[${timestamp}] [${level.padEnd(5)}] [${category.padEnd(10)}] ${message}`;
  writeToLogFile(logFileMessage);

  // Write to stderr with colors for console visibility
  console.error(formattedMessage);
}

// Convenience functions for different log levels
export function logDebug(message: string, category: string = "DEBUG") {
  log(message, "DEBUG", category);
}

export function logInfo(message: string, category: string = "INFO") {
  log(message, "INFO", category);
}

export function logWarn(message: string, category: string = "WARN") {
  log(message, "WARN", category);
}

export function logError(message: string, category: string = "ERROR", error?: Error) {
  log(message, "ERROR", category);
  if (error) {
    const errorDetails = `${error.message}${error.stack ? "\n" + error.stack : ""}`;
    const errorLines = errorDetails.split("\n");
    errorLines.forEach((line) => {
      if (line) log(`  ${line}`, "ERROR", category);
    });
  }
}

// Detailed request/response logging (file only, no console output)
export function logRequestDetailed(method: string, path: string, headers?: Record<string, any>, body?: any) {
  const timestamp = new Date().toISOString();
  const bodyStr = body ? (typeof body === "string" ? body : JSON.stringify(body, null, 2)) : "(no body)";
  const headerStr = headers ? JSON.stringify(headers, null, 2) : "(no headers)";
  
  writeToLogFile("");
  writeToLogFile(`════════════════════════════════════════════════════════`);
  writeToLogFile(`[${timestamp}] [REQ] REQUEST: ${method.toUpperCase()} ${path}`);
  writeToLogFile(`────────────────────────────────────────────────────────`);
  writeToLogFile(`Headers:\n${headerStr}`);
  writeToLogFile(`Body:\n${bodyStr}`);
  writeToLogFile(`════════════════════════════════════════════════════════`);
  writeToLogFile("");
}

export function logResponseDetailed(method: string, path: string, statusCode: number, headers?: Record<string, any>, body?: any, duration?: number) {
  const timestamp = new Date().toISOString();
  const bodyStr = body ? (typeof body === "string" ? body : JSON.stringify(body, null, 2)) : "(no body)";
  const headerStr = headers ? JSON.stringify(headers, null, 2) : "(no headers)";
  const durationStr = duration !== undefined ? ` (${duration}ms)` : "";
  
  writeToLogFile("");
  writeToLogFile(`════════════════════════════════════════════════════════`);
  writeToLogFile(`[${timestamp}] [RES] RESPONSE: ${method.toUpperCase()} ${path} → ${statusCode}${durationStr}`);
  writeToLogFile(`────────────────────────────────────────────────────────`);
  writeToLogFile(`Headers:\n${headerStr}`);
  writeToLogFile(`Body:\n${bodyStr}`);
  writeToLogFile(`════════════════════════════════════════════════════════`);
  writeToLogFile("");
}

// Performance tracking
const performanceMarks = new Map<string, number>();

export function startTimer(markName: string) {
  performanceMarks.set(markName, Date.now());
}

export function endTimer(markName: string, category: string = "PERF") {
  const startTime = performanceMarks.get(markName);
  if (!startTime) {
    logWarn(`Timer '${markName}' was never started`, category);
    return 0;
  }
  const duration = Date.now() - startTime;
  performanceMarks.delete(markName);
  log(`[${markName}] completed in ${duration}ms`, "INFO", category);
  return duration;
}

// Request logging helper (console only)
export function logRequest(method: string, path: string, category: string = "HTTP") {
  log(`${method.toUpperCase().padEnd(6)} ${path}`, "INFO", category);
}

export function logResponse(method: string, path: string, statusCode: number, duration?: number, category: string = "HTTP") {
  const statusColor = statusCode >= 400 ? COLOR_RED : statusCode >= 300 ? COLOR_YELLOW : COLOR_GREEN;
  const durationStr = duration ? ` (${duration}ms)` : "";
  log(`${method.toUpperCase().padEnd(6)} ${path} → ${statusColor}${statusCode}${COLOR_RESET}${durationStr}`, "INFO", category);
}

// Session event logging
export function logSessionEvent(eventType: string, sessionId: string, details?: string, category: string = "SESSION") {
  const detailsStr = details ? ` | ${details}` : "";
  log(`${eventType} session ${sessionId}${detailsStr}`, "INFO", category);
}

// Tool execution logging
export function logToolCall(toolName: string, params: Record<string, any>, category: string = "TOOL") {
  const paramStr = JSON.stringify(params).substring(0, 200);
  log(`Calling ${toolName} with ${paramStr}`, "INFO", category);
}

export function logToolResult(toolName: string, duration: number, success: boolean, category: string = "TOOL") {
  const status = success ? "SUCCESS" : "FAILED";
  log(`${toolName} completed (${status}) in ${duration}ms`, success ? "INFO" : "WARN", category);
}

// Auth event logging
export function logAuthEvent(eventType: string, details: string, success: boolean = true, category: string = "AUTH") {
  log(`${eventType} | ${details}`, success ? "INFO" : "WARN", category);
}

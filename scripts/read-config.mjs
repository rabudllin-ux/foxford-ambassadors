import { readFileSync } from "node:fs";
import ts from "typescript";

export function readConfig(path) {
  const parsed = ts.parseConfigFileTextToJson(String(path), readFileSync(path, "utf8"));
  if (parsed.error)
    throw new Error(ts.flattenDiagnosticMessageText(parsed.error.messageText, "\n"));
  return parsed.config;
}

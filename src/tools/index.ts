import { z } from "zod";
import type { ToolDef } from "./types.js";
import { getProgress, getRoadmap, listSessions, listStudents, searchFaqsTool } from "./read-tools.js";
import { escalateToCoach, logFeedback, rescheduleSession } from "./action-tools.js";

/** Order here is the order shown in GET /tools. */
export const TOOLS: readonly ToolDef<any>[] = [
  listStudents,
  getRoadmap,
  listSessions,
  getProgress,
  searchFaqsTool,
  rescheduleSession,
  escalateToCoach,
  logFeedback,
];

const byName = new Map(TOOLS.map((t) => [t.name, t]));
export const findTool = (name: string): ToolDef<any> | undefined => byName.get(name);

/**
 * The published description of every tool, generated from the very schema that validates
 * requests, so what the model is told and what the server accepts cannot drift apart.
 * Both `input_schema` and `parameters` are given: the two common function-calling conventions.
 */
export function describeTools() {
  return TOOLS.map((t) => {
    const schema = z.toJSONSchema(t.schema, { io: "input" }) as Record<string, unknown>;
    delete schema.$schema;
    schema.required = t.required;
    return { name: t.name, description: t.description, input_schema: schema, parameters: schema };
  });
}

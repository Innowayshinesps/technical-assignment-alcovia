import type { z } from "zod";
import type { Store } from "../data/store.js";
import type { Caller } from "../domain/types.js";

export interface ToolContext {
  store: Store;
  caller: Caller;
}

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  /** Written for the model that reads GET /tools. */
  description: string;
  schema: S;
  /** Arguments to mark `required` in the published JSON schema (see requireStudent for why zod allows them to be absent). */
  required: string[];
  /** Handlers are synchronous on purpose: check-then-write happens in one tick, so actions are atomic. */
  handler: (ctx: ToolContext, args: z.infer<S>) => unknown;
}

export const defineTool = <S extends z.ZodType>(def: ToolDef<S>): ToolDef<S> => def;

import { and, desc, eq } from "drizzle-orm";
import { db, type Tx } from "../db/client.js";
import { promptVersions } from "../db/schema/index.js";
import type { PromptRef } from "./aiClient.js";

export type PromptName = "question_generation" | "answer_evaluation" | "report_synthesis";

/** Active prompt for a family; an explicit override (Interviewer QA) wins only if it belongs to that family. */
export async function activePrompt(name: PromptName, overrideId?: number | null, tx?: Tx): Promise<PromptRef> {
  const d = tx ?? db();
  if (overrideId != null) {
    const [ov] = await d.select().from(promptVersions).where(eq(promptVersions.id, overrideId)).limit(1);
    if (ov && ov.name === name) return { version: ov.version, system_prompt: ov.systemPrompt };
  }
  const [pv] = await d
    .select()
    .from(promptVersions)
    .where(and(eq(promptVersions.name, name), eq(promptVersions.isActive, true)))
    .orderBy(desc(promptVersions.id))
    .limit(1);
  return pv ? { version: pv.version, system_prompt: pv.systemPrompt } : { version: "v2.0", system_prompt: null };
}

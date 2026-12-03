import { integer, timestamp } from "drizzle-orm/pg-core";

/** Identity PK. "by default" (not "always") so the one-off SQLite import can keep original ids. */
export const id = () => integer("id").primaryKey().generatedByDefaultAsIdentity();
export const createdAt = () => timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();
export const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
export const tsNullable = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

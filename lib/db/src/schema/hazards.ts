import { pgTable, text, real, integer, timestamp } from "drizzle-orm/pg-core";

export const hazardsTable = pgTable("hazards", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  lat: real("lat").notNull(),
  lon: real("lon").notNull(),
  note: text("note"),
  reports: integer("reports").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  lastConfirmedAt: timestamp("last_confirmed_at", { withTimezone: true }),
});

export type HazardRow = typeof hazardsTable.$inferSelect;

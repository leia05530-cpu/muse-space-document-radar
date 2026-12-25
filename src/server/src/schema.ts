import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// One tracked document / contract. Deliberately NO document-number column:
// this radar only knows what it is, where it lives, and when it expires.
export const documents = sqliteTable("documents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  category: text("category", {
    enum: ["证件", "合同", "保单", "执照", "会员订阅", "车辆", "其他"],
  })
    .notNull()
    .default("证件"),
  owner: text("owner").notNull().default(""),
  expiryDate: text("expiry_date").notNull(), // YYYY-MM-DD
  issueDate: text("issue_date"), // YYYY-MM-DD, optional
  location: text("location").notNull().default(""),
  remindDays: integer("remind_days").notNull().default(30),
  costNote: text("cost_note").notNull().default(""),
  notes: text("notes").notNull().default(""),
  archived: integer("archived").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Renewal history: each time a document is renewed, the old expiry is kept.
export const renewals = sqliteTable("renewals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  documentId: integer("document_id").notNull(),
  oldExpiry: text("old_expiry").notNull(),
  newExpiry: text("new_expiry").notNull(),
  note: text("note").notNull().default(""),
  renewedAt: integer("renewed_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

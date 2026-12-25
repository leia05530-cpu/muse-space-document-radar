import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { asc, desc, eq } from "drizzle-orm";
import * as schema from "./schema";

const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式应为年-月-日");

const categoryEnum = z.enum(["证件", "合同", "保单", "执照", "会员订阅", "车辆", "其他"]);

const documentShape = z.object({
  id: z.number(),
  name: z.string(),
  category: categoryEnum,
  owner: z.string(),
  expiryDate: z.string(),
  issueDate: z.string().nullable(),
  location: z.string(),
  remindDays: z.number(),
  costNote: z.string(),
  notes: z.string(),
  archived: z.boolean(),
  renewalCount: z.number(),
  lastRenewedAt: z.string().nullable(),
});

const docInput = {
  name: z.string().trim().min(1, "请填写名称").max(60),
  category: categoryEnum,
  owner: z.string().trim().max(30).default(""),
  expiryDate: dateStr,
  issueDate: dateStr.nullable().default(null),
  location: z.string().trim().max(80).default(""),
  remindDays: z.number().int().min(0).max(365).default(30),
  costNote: z.string().trim().max(60).default(""),
  notes: z.string().trim().max(500).default(""),
};

export const Actions = {
  listDocuments: defineAction({
    description: "列出全部证件与合同（含已归档），按到期日从近到远排序，并附续办次数。",
    request: z.object({}),
    response: z.object({ documents: z.array(documentShape) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.documents)
        .orderBy(asc(schema.documents.expiryDate), asc(schema.documents.id));
      const logs = await db
        .select()
        .from(schema.renewals)
        .orderBy(desc(schema.renewals.id));
      return {
        documents: rows.map((row) => {
          const mine = logs.filter((l) => l.documentId === row.id);
          return {
            id: row.id,
            name: row.name,
            category: row.category,
            owner: row.owner,
            expiryDate: row.expiryDate,
            issueDate: row.issueDate,
            location: row.location,
            remindDays: row.remindDays,
            costNote: row.costNote,
            notes: row.notes,
            archived: row.archived === 1,
            renewalCount: mine.length,
            lastRenewedAt: mine[0]?.renewedAt.toISOString() ?? null,
          };
        }),
      };
    },
  }),

  createDocument: defineAction({
    description: "新增一份证件或合同的到期追踪（不记录证件号码）。",
    request: z.object(docInput),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.documents)
        .values({ ...args, updatedAt: new Date() })
        .returning({ id: schema.documents.id });
      if (!inserted) throw new Error("保存失败，请重试");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  updateDocument: defineAction({
    description: "修改一份证件或合同的名称、到期日、存放位置等信息。",
    request: z.object({ id: z.number().int().positive(), ...docInput }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const { id, ...fields } = args;
      await db
        .update(schema.documents)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(schema.documents.id, id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  renewDocument: defineAction({
    description: "记录一次续办：把到期日更新为新日期，并保留旧到期日的续办历史。",
    request: z.object({
      id: z.number().int().positive(),
      newExpiryDate: dateStr,
      note: z.string().trim().max(200).default(""),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.documents)
        .where(eq(schema.documents.id, args.id))
        .limit(1);
      if (!row) throw new Error("找不到这份证件，可能已被删除");
      await db.batch([
        db.insert(schema.renewals).values({
          documentId: row.id,
          oldExpiry: row.expiryDate,
          newExpiry: args.newExpiryDate,
          note: args.note,
        }),
        db
          .update(schema.documents)
          .set({ expiryDate: args.newExpiryDate, archived: 0, updatedAt: new Date() })
          .where(eq(schema.documents.id, row.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setArchived: defineAction({
    description: "归档或恢复一份证件；归档后不再出现在雷达与倒计时里。",
    request: z.object({
      id: z.number().int().positive(),
      archived: z.boolean(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.documents)
        .set({ archived: args.archived ? 1 : 0, updatedAt: new Date() })
        .where(eq(schema.documents.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteDocument: defineAction({
    description: "彻底删除一份证件及其续办历史。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.renewals).where(eq(schema.renewals.documentId, args.id)),
        db.delete(schema.documents).where(eq(schema.documents.id, args.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listRenewals: defineAction({
    description: "查看某份证件的续办历史记录。",
    request: z.object({ documentId: z.number().int().positive() }),
    response: z.object({
      renewals: z.array(
        z.object({
          id: z.number(),
          oldExpiry: z.string(),
          newExpiry: z.string(),
          note: z.string(),
          renewedAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.renewals)
        .where(eq(schema.renewals.documentId, args.documentId))
        .orderBy(desc(schema.renewals.id));
      return {
        renewals: rows.map((r) => ({
          id: r.id,
          oldExpiry: r.oldExpiry,
          newExpiry: r.newExpiry,
          note: r.note,
          renewedAt: r.renewedAt.toISOString(),
        })),
      };
    },
  }),
} satisfies ActionsModule;

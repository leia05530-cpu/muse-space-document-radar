import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type Doc = ApiResponse<typeof api, "listDocuments">["documents"][number];
type Category = Doc["category"];
const CATEGORIES: Category[] = ["证件", "合同", "保单", "执照", "会员订阅", "车辆", "其他"];

const PRESETS: { name: string; category: Category; remindDays: number }[] = [
  { name: "身份证", category: "证件", remindDays: 90 },
  { name: "护照", category: "证件", remindDays: 180 },
  { name: "驾驶证", category: "证件", remindDays: 90 },
  { name: "港澳通行证", category: "证件", remindDays: 90 },
  { name: "行驶证", category: "车辆", remindDays: 30 },
  { name: "车辆年检", category: "车辆", remindDays: 30 },
  { name: "营业执照", category: "执照", remindDays: 60 },
  { name: "租房合同", category: "合同", remindDays: 60 },
  { name: "车险保单", category: "保单", remindDays: 30 },
  { name: "健康险保单", category: "保单", remindDays: 30 },
  { name: "域名续费", category: "会员订阅", remindDays: 30 },
  { name: "健身卡", category: "会员订阅", remindDays: 14 },
];

/* ---------- date helpers ---------- */
function parseDate(s: string): Date {
  return new Date(`${s}T00:00:00`);
}
function todayStart(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
function daysLeft(expiry: string): number {
  return Math.round((parseDate(expiry).getTime() - todayStart().getTime()) / 86400000);
}
function toDateStr(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function fmtDate(s: string): string {
  const d = parseDate(s);
  const week = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][d.getDay()] ?? "";
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${week}`;
}
function addMonths(s: string, months: number): string {
  const d = parseDate(s);
  d.setMonth(d.getMonth() + months);
  return toDateStr(d);
}
function countdownLabel(days: number): string {
  if (days < 0) return `已过期 ${-days} 天`;
  if (days === 0) return "今天到期";
  if (days <= 365) return `还剩 ${days} 天`;
  const years = Math.floor(days / 365);
  const rest = Math.round((days - years * 365) / 30);
  return rest > 0 ? `还剩约 ${years} 年 ${rest} 个月` : `还剩约 ${years} 年`;
}

type BucketKey = "expired" | "critical" | "warn" | "watch" | "safe";
const BUCKETS: Record<BucketKey, { label: string; color: string }> = {
  expired: { label: "已过期", color: "#e05252" },
  critical: { label: "30 天内到期", color: "#f26161" },
  warn: { label: "31–90 天", color: "#f5b544" },
  watch: { label: "91–180 天", color: "#7dd3fc" },
  safe: { label: "180 天以上", color: "#34d399" },
};
const BUCKET_ORDER: BucketKey[] = ["expired", "critical", "warn", "watch", "safe"];
function bucketOf(days: number): BucketKey {
  if (days < 0) return "expired";
  if (days <= 30) return "critical";
  if (days <= 90) return "warn";
  if (days <= 180) return "watch";
  return "safe";
}

/* ---------- small icons ---------- */
function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const PinIcon = () => <Icon d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z M12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" size={14} />;

/* ---------- form state ---------- */
interface FormState {
  name: string;
  category: Category;
  owner: string;
  expiryDate: string;
  issueDate: string;
  location: string;
  remindDays: number;
  costNote: string;
  notes: string;
}
const emptyForm: FormState = {
  name: "", category: "证件", owner: "", expiryDate: "", issueDate: "",
  location: "", remindDays: 30, costNote: "", notes: "",
};

export function App() {
  const queryClient = useQueryClient();
  const docsQuery = useQuery({ queryKey: ["documents"], queryFn: () => api.listDocuments({}) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["documents"] });

  const [tab, setTab] = useState<"radar" | "list" | "calendar">("radar");
  const [search, setSearch] = useState("");
  const [catFilter, setCatFilter] = useState<Category | "全部">("全部");
  const [bucketFilter, setBucketFilter] = useState<BucketKey | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Doc | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [formError, setFormError] = useState("");
  const [selected, setSelected] = useState<Doc | null>(null);
  const [notice, setNotice] = useState("");

  const docs = useMemo(() => docsQuery.data?.documents ?? [], [docsQuery.data]);
  const active = useMemo(() => docs.filter((d) => !d.archived), [docs]);
  const archived = useMemo(() => docs.filter((d) => d.archived), [docs]);
  const withDays = useMemo(
    () => active.map((d) => ({ doc: d, days: daysLeft(d.expiryDate) })),
    [active],
  );
  const counts = useMemo(() => {
    const c: Record<BucketKey, number> = { expired: 0, critical: 0, warn: 0, watch: 0, safe: 0 };
    for (const { days } of withDays) c[bucketOf(days)] += 1;
    return c;
  }, [withDays]);
  const nearest = withDays[0] ?? null;

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: form.name.trim(),
        category: form.category,
        owner: form.owner.trim(),
        expiryDate: form.expiryDate,
        issueDate: form.issueDate || null,
        location: form.location.trim(),
        remindDays: form.remindDays,
        costNote: form.costNote.trim(),
        notes: form.notes.trim(),
      };
      return editing
        ? await api.updateDocument({ id: editing.id, ...payload })
        : await api.createDocument(payload);
    },
    onSuccess: () => {
      setFormOpen(false);
      setEditing(null);
      setNotice(editing ? "已保存修改" : `已加入雷达：${form.name.trim()}`);
      invalidate();
    },
    onError: (e) => setFormError(e instanceof Error ? e.message : "保存失败，请重试"),
  });

  function openCreate(preset?: (typeof PRESETS)[number]) {
    setEditing(null);
    setForm(preset ? { ...emptyForm, ...preset } : emptyForm);
    setFormError("");
    setFormOpen(true);
  }
  function openEdit(doc: Doc) {
    setEditing(doc);
    setForm({
      name: doc.name, category: doc.category, owner: doc.owner,
      expiryDate: doc.expiryDate, issueDate: doc.issueDate ?? "",
      location: doc.location, remindDays: doc.remindDays,
      costNote: doc.costNote, notes: doc.notes,
    });
    setFormError("");
    setSelected(null);
    setFormOpen(true);
  }
  function submitForm(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setFormError("请填写名称"); return; }
    if (!form.expiryDate) { setFormError("请选择到期日期"); return; }
    setFormError("");
    saveMutation.mutate();
  }

  const filtered = withDays.filter(({ doc, days }) => {
    if (catFilter !== "全部" && doc.category !== catFilter) return false;
    if (bucketFilter && bucketOf(days) !== bucketFilter) return false;
    const q = search.trim().toLowerCase();
    if (q && !`${doc.name} ${doc.owner} ${doc.location} ${doc.category}`.toLowerCase().includes(q)) return false;
    return true;
  });

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-3xl px-4 pb-28">
        {/* tab bar + add */}
        <div className="sticky top-0 z-20 -mx-4 bg-[var(--bg)]/95 px-4 pt-safe backdrop-blur">
          <div className="flex items-center gap-2 py-3">
            <div className="flex flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1" role="tablist" aria-label="视图切换">
              {([["radar", "雷达"], ["list", "清单"], ["calendar", "续费日历"]] as const).map(([key, label]) => (
                <button key={key} role="tab" aria-selected={tab === key} type="button"
                  onClick={() => setTab(key)}
                  className={`flex-1 rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                    tab === key ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"
                  }`}>
                  {label}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => openCreate()}
              className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)]">
              ＋ 添加
            </button>
          </div>
        </div>

        {notice && (
          <p role="status" className="mb-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            {notice}
            <button type="button" aria-label="关闭提示" onClick={() => setNotice("")} className="float-right text-[var(--dim)]">✕</button>
          </p>
        )}

        {docsQuery.isPending && <p className="py-16 text-center text-sm text-[var(--dim)]">雷达开机中…</p>}
        {docsQuery.error && (
          <div className="py-16 text-center">
            <p className="text-sm text-[var(--danger)]">读取失败，请重试</p>
            <button type="button" onClick={() => docsQuery.refetch()}
              className="mt-3 rounded-full border border-[var(--border)] px-4 py-2 text-sm">重新读取</button>
          </div>
        )}

        {docsQuery.data && tab === "radar" && (
          <RadarView
            withDays={withDays}
            counts={counts}
            nearest={nearest}
            onSelect={setSelected}
            onPreset={openCreate}
            onBucket={(b) => { setBucketFilter(b); setTab("list"); }}
            onAdd={() => openCreate()}
          />
        )}

        {docsQuery.data && tab === "list" && (
          <section aria-label="证件清单">
            <div className="flex flex-col gap-2 py-2">
              <input aria-label="搜索证件、持有人或存放位置" placeholder="搜名称 / 持有人 / 存放位置"
                value={search} onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]" />
              <div className="flex flex-wrap gap-1.5">
                {(["全部", ...CATEGORIES] as const).map((c) => (
                  <button key={c} type="button" aria-pressed={catFilter === c}
                    onClick={() => setCatFilter(c)}
                    className={`rounded-full border px-3 py-1 text-sm ${
                      catFilter === c
                        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                    }`}>
                    {c}
                  </button>
                ))}
                {bucketFilter && (
                  <button type="button" onClick={() => setBucketFilter(null)}
                    className="rounded-full border border-[var(--warn)] px-3 py-1 text-sm text-[var(--warn)]">
                    {BUCKETS[bucketFilter].label} ✕
                  </button>
                )}
              </div>
            </div>

            {filtered.length === 0 && (
              <EmptyState hasAny={active.length > 0} onPreset={openCreate} onAdd={() => openCreate()} />
            )}
            {BUCKET_ORDER.map((b) => {
              const group = filtered.filter(({ days }) => bucketOf(days) === b);
              if (group.length === 0) return null;
              return (
                <div key={b} className="mt-4">
                  <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                    <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: BUCKETS[b].color }} />
                    {BUCKETS[b].label}
                    <span className="mono text-[var(--dim)]">{group.length}</span>
                  </h2>
                  <div className="flex flex-col gap-2">
                    {group.map(({ doc, days }) => (
                      <DocCard key={doc.id} doc={doc} days={days} onSelect={() => setSelected(doc)} />
                    ))}
                  </div>
                </div>
              );
            })}

            {archived.length > 0 && (
              <div className="mt-8">
                <button type="button" aria-expanded={showArchived} onClick={() => setShowArchived(!showArchived)}
                  className="text-sm font-medium text-[var(--dim)]">
                  已归档 {archived.length} 份 {showArchived ? "▾" : "▸"}
                </button>
                {showArchived && (
                  <div className="mt-2 flex flex-col gap-2 opacity-60">
                    {archived.map((doc) => (
                      <DocCard key={doc.id} doc={doc} days={daysLeft(doc.expiryDate)} onSelect={() => setSelected(doc)} />
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {docsQuery.data && tab === "calendar" && (
          <CalendarView withDays={withDays} onSelect={setSelected} />
        )}
      </main>

      {formOpen && (
        <Sheet title={editing ? "编辑证件" : "添加证件 / 合同"} onClose={() => setFormOpen(false)}>
          <form onSubmit={submitForm} className="flex flex-col gap-3">
            <Field label="名称 *">
              <input {...FIELDS.createDocument.name} aria-label="名称" placeholder="如：护照、租房合同"
                value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
                className={inputCls} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="分类">
                <select aria-label="分类" value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value as Category })}
                  className={inputCls}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="持有人 / 归属">
                <input {...FIELDS.createDocument.owner} aria-label="持有人" placeholder="如：我、配偶、公司"
                  value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })}
                  className={inputCls} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="到期日期 *">
                <input type="date" aria-label="到期日期" value={form.expiryDate}
                  onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                  className={`${inputCls} mono`} />
              </Field>
              <Field label="签发日期（可选）">
                <input type="date" aria-label="签发日期" value={form.issueDate}
                  onChange={(e) => setForm({ ...form, issueDate: e.target.value })}
                  className={`${inputCls} mono`} />
              </Field>
            </div>
            <Field label="存放位置">
              <input {...FIELDS.createDocument.location} aria-label="存放位置"
                placeholder="如：书房抽屉 · 蓝色文件袋 / 云盘「证件」文件夹"
                value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })}
                className={inputCls} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="提前提醒">
                <select aria-label="提前提醒天数" value={form.remindDays}
                  onChange={(e) => setForm({ ...form, remindDays: Number(e.target.value) })}
                  className={inputCls}>
                  {[7, 14, 30, 60, 90, 180].map((n) => (
                    <option key={n} value={n}>提前 {n} 天</option>
                  ))}
                </select>
              </Field>
              <Field label="续费费用（可选）">
                <input {...FIELDS.createDocument.costNote} aria-label="续费费用" placeholder="如：¥200/年"
                  value={form.costNote} onChange={(e) => setForm({ ...form, costNote: e.target.value })}
                  className={inputCls} />
              </Field>
            </div>
            <Field label="备注">
              <textarea {...FIELDS.createDocument.notes} aria-label="备注" rows={2}
                placeholder="续办要带什么、去哪办、找谁…"
                value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className={inputCls} />
            </Field>
            <p className="text-xs text-[var(--dim)]">
              这里不设证件号字段，也请勿在备注里填写证件号码——雷达只记名称、位置和到期日。
            </p>
            {formError && <p role="alert" className="text-sm text-[var(--danger)]">{formError}</p>}
            <button type="submit" disabled={saveMutation.isPending}
              className="rounded-full bg-[var(--accent)] py-3 text-base font-semibold text-[var(--on-accent)] disabled:opacity-50">
              {saveMutation.isPending ? "保存中…" : editing ? "保存修改" : "加入雷达"}
            </button>
          </form>
        </Sheet>
      )}

      {selected && (
        <DetailSheet
          doc={docs.find((d) => d.id === selected.id) ?? selected}
          onClose={() => setSelected(null)}
          onEdit={openEdit}
          onNotice={(msg) => { setNotice(msg); invalidate(); }}
        />
      )}
    </div>
  );
}

const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium text-[var(--dim)]">{label}</span>
      {children}
    </label>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:rounded-3xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button type="button" aria-label="关闭" onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] text-[var(--dim)]">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------- radar ---------- */
function radiusFor(days: number): number {
  const clamped = Math.min(Math.max(days, 0), 365);
  return 26 + 116 * (Math.log10(1 + clamped) / Math.log10(366));
}

function RadarView({
  withDays, counts, nearest, onSelect, onPreset, onBucket, onAdd,
}: {
  withDays: { doc: Doc; days: number }[];
  counts: Record<BucketKey, number>;
  nearest: { doc: Doc; days: number } | null;
  onSelect: (d: Doc) => void;
  onPreset: (p: (typeof PRESETS)[number]) => void;
  onBucket: (b: BucketKey) => void;
  onAdd: () => void;
}) {
  const center = 160;
  const rings = [30, 90, 180, 365];
  return (
    <section aria-label="到期雷达">
      <div className="relative mx-auto mt-2 w-full max-w-[420px]">
        <svg viewBox="0 0 320 320" className="w-full rounded-full" role="img"
          aria-label={nearest ? `雷达屏：最近到期的是${nearest.doc.name}，${countdownLabel(nearest.days)}` : "雷达屏：暂无证件"}>
          <circle cx={center} cy={center} r={156} fill="var(--scope-bg)" />
          {rings.map((d) => (
            <g key={d}>
              <circle cx={center} cy={center} r={radiusFor(d)} fill="none"
                stroke="var(--scope-ring)" strokeWidth="1" strokeDasharray="3 4" />
              <text x={center - radiusFor(d) * 0.707 - 3} y={center - radiusFor(d) * 0.707 + 3}
                fontSize="9" fill="var(--scope-text)" opacity="0.85" textAnchor="end"
                stroke="var(--scope-bg)" strokeWidth="3" paintOrder="stroke">
                {d}天
              </text>
            </g>
          ))}
          <line x1={center - 150} y1={center} x2={center + 150} y2={center} stroke="var(--scope-ring)" strokeWidth="0.6" />
          <line x1={center} y1={center - 150} x2={center} y2={center + 150} stroke="var(--scope-ring)" strokeWidth="0.6" />
          {/* sweep wedge */}
          <g className="radar-sweep">
            <path d={`M ${center} ${center} L ${center} ${center - 150} A 150 150 0 0 1 ${center + 106} ${center - 106} Z`}
              fill="rgba(52,211,153,0.16)" />
            <line x1={center} y1={center} x2={center} y2={center - 150} stroke="rgba(52,211,153,0.8)" strokeWidth="1.5" />
          </g>
          {withDays.map(({ doc, days }) => {
            const angle = ((doc.id * 137.508) % 360) * (Math.PI / 180);
            const r = days < 0 ? 14 : radiusFor(days);
            const x = center + r * Math.cos(angle);
            const y = center + r * Math.sin(angle);
            const color = BUCKETS[bucketOf(days)].color;
            return (
              <g key={doc.id} onClick={() => onSelect(doc)} className="cursor-pointer">
                <circle cx={x} cy={y} r={13} fill="transparent" />
                <circle cx={x} cy={y} r={days <= 30 ? 6 : 5} fill={color}
                  className={days <= 30 ? "radar-blip" : undefined}
                  stroke="rgba(0,0,0,0.35)" strokeWidth="1" />
                <title>{`${doc.name} · ${countdownLabel(days)}`}</title>
              </g>
            );
          })}
          <circle cx={center} cy={center} r={3} fill="var(--scope-text)" />
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          {nearest ? (
            <>
              <span className="mono text-4xl font-bold" style={{ color: BUCKETS[bucketOf(nearest.days)].color }}>
                {nearest.days < 0 ? `-${-nearest.days}` : nearest.days}
              </span>
              <span className="mt-0.5 max-w-[150px] text-xs" style={{ color: "var(--scope-text)" }}>
                {nearest.days < 0 ? "天前已过期" : "天后最近到期"} · {nearest.doc.name}
              </span>
            </>
          ) : (
            <span className="text-sm" style={{ color: "var(--scope-text)" }}>雷达上暂无目标</span>
          )}
        </div>
      </div>

      {/* bucket summary */}
      <div className="mt-4 grid grid-cols-5 gap-1.5">
        {BUCKET_ORDER.map((b) => (
          <button key={b} type="button" onClick={() => onBucket(b)}
            aria-label={`查看${BUCKETS[b].label}的证件，共 ${counts[b]} 份`}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-1 py-2.5 text-center">
            <span className="mono block text-xl font-bold" style={{ color: BUCKETS[b].color }}>{counts[b]}</span>
            <span className="mt-0.5 block text-[11px] leading-tight text-[var(--dim)]">{BUCKETS[b].label}</span>
          </button>
        ))}
      </div>

      {withDays.length === 0 ? (
        <EmptyState hasAny={false} onPreset={onPreset} onAdd={onAdd} />
      ) : (
        <div className="mt-6">
          <h2 className="mb-2 text-base font-semibold">最近到期</h2>
          <div className="flex flex-col gap-2">
            {withDays.slice(0, 5).map(({ doc, days }) => (
              <DocCard key={doc.id} doc={doc} days={days} onSelect={() => onSelect(doc)} />
            ))}
          </div>
          <p className="mt-4 text-center text-xs text-[var(--dim)]">
            在管 {withDays.length} 份 · 点雷达上的光点查看详情
          </p>
        </div>
      )}
    </section>
  );
}

function EmptyState({ hasAny, onPreset, onAdd }: {
  hasAny: boolean;
  onPreset: (p: (typeof PRESETS)[number]) => void;
  onAdd: () => void;
}) {
  return (
    <div className="mt-6 rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 text-center">
      <p className="text-base font-semibold">{hasAny ? "没有符合条件的证件" : "把第一份证件放上雷达"}</p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
        只记名称、存放位置和到期日，不存证件号码。点一个常用项，填上到期日和位置即可。
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-1.5">
        {PRESETS.map((p) => (
          <button key={p.name} type="button" onClick={() => onPreset(p)}
            aria-label={`添加${p.name}`}
            className="rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-sm">
            {p.name}
          </button>
        ))}
      </div>
      <button type="button" onClick={onAdd}
        className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)]">
        ＋ 自定义添加
      </button>
    </div>
  );
}

/* ---------- card ---------- */
function DocCard({ doc, days, onSelect }: { doc: Doc; days: number; onSelect: () => void }) {
  const bucket = bucketOf(days);
  const reminding = days >= 0 && days <= doc.remindDays;
  return (
    <button type="button" onClick={onSelect}
      aria-label={`${doc.name}，${countdownLabel(days)}，到期日${fmtDate(doc.expiryDate)}${doc.location ? `，存放于${doc.location}` : ""}`}
      className="flex w-full items-stretch gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left">
      <div className="flex w-[68px] shrink-0 flex-col items-center justify-center rounded-xl bg-[var(--surface-2)] py-2">
        <span className="mono text-2xl font-bold leading-none" style={{ color: BUCKETS[bucket].color }}>
          {days < 0 ? `-${-days}` : days}
        </span>
        <span className="mt-1 text-[11px] text-[var(--dim)]">{days < 0 ? "天前过期" : days === 0 ? "今天到期" : "天后到期"}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-base font-semibold">{doc.name}</span>
          <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--dim)]">{doc.category}</span>
          {doc.owner && <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--dim)]">{doc.owner}</span>}
          {reminding && (
            <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-black" style={{ background: "#f5b544" }}>
              该续办了
            </span>
          )}
          {doc.archived && <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--dim)]">已归档</span>}
        </div>
        <p className="mono mt-1 text-sm text-[var(--dim)]">{fmtDate(doc.expiryDate)} 到期</p>
        {doc.location && (
          <p className="mt-0.5 flex items-center gap-1 truncate text-sm text-[var(--dim)]">
            <PinIcon /> {doc.location}
          </p>
        )}
      </div>
    </button>
  );
}

/* ---------- detail + renew ---------- */
function DetailSheet({ doc, onClose, onEdit, onNotice }: {
  doc: Doc;
  onClose: () => void;
  onEdit: (d: Doc) => void;
  onNotice: (msg: string) => void;
}) {
  const days = daysLeft(doc.expiryDate);
  const [renewing, setRenewing] = useState(false);
  const [newExpiry, setNewExpiry] = useState("");
  const [renewNote, setRenewNote] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  const history = useQuery({
    queryKey: ["renewals", doc.id],
    queryFn: () => api.listRenewals({ documentId: doc.id }),
    enabled: doc.renewalCount > 0,
  });

  const renewMutation = useMutation({
    mutationFn: () => api.renewDocument({ id: doc.id, newExpiryDate: newExpiry, note: renewNote.trim() }),
    onSuccess: () => { onNotice(`${doc.name} 已续办，新到期日 ${fmtDate(newExpiry)}`); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "续办记录失败"),
  });
  const archiveMutation = useMutation({
    mutationFn: () => api.setArchived({ id: doc.id, archived: !doc.archived }),
    onSuccess: () => { onNotice(doc.archived ? `${doc.name} 已恢复到雷达` : `${doc.name} 已归档`); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "操作失败"),
  });
  const deleteMutation = useMutation({
    mutationFn: () => api.deleteDocument({ id: doc.id }),
    onSuccess: () => { onNotice(`${doc.name} 已删除`); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "删除失败"),
  });

  const rows: [string, string][] = [
    ["分类", doc.category],
    ...(doc.owner ? [["持有人", doc.owner] as [string, string]] : []),
    ["到期日期", `${fmtDate(doc.expiryDate)}（${countdownLabel(days)}）`],
    ...(doc.issueDate ? [["签发日期", fmtDate(doc.issueDate)] as [string, string]] : []),
    ["存放位置", doc.location || "未记录"],
    ["提前提醒", `提前 ${doc.remindDays} 天`],
    ...(doc.costNote ? [["续费费用", doc.costNote] as [string, string]] : []),
    ...(doc.notes ? [["备注", doc.notes] as [string, string]] : []),
  ];

  return (
    <Sheet title={doc.name} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] p-3">
          <span className="mono text-3xl font-bold" style={{ color: BUCKETS[bucketOf(days)].color }}>
            {days < 0 ? `-${-days}` : days}
          </span>
          <div className="text-sm">
            <p className="font-semibold">{countdownLabel(days)}</p>
            <p className="text-[var(--dim)]">
              {doc.renewalCount > 0 ? `已续办 ${doc.renewalCount} 次` : "尚未记录续办"}
              {doc.archived ? " · 已归档" : ""}
            </p>
          </div>
        </div>

        <dl className="flex flex-col divide-y divide-[var(--border)]">
          {rows.map(([k, v]) => (
            <div key={k} className="flex gap-3 py-2 text-sm">
              <dt className="w-20 shrink-0 text-[var(--dim)]">{k}</dt>
              <dd className="min-w-0 flex-1 whitespace-pre-wrap">{v}</dd>
            </div>
          ))}
        </dl>

        {history.data && history.data.renewals.length > 0 && (
          <div>
            <h3 className="mb-1.5 text-sm font-semibold">续办历史</h3>
            <ul className="flex flex-col gap-1 text-sm text-[var(--dim)]">
              {history.data.renewals.map((r) => (
                <li key={r.id} className="mono">
                  {r.oldExpiry} → {r.newExpiry}
                  {r.note ? <span className="ml-2 font-sans">{r.note}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        )}

        {renewing ? (
          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] p-3">
            <p className="text-sm font-semibold">记录续办</p>
            <div className="flex flex-wrap gap-1.5">
              {[6, 12, 24, 60].map((m) => (
                <button key={m} type="button" onClick={() => setNewExpiry(addMonths(doc.expiryDate, m))}
                  className="rounded-full border border-[var(--border)] px-3 py-1 text-sm">
                  {m === 6 ? "顺延半年" : `顺延 ${m / 12} 年`}
                </button>
              ))}
            </div>
            <Field label="新的到期日期">
              <input type="date" aria-label="新的到期日期" value={newExpiry}
                onChange={(e) => setNewExpiry(e.target.value)} className={`${inputCls} mono`} />
            </Field>
            <Field label="续办备注（可选）">
              <input {...FIELDS.renewDocument.note} aria-label="续办备注" placeholder="如：在政务大厅办的，花了 ¥20"
                value={renewNote} onChange={(e) => setRenewNote(e.target.value)} className={inputCls} />
            </Field>
            <div className="flex gap-2">
              <button type="button" disabled={!newExpiry || renewMutation.isPending}
                onClick={() => renewMutation.mutate()}
                className="flex-1 rounded-full bg-[var(--accent)] py-2.5 font-semibold text-[var(--on-accent)] disabled:opacity-50">
                {renewMutation.isPending ? "记录中…" : "确认续办"}
              </button>
              <button type="button" onClick={() => setRenewing(false)}
                className="rounded-full border border-[var(--border)] px-4 py-2.5">取消</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => { setRenewing(true); setNewExpiry(addMonths(doc.expiryDate, 12)); }}
            className="rounded-full bg-[var(--accent)] py-3 font-semibold text-[var(--on-accent)]">
            已续办，更新到期日
          </button>
        )}

        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}

        <div className="flex gap-2">
          <button type="button" onClick={() => onEdit(doc)}
            className="flex-1 rounded-full border border-[var(--border)] py-2.5 text-sm font-medium">编辑</button>
          <button type="button" onClick={() => archiveMutation.mutate()} disabled={archiveMutation.isPending}
            className="flex-1 rounded-full border border-[var(--border)] py-2.5 text-sm font-medium">
            {doc.archived ? "恢复" : "归档"}
          </button>
          {confirmDelete ? (
            <button type="button" onClick={() => deleteMutation.mutate()} disabled={deleteMutation.isPending}
              className="flex-1 rounded-full bg-[var(--danger)] py-2.5 text-sm font-semibold text-white">
              确认删除
            </button>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)}
              className="flex-1 rounded-full border border-[var(--border)] py-2.5 text-sm font-medium text-[var(--danger)]">
              删除
            </button>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/* ---------- calendar ---------- */
function CalendarView({ withDays, onSelect }: {
  withDays: { doc: Doc; days: number }[];
  onSelect: (d: Doc) => void;
}) {
  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const [selectedDay, setSelectedDay] = useState<string>(toDateStr(now));

  const byDate = useMemo(() => {
    const map = new Map<string, { doc: Doc; days: number }[]>();
    for (const item of withDays) {
      const list = map.get(item.doc.expiryDate) ?? [];
      list.push(item);
      map.set(item.doc.expiryDate, list);
    }
    return map;
  }, [withDays]);

  const first = new Date(cursor.year, cursor.month, 1);
  const offset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => toDateStr(new Date(cursor.year, cursor.month, i + 1))),
  ];
  const todayStr = toDateStr(now);
  const dayItems = byDate.get(selectedDay) ?? [];

  const monthGroups = useMemo(() => {
    const map = new Map<string, { doc: Doc; days: number }[]>();
    for (const item of withDays) {
      const key = item.days < 0 ? "已过期" : item.doc.expiryDate.slice(0, 7);
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return [...map.entries()].sort(([a], [b]) => (a === "已过期" ? -1 : b === "已过期" ? 1 : a.localeCompare(b)));
  }, [withDays]);

  function moveMonth(delta: number) {
    const d = new Date(cursor.year, cursor.month + delta, 1);
    setCursor({ year: d.getFullYear(), month: d.getMonth() });
  }

  function exportIcs() {
    const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
    const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
    const events = withDays.map(({ doc }) => [
      "BEGIN:VEVENT",
      `UID:doc-${doc.id}@zheng-jian-dao-qi-lei-da`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${doc.expiryDate.replace(/-/g, "")}`,
      `SUMMARY:${esc(doc.name)}到期${doc.owner ? `（${esc(doc.owner)}）` : ""}`,
      `DESCRIPTION:${esc([doc.location && `存放位置：${doc.location}`, doc.costNote && `续费：${doc.costNote}`, doc.notes].filter(Boolean).join("\n"))}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `TRIGGER:-P${doc.remindDays}D`,
      `DESCRIPTION:${esc(doc.name)}还有 ${doc.remindDays} 天到期`,
      "END:VALARM",
      "END:VEVENT",
    ].join("\r\n"));
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//证件到期雷达//CN", ...events, "END:VCALENDAR"].join("\r\n");
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "证件到期雷达.ics";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section aria-label="续费日历" className="pt-2">
      <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="mb-3 flex items-center justify-between">
          <button type="button" aria-label="上个月" onClick={() => moveMonth(-1)}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)]">‹</button>
          <h2 className="mono text-lg font-semibold">{cursor.year} 年 {cursor.month + 1} 月</h2>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => { setCursor({ year: now.getFullYear(), month: now.getMonth() }); setSelectedDay(todayStr); }}
              className="rounded-full border border-[var(--border)] px-3 py-1.5 text-sm">今天</button>
            <button type="button" aria-label="下个月" onClick={() => moveMonth(1)}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)]">›</button>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-[var(--dim)]">
          {["一", "二", "三", "四", "五", "六", "日"].map((w) => <span key={w} className="py-1">周{w}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((dateStr, i) => {
            if (!dateStr) return <span key={`blank-${i}`} />;
            const items = byDate.get(dateStr) ?? [];
            const isToday = dateStr === todayStr;
            const isSelected = dateStr === selectedDay;
            return (
              <button key={dateStr} type="button" onClick={() => setSelectedDay(dateStr)}
                aria-label={`${fmtDate(dateStr)}${items.length ? `，${items.length} 份到期：${items.map((x) => x.doc.name).join("、")}` : ""}`}
                aria-pressed={isSelected}
                className={`flex min-h-[52px] flex-col items-center rounded-xl px-0.5 py-1.5 ${
                  isSelected ? "bg-[var(--accent)] text-[var(--on-accent)]" : isToday ? "border border-[var(--accent)]" : ""
                }`}>
                <span className="mono text-sm font-medium">{Number(dateStr.slice(8))}</span>
                <span className="mt-1 flex flex-wrap justify-center gap-0.5">
                  {items.slice(0, 3).map(({ doc, days }) => (
                    <span key={doc.id} className="h-1.5 w-1.5 rounded-full"
                      style={{ background: isSelected ? "var(--on-accent)" : BUCKETS[bucketOf(days)].color }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 border-t border-[var(--border)] pt-3">
          <p className="mb-2 text-sm font-medium">{fmtDate(selectedDay)}</p>
          {dayItems.length === 0 ? (
            <p className="text-sm text-[var(--dim)]">这天没有到期的证件。</p>
          ) : (
            <div className="flex flex-col gap-2">
              {dayItems.map(({ doc, days }) => (
                <DocCard key={doc.id} doc={doc} days={days} onSelect={() => onSelect(doc)} />
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-6 flex items-center justify-between">
        <h2 className="text-base font-semibold">续费一览</h2>
        <button type="button" onClick={exportIcs} disabled={withDays.length === 0}
          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium disabled:opacity-40">
          导出到日历 (.ics)
        </button>
      </div>
      {withDays.length === 0 && (
        <p className="mt-3 text-sm text-[var(--dim)]">添加证件后，这里会按月份排好续费时间，导出的日历文件带提前提醒。</p>
      )}
      {monthGroups.map(([key, items]) => (
        <div key={key} className="mt-4">
          <h3 className="mono mb-2 text-sm font-semibold text-[var(--dim)]">
            {key === "已过期" ? "已过期" : `${key.slice(0, 4)} 年 ${Number(key.slice(5))} 月`}
            <span className="ml-2">{items.length} 份</span>
          </h3>
          <div className="flex flex-col gap-2">
            {items.map(({ doc, days }) => (
              <DocCard key={doc.id} doc={doc} days={days} onSelect={() => onSelect(doc)} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

// ============================================================================
// ระบบจัดซื้อจัดจ้างและเบิกจ่ายงบประมาณ — Dashboard + Form Wizard
// โรงเรียนบ้านคลองมดแดง สังกัด สพป.กำแพงเพชร เขต 2
// ============================================================================

import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import './procurement.css';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FilePlus2,
  FileText,
  FolderKanban,
  IdCard,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Send,
  Settings,
  Sparkles,
  Store,
  Trash2,
  Upload,
  Users,
  Wallet,
  ClipboardCheck,
  X,
} from 'lucide-react';
import DocumentPrintView from './DocumentPrintView.tsx';
import { buildSampleData } from './sampleData.ts';
import {
  BUDGET_SOURCE_LABEL,
  type BudgetSource,
  DEFAULT_SCHOOL_CONFIG,
  EXPENSE_CATEGORY_LABEL,
  type ExpenseCategory,
  type LineItem,
  PROCUREMENT_APPROVAL_LABEL,
  PROCUREMENT_TYPE_LABEL,
  type Person,
  type ProcurementApprovalStatus,
  type ProcurementRecord,
  type ProcurementType,
  type Project,
  type SchoolConfig,
  VAT_MODE_LABEL,
  VENDOR_KIND_LABEL,
  type VatMode,
  type Vendor,
  type VendorKind,
  ACTIVITY_STATUS_LABEL,
  type ActivityReport,
  type ActivityStatus,
  isBuyType,
  reportOf,
  docYearOf,
  evalItemsOf,
  committeeRoleLabel,
  emptyLineItem,
  emptyProject,
  emptyVendor,
  getTerms,
  uid,
} from './types/procurement.ts';
import {
  type BudgetBalance,
  calculateBudgetBalance,
  formatMoney,
  formatThaiDate,
  formatThaiDateShort,
  lineTotal,
  parseNumber,
  summarizeItems,
  toThaiBahtText,
} from './utils/thaiFormatters.ts';
import { compressImage, downloadJson } from './utils/storage.ts';
import { type StageState, nextNumbers, newRecordFromHistory, peopleDirectory, stageStatus } from './utils/convenience.ts';
import type { FormStage } from './documents/forms.ts';
import type { ProcurementStore } from './useProcurementStore.ts';

// ---------------------------------------------------------------------------
// การคำนวณงบที่ใช้ไปของโครงการ
// ---------------------------------------------------------------------------

function recordTotal(r: ProcurementRecord): number {
  return summarizeItems(r.items, r.vatMode).grandTotal;
}

function projectUsed(project: Project, records: ProcurementRecord[], excludeId?: string): number {
  return (
    project.usedBeforeSystem +
    records
      .filter((r) => r.projectId === project.id && r.id !== excludeId && r.approvalStatus !== 'rejected')
      .reduce((s, r) => s + recordTotal(r), 0)
  );
}

/** ยอดใช้จ่ายรวมของกิจกรรมเดียวกัน (โครงการ + ชื่อกิจกรรมตรงกัน) */
function activitySpentFor(record: ProcurementRecord, records: ProcurementRecord[]): number {
  const key = record.activityName.trim();
  const same = records.filter(
    (x) =>
      x.approvalStatus !== 'rejected' &&
      (x.id === record.id || (key && x.projectId === record.projectId && x.activityName.trim() === key)),
  );
  return same.reduce((sum, x) => sum + recordTotal(x), 0);
}

function budgetForRecord(
  record: ProcurementRecord,
  projects: Project[],
  records: ProcurementRecord[],
): BudgetBalance | null {
  const project = projects.find((p) => p.id === record.projectId);
  if (!project) return null;
  return calculateBudgetBalance(project.allocated, projectUsed(project, records, record.id), recordTotal(record));
}

// ---------------------------------------------------------------------------
// UI พื้นฐาน
// ---------------------------------------------------------------------------

const inputCls =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px] text-slate-900 shadow-xs outline-none transition placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 disabled:bg-slate-100';

function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

function TextInput(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  className?: string;
}) {
  return (
    <input
      type={props.type ?? 'text'}
      value={props.value}
      placeholder={props.placeholder}
      onChange={(e) => props.onChange(e.target.value)}
      className={`${inputCls} ${props.className ?? ''}`}
    />
  );
}

function NumberInput({
  value,
  onChange,
  className = '',
  step = 'any',
  min,
}: {
  value: number;
  onChange: (v: number) => void;
  className?: string;
  step?: string;
  min?: number;
}) {
  return (
    <input
      type="number"
      inputMode="decimal"
      step={step}
      min={min}
      value={Number.isFinite(value) ? value : 0}
      onChange={(e) => {
        const raw = parseNumber(e.target.value);
        onChange(min !== undefined ? Math.max(min, raw) : raw);
      }}
      onFocus={(e) => e.target.select()}
      className={`${inputCls} text-right tabular-nums ${className}`}
    />
  );
}

function Select<T extends string>({
  value,
  onChange,
  options,
  className = '',
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
  className?: string;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as T)} className={`${inputCls} ${className}`}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
function Button({
  children,
  onClick,
  variant = 'secondary',
  icon,
  type = 'button',
  disabled,
  className = '',
  title,
}: {
  children?: ReactNode;
  onClick?: () => void;
  variant?: BtnVariant;
  icon?: ReactNode;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  const styles: Record<BtnVariant, string> = {
    primary: 'bg-teal-700 text-white hover:bg-teal-800 shadow-sm',
    secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 shadow-xs',
    ghost: 'text-slate-600 hover:bg-slate-100',
    danger: 'text-red-700 hover:bg-red-50',
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
    >
      {icon}
      {children}
    </button>
  );
}

function Card({ title, icon, actions, children, className = '' }: {
  title?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-2xl border border-slate-200 bg-white shadow-xs ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            {icon}
            {title}
          </h2>
          {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

function Modal({ title, onClose, children, footer, wide }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 sm:p-8" onMouseDown={onClose}>
      <div
        className={`w-full ${wide ? 'max-w-3xl' : 'max-w-xl'} rounded-2xl bg-white shadow-xl`}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button onClick={onClose} className="rounded-md p-1 text-slate-500 hover:bg-slate-100" aria-label="ปิด">
            <X size={18} />
          </button>
        </header>
        <div className="max-h-[70vh] overflow-y-auto p-5">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-slate-100 px-5 py-4">{footer}</footer>}
      </div>
    </div>
  );
}

const TYPE_BADGE: Record<ProcurementType, string> = {
  BUY: 'bg-sky-50 text-sky-800 ring-sky-200',
  HIRE: 'bg-amber-50 text-amber-800 ring-amber-200',
  CONTRACT_HIRE: 'bg-violet-50 text-violet-800 ring-violet-200',
  ADVANCE_BUY: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
};

function TypeBadge({ type }: { type: ProcurementType }) {
  return (
    <span className={`inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${TYPE_BADGE[type]}`}>
      {PROCUREMENT_TYPE_LABEL[type]}
    </span>
  );
}

function BudgetBar({ balance }: { balance: BudgetBalance }) {
  const { allocated, used, requested } = balance;
  const pct = (n: number) => (allocated > 0 ? Math.min(100, Math.max(0, (n / allocated) * 100)) : 0);
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
      <div className="flex h-full">
        <div className="h-full bg-slate-400" style={{ width: `${pct(used)}%` }} />
        <div className={`h-full ${balance.overBudget ? 'bg-red-500' : 'bg-teal-600'}`} style={{ width: `${pct(requested)}%` }} />
      </div>
    </div>
  );
}

function BudgetSummary({ balance, compact }: { balance: BudgetBalance; compact?: boolean }) {
  const rows: Array<[string, number, string]> = [
    ['งบจัดสรร', balance.allocated, 'text-slate-900'],
    ['ใช้ไปแล้ว', balance.used, 'text-slate-600'],
    ['ขอใช้ครั้งนี้', balance.requested, 'text-teal-700'],
    ['คงเหลือสุทธิ', balance.remaining, balance.overBudget ? 'text-red-600' : 'text-emerald-700'],
  ];
  return (
    <div className="space-y-3">
      <div className={`grid grid-cols-2 gap-3 ${compact ? '' : 'sm:grid-cols-4'}`}>
        {rows.map(([label, v, cls]) => (
          <div key={label} className="rounded-xl bg-slate-50 px-3 py-2.5">
            <div className="text-xs text-slate-500">{label}</div>
            <div className={`font-semibold tabular-nums ${cls}`}>{formatMoney(v)}</div>
          </div>
        ))}
      </div>
      <BudgetBar balance={balance} />
      {balance.overBudget && (
        <p className="flex items-center gap-2 text-sm text-red-700">
          <AlertTriangle size={16} /> ยอดขอใช้เกินงบคงเหลือ {formatMoney(-balance.remaining)} บาท
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// โมดูลหลัก
// ---------------------------------------------------------------------------

type View =
  | { kind: 'dashboard' }
  | { kind: 'wizard'; draft: ProcurementRecord; isNew: boolean; step?: number }
  | { kind: 'print'; recordId: string; stage?: FormStage };

type Tab = 'records' | 'projects' | 'vendors' | 'settings';

export interface ProcurementModuleProps {
  store: ProcurementStore;
  canManage: boolean;
  isAdmin: boolean;
  currentUser: { name: string; email: string };
  initialDraft?: ProcurementRecord | null;
  onClearInitialDraft?: () => void;
  onRecordSaved?: (record: ProcurementRecord) => void;
  onReceiveToInventory?: (record: ProcurementRecord) => void;
  onNotify?: (msg: string) => void;
  onError?: (msg: string) => void;
}

const APPROVAL_BADGE: Record<ProcurementApprovalStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 ring-slate-300',
  pending: 'bg-amber-50 text-amber-800 ring-amber-300',
  approved: 'bg-sky-50 text-sky-800 ring-sky-300',
  received: 'bg-indigo-50 text-indigo-800 ring-indigo-300',
  paid: 'bg-emerald-50 text-emerald-800 ring-emerald-300',
  rejected: 'bg-red-50 text-red-700 ring-red-300',
};

function ApprovalBadge({ status }: { status?: ProcurementApprovalStatus }) {
  const st: ProcurementApprovalStatus = status || 'draft';
  return (
    <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${APPROVAL_BADGE[st]}`}>
      {PROCUREMENT_APPROVAL_LABEL[st]}
    </span>
  );
}

export default function ProcurementModule({
  store,
  canManage,
  isAdmin,
  currentUser,
  initialDraft,
  onClearInitialDraft,
  onRecordSaved,
  onReceiveToInventory,
  onNotify,
  onError,
}: ProcurementModuleProps) {
  const [localToast, setLocalToast] = useState<string>('');
  const showToast = useCallback(
    (m: string) => {
      if (onNotify) {
        onNotify(m);
      } else {
        setLocalToast(m);
        window.setTimeout(() => setLocalToast(''), 4000);
      }
    },
    [onNotify],
  );
  const showError = useCallback(
    (m: string) => {
      if (onError) {
        onError(m);
      } else if (onNotify) {
        onNotify(m);
      } else {
        setLocalToast(m);
        window.setTimeout(() => setLocalToast(''), 5000);
      }
    },
    [onError, onNotify],
  );

  const { config, vendors, projects, records } = store;
  const [view, setView] = useState<View>(() =>
    initialDraft ? { kind: 'wizard', draft: initialDraft, isNew: true } : { kind: 'dashboard' },
  );
  const [tab, setTab] = useState<Tab>('records');
  const [seenInitialDraftId, setSeenInitialDraftId] = useState<string | null>(initialDraft?.id ?? null);

  if (initialDraft && initialDraft.id !== seenInitialDraftId) {
    setSeenInitialDraftId(initialDraft.id);
    setView({ kind: 'wizard', draft: initialDraft, isNew: true });
  } else if (!initialDraft && seenInitialDraftId !== null) {
    setSeenInitialDraftId(null);
  }

  const myEmail = (currentUser.email || '').trim().toLowerCase();

  const canViewIdCardFor = useCallback(
    (r: ProcurementRecord): boolean => {
      if (canManage) return true;
      const owner = (r.createdByEmail || '').trim().toLowerCase();
      return !!myEmail && owner === myEmail;
    },
    [canManage, myEmail],
  );

  // โหลดสำเนาบัตรประชาชนจาก subcollection /private/id_card เฉพาะเจ้าของชุดเอกสารหรือเจ้าหน้าที่พัสดุ
  const [privateIdCards, setPrivateIdCards] = useState<Record<string, string>>({});
  const openRecordId = view.kind === 'print' ? view.recordId : view.kind === 'wizard' ? view.draft.id : '';
  useEffect(() => {
    if (!openRecordId) return;
    const rec = records.find((x) => x.id === openRecordId);
    if (!rec || !canViewIdCardFor(rec) || rec.idCardImage || openRecordId in privateIdCards) return;
    let cancelled = false;
    void store.loadPrivateIdCard(openRecordId).then((img) => {
      if (cancelled) return;
      setPrivateIdCards((prev) => ({ ...prev, [openRecordId]: img }));
      if (img) {
        setView((curr) =>
          curr.kind === 'wizard' && curr.draft.id === openRecordId && !curr.draft.idCardImage
            ? { ...curr, draft: { ...curr.draft, idCardImage: img } }
            : curr,
        );
      }
    });
    return () => { cancelled = true; };
  }, [openRecordId, records, canViewIdCardFor, privateIdCards, store]);

  const canEditRecord = useCallback(
    (r: ProcurementRecord): boolean => {
      if (canManage) return true;
      const owner = (r.createdByEmail || '').trim().toLowerCase();
      const st = r.approvalStatus || 'draft';
      return !!myEmail && owner === myEmail && (st === 'draft' || st === 'rejected');
    },
    [canManage, myEmail],
  );

  const makeNewRecord = useCallback(
    (type: ProcurementType): ProcurementRecord => {
      const base = newRecordFromHistory(config, type, records, myEmail);
      return {
        ...base,
        requester: base.requester.name ? base.requester : { name: currentUser.name, position: `ครู${config.schoolName}` },
        approvalStatus: 'draft',
        createdByEmail: myEmail,
        createdByName: currentUser.name,
      };
    },
    [config, records, currentUser.name, myEmail],
  );

  const saveRecord = useCallback(
    async (r: ProcurementRecord) => {
      const nextStatus: ProcurementApprovalStatus =
        !canManage && r.approvalStatus === 'rejected'
          ? 'draft'
          : (r.approvalStatus || 'draft');
      const stamped: ProcurementRecord = {
        ...r,
        createdByEmail: r.createdByEmail || myEmail,
        createdByName: r.createdByName || currentUser.name,
        approvalStatus: nextStatus,
        updatedAt: new Date().toISOString(),
      };
      return store.saveRecord(stamped);
    },
    [store, myEmail, currentUser.name, canManage],
  );

  const setConfigCompat: Setter<SchoolConfig> = useCallback(
    (v) => {
      const next = typeof v === 'function' ? v(config) : v;
      void store.saveConfig(next);
    },
    [config, store],
  );

  const setVendorsCompat: Setter<Vendor[]> = useCallback(
    (v) => {
      const next = typeof v === 'function' ? v(vendors) : v;
      const nextIds = new Set(next.map((x) => x.id));
      for (const old of vendors) {
        if (!nextIds.has(old.id)) void store.deleteVendor(old.id);
      }
      const prevMap = new Map(vendors.map((x) => [x.id, x]));
      for (const item of next) {
        const prev = prevMap.get(item.id);
        if (!prev || JSON.stringify(prev) !== JSON.stringify(item)) {
          void store.saveVendor(item);
        }
      }
    },
    [vendors, store],
  );

  const setProjectsCompat: Setter<Project[]> = useCallback(
    (v) => {
      const next = typeof v === 'function' ? v(projects) : v;
      const nextIds = new Set(next.map((x) => x.id));
      for (const old of projects) {
        if (!nextIds.has(old.id)) void store.deleteProject(old.id);
      }
      const prevMap = new Map(projects.map((x) => [x.id, x]));
      for (const item of next) {
        const prev = prevMap.get(item.id);
        if (!prev || JSON.stringify(prev) !== JSON.stringify(item)) {
          void store.saveProject(item);
        }
      }
    },
    [projects, store],
  );

  const setRecordsCompat: Setter<ProcurementRecord[]> = useCallback(
    (v) => {
      const next = typeof v === 'function' ? v(records) : v;
      const nextIds = new Set(next.map((x) => x.id));
      for (const old of records) {
        if (!nextIds.has(old.id)) void store.deleteRecord(old.id);
      }
      const prevMap = new Map(records.map((x) => [x.id, x]));
      for (const item of next) {
        const prev = prevMap.get(item.id);
        if (!prev || JSON.stringify(prev) !== JSON.stringify(item)) {
          void saveRecord(item);
        }
      }
    },
    [records, store, saveRecord],
  );

  const loadSample = async () => {
    const s = buildSampleData(config);
    await store.importBundle({
      projects: [s.project],
      vendors: s.vendors,
      records: [
        {
          ...s.record,
          approvalStatus: 'approved',
          createdByEmail: myEmail,
          createdByName: currentUser.name,
        },
      ],
    });
    showToast('โหลดข้อมูลตัวอย่างจากชุดเบิกจริงแล้ว');
  };

  if (view.kind === 'print') {
    const rawRecord = records.find((r) => r.id === view.recordId);
    if (!rawRecord) {
      return (
        <div className="flex min-h-[320px] flex-col items-center justify-center gap-4 rounded-2xl bg-slate-50 font-sans">
          <p className="text-slate-600">ไม่พบชุดเอกสารนี้ (อาจถูกลบแล้ว)</p>
          <Button variant="primary" icon={<ArrowLeft size={16} />} onClick={() => setView({ kind: 'dashboard' })}>กลับรายการ</Button>
        </div>
      );
    }
    const allowIdCard = canViewIdCardFor(rawRecord);
    const hydratedIdCard = allowIdCard ? (rawRecord.idCardImage || privateIdCards[rawRecord.id] || '') : '';
    const record: ProcurementRecord = { ...rawRecord, idCardImage: hydratedIdCard };
    return (
      <DocumentPrintView
        record={record}
        config={config}
        vendor={vendors.find((v) => v.id === record.vendorId)}
        project={projects.find((p) => p.id === record.projectId)}
        budget={budgetForRecord(record, projects, records)}
        activitySpent={activitySpentFor(record, records)}
        initialStage={view.stage}
        canEdit={canEditRecord(record)}
        canViewIdCard={allowIdCard}
        onChange={(r) => {
          void saveRecord(r);
        }}
        onBack={() => setView({ kind: 'dashboard' })}
        onEdit={() => setView({ kind: 'wizard', draft: structuredClone(record), isNew: false })}
      />
    );
  }

  return (
    <div className="font-sans text-slate-900">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <button type="button" onClick={() => setView({ kind: 'dashboard' })} className="flex min-w-0 items-center gap-3 text-left">
          <img src={`${import.meta.env.BASE_URL}images/garuda.png`} alt="" className="h-9 w-auto shrink-0" />
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold leading-tight text-slate-900">ระบบจัดซื้อจัดจ้างและเบิกจ่ายงบประมาณ (ครบ 3 ช่วง)</div>
            <div className="truncate text-xs text-slate-500">
              {config.schoolName} สังกัด {config.affiliationShort} · แยกไฟล์ Word 3 ช่วงตามระเบียบ
            </div>
          </div>
        </button>
        <div className="flex flex-wrap gap-2">
          {view.kind === 'dashboard' && (
            <Button variant="primary" icon={<FilePlus2 size={16} />} onClick={() => setView({ kind: 'wizard', draft: makeNewRecord('BUY'), isNew: true })}>
              สร้างชุดเอกสารใหม่
            </Button>
          )}
        </div>
      </div>

      <div>
        {view.kind === 'dashboard' ? (
          <Dashboard
            tab={tab}
            setTab={setTab}
            config={config}
            setConfig={setConfigCompat}
            vendors={vendors}
            setVendors={setVendorsCompat}
            projects={projects}
            setProjects={setProjectsCompat}
            records={records}
            setRecords={setRecordsCompat}
            canManage={canManage}
            isAdmin={isAdmin}
            canEditRecord={canEditRecord}
            currentUser={currentUser}
            onEdit={(r, step) => setView({ kind: 'wizard', draft: structuredClone(r), isNew: false, step })}
            onPrint={(r, stage) => setView({ kind: 'print', recordId: r.id, stage })}
            onNew={(type) => setView({ kind: 'wizard', draft: makeNewRecord(type), isNew: true })}
            onLoadSample={() => {
              void loadSample();
            }}
            onImportBundle={async (bundle) => {
              await store.importBundle(bundle);
            }}
            onReceiveToInventory={onReceiveToInventory}
            showToast={showToast}
          />
        ) : (
          <Wizard
            key={view.draft.id}
            initial={view.draft}
            isNew={view.isNew}
            initialStep={view.step}
            canManage={canManage}
            onAutosave={(r) => {
              if (!view.isNew) void saveRecord(r);
            }}
            config={config}
            vendors={vendors}
            setVendors={setVendorsCompat}
            projects={projects}
            setProjects={setProjectsCompat}
            records={records}
            onCancel={() => {
              onClearInitialDraft?.();
              setView({ kind: 'dashboard' });
            }}
            onSave={async (r, thenPrint) => {
              try {
                const saved = await saveRecord(r);
                onRecordSaved?.(saved);
                setView(thenPrint ? { kind: 'print', recordId: saved.id } : { kind: 'dashboard' });
                onClearInitialDraft?.();
                showToast('บันทึกชุดเอกสารแล้ว');
              } catch (err) {
                console.error('[ProcurementModule] saveRecord failed:', err);
                const msg = err instanceof Error ? err.message : 'ไม่สามารถบันทึกชุดเอกสารได้';
                showError(`บันทึกไม่สำเร็จ: ${msg}`);
              }
            }}
          />
        )}
      </div>
      {localToast && (
        <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg">
          {localToast}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

type Setter<T> = (v: T | ((prev: T) => T)) => void;

function Dashboard(props: {
  tab: Tab;
  setTab: (t: Tab) => void;
  config: SchoolConfig;
  setConfig: Setter<SchoolConfig>;
  vendors: Vendor[];
  setVendors: Setter<Vendor[]>;
  projects: Project[];
  setProjects: Setter<Project[]>;
  records: ProcurementRecord[];
  setRecords: Setter<ProcurementRecord[]>;
  canManage: boolean;
  isAdmin: boolean;
  canEditRecord: (r: ProcurementRecord) => boolean;
  currentUser: { name: string; email: string };
  onEdit: (r: ProcurementRecord, step?: number) => void;
  onPrint: (r: ProcurementRecord, stage?: FormStage) => void;
  onNew: (t: ProcurementType) => void;
  onLoadSample: () => void;
  onImportBundle: (bundle: { config?: Partial<SchoolConfig>; projects: Project[]; vendors: Vendor[]; records: ProcurementRecord[] }) => Promise<void>;
  onReceiveToInventory?: (record: ProcurementRecord) => void;
  showToast: (m: string) => void;
}) {
  const { records, projects, vendors } = props;
  const totalSpent = records
    .filter((r) => r.approvalStatus !== 'rejected')
    .reduce((s, r) => s + recordTotal(r), 0);
  const totalAllocated = projects.reduce((s, p) => s + p.allocated, 0);
  const totalUsed = projects.reduce((s, p) => s + projectUsed(p, records), 0);
  const pendingCount = records.filter((r) => r.approvalStatus === 'pending').length;

  const tabs: Array<{ id: Tab; label: string; icon: ReactNode; count?: number }> = [
    { id: 'records', label: 'รายการจัดซื้อจัดจ้าง', icon: <FileText size={16} />, count: records.length },
    { id: 'projects', label: 'งบประมาณโครงการ', icon: <FolderKanban size={16} />, count: projects.length },
    { id: 'vendors', label: 'ผู้ขาย / ผู้รับจ้าง', icon: <Store size={16} />, count: vendors.length },
    ...(props.canManage ? [{ id: 'settings' as Tab, label: 'ตั้งค่าบุคลากร & สำรองข้อมูล', icon: <Settings size={16} /> }] : []),
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat
          label="ชุดเอกสารทั้งหมด"
          value={`${records.length} ชุด`}
          sub={pendingCount > 0 ? `รออนุมัติ ${pendingCount} ชุด` : 'พร้อมพิมพ์ 3 ช่วง + แยก Word'}
          icon={<FileText size={18} />}
        />
        <Stat label="ยอดเบิกจ่ายรวม" value={`${formatMoney(totalSpent)} บาท`} icon={<Wallet size={18} />} />
        <Stat
          label="งบโครงการคงเหลือรวม"
          value={`${formatMoney(totalAllocated - totalUsed)} บาท`}
          sub={totalAllocated ? `จากงบจัดสรร ${formatMoney(totalAllocated)} บาท` : 'ยังไม่ได้เพิ่มโครงการ'}
          icon={<FolderKanban size={18} />}
        />
      </div>

      <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
        {tabs.map((t) => (
          <button
            type="button"
            key={t.id}
            onClick={() => props.setTab(t.id)}
            className={`flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
              props.tab === t.id ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.icon}
            {t.label}
            {t.count !== undefined && (
              <span className={`rounded-full px-1.5 text-xs ${props.tab === t.id ? 'bg-white/20' : 'bg-slate-100'}`}>{t.count}</span>
            )}
          </button>
        ))}
      </nav>

      {props.tab === 'records' && <RecordsTab {...props} />}
      {props.tab === 'projects' && <ProjectsTab {...props} />}
      {props.tab === 'vendors' && <VendorsTab vendors={vendors} setVendors={props.setVendors} records={records} canManage={props.canManage} />}
      {props.tab === 'settings' && props.canManage && <SettingsTab {...props} />}
    </div>
  );
}

function Stat({ label, value, sub, icon }: { label: string; value: string; sub?: string; icon: ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-center gap-2 text-sm text-slate-500">
        <span className="text-teal-700">{icon}</span>
        {label}
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function RecordsTab(props: Parameters<typeof Dashboard>[0]) {
  const { records, projects, vendors } = props;
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ProcurementType | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<ProcurementApprovalStatus | 'ALL'>('ALL');

  const filtered = records.filter((r) => {
    if (typeFilter !== 'ALL' && r.type !== typeFilter) return false;
    if (statusFilter !== 'ALL' && (r.approvalStatus || 'draft') !== statusFilter) return false;
    if (!query.trim()) return true;
    const vendor = vendors.find((v) => v.id === r.vendorId)?.name ?? '';
    const project = projects.find((p) => p.id === r.projectId)?.name ?? '';
    return [r.title, r.activityName, vendor, project, r.orderNo, r.procurementMemoNo, r.requester?.name || '']
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });

  const duplicate = (r: ProcurementRecord) => {
    const copy: ProcurementRecord = {
      ...structuredClone(r),
      id: uid(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      title: `${r.title} (สำเนา)`,
      approvalStatus: 'draft',
      approvalNote: '',
      approvedBy: '',
      approvedAt: '',
      syncedToInventory: false,
      createdByEmail: props.currentUser.email.toLowerCase(),
      createdByName: props.currentUser.name,
      idCardImage: '',
      deliveryPhotos: [],
      items: r.items.map((it) => ({ ...it, id: uid() })),
    };
    props.setRecords((list) => [copy, ...list]);
    props.showToast('ทำสำเนาเป็นฉบับร่างแล้ว');
  };

  const remove = (r: ProcurementRecord) => {
    if (!window.confirm(`ลบชุดเอกสาร "${r.title || 'ไม่มีชื่อ'}" ?\nลบแล้วกู้คืนไม่ได้ (ยกเว้นมีไฟล์สำรอง)`)) return;
    props.setRecords((list) => list.filter((x) => x.id !== r.id));
    props.showToast('ลบชุดเอกสารแล้ว');
  };

  const setApproval = (r: ProcurementRecord, status: ProcurementApprovalStatus, note?: string) => {
    const isSubmitOrDraft = status === 'draft' || status === 'pending';
    const next: ProcurementRecord = {
      ...r,
      approvalStatus: status,
      updatedAt: new Date().toISOString(),
    };
    if (note !== undefined) {
      next.approvalNote = note;
    } else if (!isSubmitOrDraft && r.approvalNote === undefined) {
      next.approvalNote = '';
    }
    if (!isSubmitOrDraft) {
      next.approvedBy = props.currentUser.name;
      next.approvedAt = new Date().toISOString();
    }
    props.setRecords((list) => list.map((x) => (x.id === r.id ? next : x)));
    props.showToast(`อัปเดตสถานะเป็น "${PROCUREMENT_APPROVAL_LABEL[status]}" แล้ว`);
  };

  return (
    <Card
      title="รายการจัดซื้อจัดจ้าง"
      icon={<FileText size={18} className="text-teal-700" />}
      actions={
        <>
          <Button icon={<Plus size={16} />} onClick={() => props.onNew('BUY')}>จัดซื้อ</Button>
          <Button icon={<Plus size={16} />} onClick={() => props.onNew('HIRE')}>จัดจ้าง</Button>
          <Button icon={<Plus size={16} />} onClick={() => props.onNew('CONTRACT_HIRE')}>จ้างเหมา</Button>
          <Button icon={<Plus size={16} />} onClick={() => props.onNew('ADVANCE_BUY')} title="ครูสำรองจ่ายซื้อจากหลายร้าน แล้วเบิกชดเชย">สำรองจ่าย</Button>
        </>
      }
    >
      {records.length === 0 ? (
        <EmptyState
          title="ยังไม่มีชุดเอกสาร"
          text="เริ่มจากเพิ่มโครงการและผู้ขายในแท็บด้านบน แล้วกด “สร้างชุดเอกสารใหม่” — หรือโหลดข้อมูลตัวอย่างจากชุดเบิกจริงปี 2569 เพื่อทดลองพิมพ์"
          action={
            props.canManage ? (
              <Button variant="primary" icon={<Sparkles size={16} />} onClick={props.onLoadSample}>โหลดข้อมูลตัวอย่าง</Button>
            ) : (
              <Button variant="primary" icon={<Plus size={16} />} onClick={() => props.onNew('BUY')}>เริ่มสร้างชุดจัดซื้อใหม่</Button>
            )
          }
        />
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row">
            <TextInput value={query} onChange={setQuery} placeholder="ค้นหาชื่องาน ผู้ขาย โครงการ เลขที่..." />
            <Select<ProcurementType | 'ALL'>
              value={typeFilter}
              onChange={setTypeFilter}
              className="sm:w-44"
              options={[
                { value: 'ALL', label: 'ทุกประเภท' },
                { value: 'BUY', label: 'จัดซื้อวัสดุ' },
                { value: 'HIRE', label: 'จัดจ้าง' },
                { value: 'CONTRACT_HIRE', label: 'จ้างเหมา' },
                { value: 'ADVANCE_BUY', label: 'จัดซื้อ (สำรองจ่าย)' },
              ]}
            />
            <Select<ProcurementApprovalStatus | 'ALL'>
              value={statusFilter}
              onChange={setStatusFilter}
              className="sm:w-48"
              options={[
                { value: 'ALL', label: 'ทุกสถานะอนุมัติ' },
                { value: 'draft', label: 'ฉบับร่าง' },
                { value: 'pending', label: 'รออนุมัติ' },
                { value: 'approved', label: 'อนุมัติแล้ว' },
                { value: 'received', label: 'ตรวจรับแล้ว' },
                { value: 'paid', label: 'เบิกจ่ายเสร็จสิ้น' },
                { value: 'rejected', label: 'ส่งกลับแก้ไข' },
              ]}
            />
          </div>
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead>
                <tr className="border-y border-slate-100 bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <th className="px-5 py-2.5">งาน / สถานะ / ความคืบหน้า (กดเพื่อพิมพ์ช่วงนั้น)</th>
                  <th className="px-3 py-2.5">ผู้ขาย/ผู้รับจ้าง</th>
                  <th className="px-3 py-2.5">ใบสั่ง</th>
                  <th className="px-3 py-2.5 text-right">จำนวนเงิน</th>
                  <th className="px-5 py-2.5 text-right">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => {
                  const project = projects.find((p) => p.id === r.projectId);
                  const vendor = vendors.find((v) => v.id === r.vendorId);
                  const editable = props.canEditRecord(r);
                  const st: ProcurementApprovalStatus = r.approvalStatus || 'draft';
                  return (
                    <tr key={r.id} className="align-top hover:bg-slate-50/60">
                      <td className="px-5 py-3">
                        <div className="flex items-start gap-2">
                          <div className="flex flex-col gap-1">
                            <TypeBadge type={r.type} />
                            <ApprovalBadge status={st} />
                          </div>
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900">{r.title || <em className="text-slate-400">ยังไม่ระบุชื่องาน</em>}</div>
                            <div className="mt-0.5 line-clamp-1 text-xs text-slate-500">
                              {project?.name ?? 'ยังไม่เลือกโครงการ'}
                              {r.requester?.name ? ` · ผู้ขอ: ${r.requester.name}` : ''}
                            </div>
                            {r.approvalNote && (
                              <div className="mt-0.5 text-xs text-amber-700">หมายเหตุ: {r.approvalNote}</div>
                            )}
                            <StagePills record={r} onPrint={(stage) => props.onPrint(r, stage)} />
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-slate-700">
                        {r.type === 'ADVANCE_BUY' ? (
                          <span>{r.advancePayer?.name || '—'} <span className="text-xs text-slate-400">(สำรองจ่าย)</span></span>
                        ) : (
                          vendor?.name ?? <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-600">
                        <div>{r.orderNo || '—'}</div>
                        <div className="text-xs text-slate-400">{formatThaiDateShort(r.orderDate || r.requestDate)}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-medium tabular-nums">{formatMoney(recordTotal(r))}</td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap justify-end gap-1">
                          <Button variant="primary" className="!px-2.5 !py-1.5" icon={<Printer size={15} />} onClick={() => props.onPrint(r)}>
                            พิมพ์
                          </Button>
                          {editable && (
                            <Button className="!px-2.5 !py-1.5" title="กรอกรายงานผลหลังจบกิจกรรม" icon={<ClipboardCheck size={15} />} onClick={() => props.onEdit(r, 5)}>
                              สรุป
                            </Button>
                          )}
                          {!props.canManage && editable && (st === 'draft' || st === 'rejected') && (
                            <Button
                              className="!px-2.5 !py-1.5"
                              title="ส่งให้เจ้าหน้าที่พัสดุ/ผอ. ตรวจสอบและอนุมัติ"
                              icon={<Send size={14} />}
                              onClick={() => setApproval(r, 'pending')}
                            >
                              ส่งอนุมัติ
                            </Button>
                          )}
                          {props.canManage && (st === 'draft' || st === 'rejected' || st === 'pending') && (
                            <>
                              <Button
                                className="!px-2.5 !py-1.5"
                                title="อนุมัติจัดซื้อ/จัดจ้าง"
                                icon={<CheckCircle2 size={14} />}
                                onClick={() => setApproval(r, 'approved', '')}
                              >
                                อนุมัติ
                              </Button>
                              {st === 'pending' && (
                                <Button
                                  variant="danger"
                                  className="!px-2 !py-1.5"
                                  title="ส่งกลับให้ผู้ขอแก้ไข"
                                  icon={<RotateCcw size={14} />}
                                  onClick={() => {
                                    const note = window.prompt('ระบุสิ่งที่ต้องแก้ไข (ถ้ามี):', r.approvalNote || '');
                                    if (note !== null) setApproval(r, 'rejected', note);
                                  }}
                                />
                              )}
                            </>
                          )}
                          {props.canManage && st === 'approved' && (
                            <Button className="!px-2.5 !py-1.5" onClick={() => setApproval(r, 'received')}>
                              ตรวจรับแล้ว
                            </Button>
                          )}
                          {props.canManage && st === 'received' && (
                            <Button className="!px-2.5 !py-1.5" onClick={() => setApproval(r, 'paid')}>
                              เบิกจ่ายแล้ว
                            </Button>
                          )}
                          {props.canManage && isBuyType(r.type) && props.onReceiveToInventory && (st === 'approved' || st === 'received' || st === 'paid') && (
                            <Button
                              className="!px-2.5 !py-1.5"
                              title={r.syncedToInventory ? 'รับเข้าคลังแล้ว (กดเพื่อรับเพิ่ม)' : 'นำรายการที่ซื้อเข้าระบบคลังวัสดุ / ทะเบียนครุภัณฑ์'}
                              icon={<PackagePlus size={14} />}
                              onClick={() => props.onReceiveToInventory?.(r)}
                            >
                              {r.syncedToInventory ? 'เข้าคลังแล้ว' : 'รับเข้าคลัง'}
                            </Button>
                          )}
                          {editable && <Button variant="ghost" className="!px-2 !py-1.5" title="แก้ไข" icon={<Pencil size={15} />} onClick={() => props.onEdit(r)} />}
                          <Button variant="ghost" className="!px-2 !py-1.5" title="ทำสำเนา" icon={<Copy size={15} />} onClick={() => duplicate(r)} />
                          {editable && <Button variant="danger" className="!px-2 !py-1.5" title="ลบ" icon={<Trash2 size={15} />} onClick={() => remove(r)} />}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-500">ไม่พบรายการที่ตรงกับการค้นหา</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <div className="text-base font-semibold text-slate-800">{title}</div>
      <p className="max-w-md text-sm text-slate-500">{text}</p>
      {action}
    </div>
  );
}

// ---------------------------------------------------------------------------
// โครงการ / งบประมาณ
// ---------------------------------------------------------------------------

function ProjectsTab(props: Parameters<typeof Dashboard>[0]) {
  const { projects, records } = props;
  const [editing, setEditing] = useState<Project | null>(null);

  const save = (p: Project) => {
    props.setProjects((list) => (list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? p : x)) : [...list, p]));
    setEditing(null);
  };
  const remove = (p: Project) => {
    const used = records.filter((r) => r.projectId === p.id).length;
    if (used) {
      window.alert(`โครงการนี้ถูกใช้ใน ${used} ชุดเอกสาร — ย้ายชุดเอกสารไปโครงการอื่นก่อนลบ`);
      return;
    }
    if (window.confirm(`ลบโครงการ "${p.name}" ?`)) props.setProjects((list) => list.filter((x) => x.id !== p.id));
  };

  return (
    <Card
      title="ยอดงบประมาณคงเหลือรายโครงการ"
      icon={<FolderKanban size={18} className="text-teal-700" />}
      actions={props.canManage ? <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEditing(emptyProject())}>เพิ่มโครงการ</Button> : undefined}
    >
      {projects.length === 0 ? (
        <EmptyState title="ยังไม่มีโครงการ" text="เพิ่มโครงการตามแผนปฏิบัติการพร้อมงบที่ได้รับจัดสรร ระบบจะหักยอดที่เบิกจ่ายให้อัตโนมัติ" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {projects.map((p) => {
            const used = projectUsed(p, records);
            const bal = calculateBudgetBalance(p.allocated, used, 0);
            const count = records.filter((r) => r.projectId === p.id).length;
            return (
              <div key={p.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium leading-snug">{p.name}</div>
                    <div className="mt-1 text-xs text-slate-500">
                      ปีการศึกษา {p.academicYear} · {BUDGET_SOURCE_LABEL[p.budgetSource]} · {count} ชุดเอกสาร
                      {p.owner && ` · ${p.owner}`}
                    </div>
                  </div>
                  {props.canManage && (
                    <div className="flex shrink-0 gap-1">
                      <Button variant="ghost" className="!p-1.5" title="แก้ไข" icon={<Pencil size={15} />} onClick={() => setEditing(p)} />
                      <Button variant="danger" className="!p-1.5" title="ลบ" icon={<Trash2 size={15} />} onClick={() => remove(p)} />
                    </div>
                  )}
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <div className="text-xs text-slate-500">งบจัดสรร</div>
                    <div className="font-semibold tabular-nums">{formatMoney(p.allocated)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">ใช้ไป</div>
                    <div className="font-semibold tabular-nums text-slate-600">{formatMoney(used)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">คงเหลือ</div>
                    <div className={`font-semibold tabular-nums ${bal.available < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                      {formatMoney(bal.available)}
                    </div>
                  </div>
                </div>
                <div className="mt-3">
                  <BudgetBar balance={calculateBudgetBalance(p.allocated, 0, used)} />
                </div>
              </div>
            );
          })}
        </div>
      )}
      {editing && <ProjectForm project={editing} onCancel={() => setEditing(null)} onSave={save} />}
    </Card>
  );
}

function ProjectForm({ project, onSave, onCancel }: { project: Project; onSave: (p: Project) => void; onCancel: () => void }) {
  const [p, setP] = useState(project);
  const set = <K extends keyof Project>(k: K, v: Project[K]) => setP((x) => ({ ...x, [k]: v }));
  return (
    <Modal
      title={project.name ? 'แก้ไขโครงการ' : 'เพิ่มโครงการ'}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>ยกเลิก</Button>
          <Button variant="primary" icon={<Save size={16} />} disabled={!p.name.trim()} onClick={() => onSave(p)}>บันทึก</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="ชื่อโครงการ" className="sm:col-span-2">
          <TextInput value={p.name} onChange={(v) => set('name', v)} placeholder="โครงการ..." />
        </Field>
        <Field label="ปีการศึกษา">
          <TextInput value={p.academicYear} onChange={(v) => set('academicYear', v)} />
        </Field>
        <Field label="แหล่งงบประมาณ">
          <Select<BudgetSource>
            value={p.budgetSource}
            onChange={(v) => set('budgetSource', v)}
            options={Object.entries(BUDGET_SOURCE_LABEL).map(([value, label]) => ({ value: value as BudgetSource, label }))}
          />
        </Field>
        <Field label="งบประมาณที่ได้รับจัดสรร (บาท)">
          <NumberInput value={p.allocated} min={0} onChange={(v) => set('allocated', v)} />
        </Field>
        <Field label="ใช้ไปแล้วก่อนเริ่มใช้ระบบ (บาท)" hint="ยอดยกมาที่ไม่ได้บันทึกในระบบนี้">
          <NumberInput value={p.usedBeforeSystem} min={0} onChange={(v) => set('usedBeforeSystem', v)} />
        </Field>
        <Field label="ผู้รับผิดชอบโครงการ" className="sm:col-span-2">
          <TextInput value={p.owner} onChange={(v) => set('owner', v)} />
        </Field>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// ผู้ขาย / ผู้รับจ้าง
// ---------------------------------------------------------------------------

function VendorsTab({ vendors, setVendors, records, canManage }: { vendors: Vendor[]; setVendors: Setter<Vendor[]>; records: ProcurementRecord[]; canManage: boolean }) {
  const [editing, setEditing] = useState<Vendor | null>(null);
  const save = (v: Vendor) => {
    setVendors((list) => (list.some((x) => x.id === v.id) ? list.map((x) => (x.id === v.id ? v : x)) : [...list, v]));
    setEditing(null);
  };
  const remove = (v: Vendor) => {
    const used = records.filter((r) => r.vendorId === v.id).length;
    if (used) {
      window.alert(`ผู้ขายนี้ถูกใช้ใน ${used} ชุดเอกสาร — ลบไม่ได้`);
      return;
    }
    if (window.confirm(`ลบ "${v.name}" ?`)) setVendors((list) => list.filter((x) => x.id !== v.id));
  };
  return (
    <Card
      title="ฐานข้อมูลผู้ขาย / ผู้รับจ้าง"
      icon={<Store size={18} className="text-teal-700" />}
      actions={canManage ? <Button variant="primary" icon={<Plus size={16} />} onClick={() => setEditing(emptyVendor())}>เพิ่มผู้ขาย/ผู้รับจ้าง</Button> : undefined}
    >
      {vendors.length === 0 ? (
        <EmptyState title="ยังไม่มีผู้ขาย/ผู้รับจ้าง" text="บันทึกครั้งเดียว ใช้ซ้ำได้ทุกชุดเอกสาร ทั้งที่อยู่ เลขผู้เสียภาษี และบัญชีธนาคาร" />
      ) : (
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-y border-slate-100 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <th className="px-5 py-2.5">ชื่อ</th>
                <th className="px-3 py-2.5">ประเภท</th>
                <th className="px-3 py-2.5">เลขผู้เสียภาษี</th>
                <th className="px-3 py-2.5">ที่อยู่ / โทร</th>
                <th className="px-5 py-2.5 text-right">จัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {vendors.map((v) => (
                <tr key={v.id} className="align-top">
                  <td className="px-5 py-3">
                    <div className="font-medium">{v.name}</div>
                    {v.representative && <div className="text-xs text-slate-500">{v.representativeTitle} {v.representative}</div>}
                  </td>
                  <td className="px-3 py-3 text-slate-600">{VENDOR_KIND_LABEL[v.kind]}</td>
                  <td className="px-3 py-3 tabular-nums text-slate-600">{v.taxId || '—'}</td>
                  <td className="px-3 py-3 text-slate-600">
                    <div className="line-clamp-2">{v.address || '—'}</div>
                    <div className="text-xs text-slate-400">{[v.phone, v.mobile].filter(Boolean).join(', ')}</div>
                  </td>
                  <td className="px-5 py-3">
                    {canManage && (
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" className="!p-1.5" title="แก้ไข" icon={<Pencil size={15} />} onClick={() => setEditing(v)} />
                        <Button variant="danger" className="!p-1.5" title="ลบ" icon={<Trash2 size={15} />} onClick={() => remove(v)} />
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <VendorForm vendor={editing} onCancel={() => setEditing(null)} onSave={save} />}
    </Card>
  );
}

function VendorForm({ vendor, onSave, onCancel }: { vendor: Vendor; onSave: (v: Vendor) => void; onCancel: () => void }) {
  const [v, setV] = useState(vendor);
  const set = <K extends keyof Vendor>(k: K, val: Vendor[K]) => setV((x) => ({ ...x, [k]: val }));
  const isPerson = v.kind === 'PERSON';
  return (
    <Modal
      wide
      title={vendor.name ? 'แก้ไขผู้ขาย/ผู้รับจ้าง' : 'เพิ่มผู้ขาย/ผู้รับจ้าง'}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>ยกเลิก</Button>
          <Button variant="primary" icon={<Save size={16} />} disabled={!v.name.trim()} onClick={() => onSave(v)}>บันทึก</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="ประเภท">
          <Select<VendorKind>
            value={v.kind}
            onChange={(k) => set('kind', k)}
            options={Object.entries(VENDOR_KIND_LABEL).map(([value, label]) => ({ value: value as VendorKind, label }))}
          />
        </Field>
        <Field label={isPerson ? 'ชื่อ-สกุล (มีคำนำหน้า)' : 'ชื่อร้าน / บริษัท'}>
          <TextInput value={v.name} onChange={(x) => set('name', x)} placeholder={isPerson ? 'นาย...' : 'ร้าน... / บริษัท ... จำกัด'} />
        </Field>
        {!isPerson && (
          <>
            <Field label="ผู้มีอำนาจลงนาม (ชื่อ-สกุล)">
              <TextInput value={v.representative} onChange={(x) => set('representative', x)} />
            </Field>
            <Field label="ตำแหน่งผู้ลงนาม">
              <TextInput value={v.representativeTitle} onChange={(x) => set('representativeTitle', x)} placeholder="ผู้จัดการ / เจ้าของร้าน" />
            </Field>
          </>
        )}
        {isPerson && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="อายุ (ปี)">
              <TextInput value={v.age} onChange={(x) => set('age', x)} />
            </Field>
            <Field label="สัญชาติ">
              <TextInput value={v.nationality} onChange={(x) => set('nationality', x)} />
            </Field>
          </div>
        )}
        <Field label={isPerson ? 'เลขประจำตัวประชาชน / ผู้เสียภาษี' : 'เลขประจำตัวผู้เสียภาษี'}>
          <TextInput value={v.taxId} onChange={(x) => set('taxId', x)} />
        </Field>
        <Field label="ทะเบียนการค้าเลขที่ (ถ้ามี)">
          <TextInput value={v.tradeRegNo ?? ''} onChange={(x) => set('tradeRegNo', x)} />
        </Field>
        <Field label="ที่อยู่" className="sm:col-span-2">
          <TextInput value={v.address} onChange={(x) => set('address', x)} />
        </Field>
        <Field label="โทรศัพท์">
          <TextInput value={v.phone} onChange={(x) => set('phone', x)} />
        </Field>
        <Field label="โทรศัพท์มือถือ">
          <TextInput value={v.mobile} onChange={(x) => set('mobile', x)} />
        </Field>
        <div className="sm:col-span-2 border-t border-slate-100 pt-2 text-sm font-medium text-slate-700">บัญชีรับเงิน (ใบสั่งซื้อ/สั่งจ้าง)</div>
        <Field label="เลขที่บัญชี">
          <TextInput value={v.bankAccountNo} onChange={(x) => set('bankAccountNo', x)} />
        </Field>
        <Field label="ชื่อบัญชี">
          <TextInput value={v.bankAccountName} onChange={(x) => set('bankAccountName', x)} />
        </Field>
        <Field label="ธนาคาร">
          <TextInput value={v.bankName} onChange={(x) => set('bankName', x)} />
        </Field>
        <Field label="สาขา">
          <TextInput value={v.bankBranch} onChange={(x) => set('bankBranch', x)} />
        </Field>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// ตั้งค่าบุคลากร + สำรองข้อมูล
// ---------------------------------------------------------------------------

function SettingsTab(props: Parameters<typeof Dashboard>[0]) {
  const { config, setConfig } = props;
  const fileRef = useRef<HTMLInputElement>(null);
  const [draftConfig, setDraftConfig] = useState<SchoolConfig>(config);
  const [officerEmailsDraft, setOfficerEmailsDraft] = useState<string>(() => (config.officerEmails ?? []).join('\n'));
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) {
      setDraftConfig(config);
      setOfficerEmailsDraft((config.officerEmails ?? []).join('\n'));
    }
  }, [config, dirty]);

  const setDraft = (updater: (c: SchoolConfig) => SchoolConfig) => {
    setDirty(true);
    setDraftConfig(updater);
  };
  const setPerson = (k: keyof SchoolConfig, field: keyof Person, v: string) =>
    setDraft((c) => ({ ...c, [k]: { ...(c[k] as Person), [field]: v } }));
  const people: Array<[keyof SchoolConfig, string]> = [
    ['director', 'ผู้อำนวยการโรงเรียน'],
    ['deputyDirector', 'รองผู้อำนวยการ (ว่างได้)'],
    ['headOfficer', 'หัวหน้าเจ้าหน้าที่พัสดุ'],
    ['officer', 'เจ้าหน้าที่พัสดุ'],
    ['planHead', 'หัวหน้างานแผนงาน'],
    ['financeOfficer', 'เจ้าหน้าที่การเงิน'],
    ['generalAdminHead', 'หัวหน้ากลุ่มบริหารงานทั่วไป'],
  ];

  const saveSettings = () => {
    if (props.isAdmin) {
      const emails = [
        ...new Set(
          officerEmailsDraft
            .split(/[\n,;]+/)
            .map((s) => s.trim().toLowerCase())
            .filter((s) => s.includes('@')),
        ),
      ];
      setConfig({
        ...draftConfig,
        officerEmails: emails,
      });
    } else {
      const next: SchoolConfig = { ...draftConfig };
      delete next.officerEmails;
      setConfig(next);
    }
    setDirty(false);
    props.showToast('บันทึกการตั้งค่าแล้ว');
  };

  const resetSignersOnly = () => {
    if (!window.confirm('คืนค่าเฉพาะรายชื่อผู้ลงนาม 7 ตำแหน่งเป็นค่าเริ่มต้น? (ข้อมูลโรงเรียนและอีเมลสิทธิ์จะยังคงเดิม)')) return;
    setDraft((c) => ({
      ...c,
      director: { ...DEFAULT_SCHOOL_CONFIG.director },
      deputyDirector: { ...DEFAULT_SCHOOL_CONFIG.deputyDirector },
      headOfficer: { ...DEFAULT_SCHOOL_CONFIG.headOfficer },
      officer: { ...DEFAULT_SCHOOL_CONFIG.officer },
      planHead: { ...DEFAULT_SCHOOL_CONFIG.planHead },
      financeOfficer: { ...DEFAULT_SCHOOL_CONFIG.financeOfficer },
      generalAdminHead: { ...DEFAULT_SCHOOL_CONFIG.generalAdminHead },
    }));
  };

  const exportAll = () =>
    downloadJson(`kmd-procurement-backup-${new Date().toISOString().slice(0, 10)}.json`, {
      version: 1,
      config,
      vendors: props.vendors,
      projects: props.projects,
      records: props.records,
    });

  const importAll = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.records) || !Array.isArray(data.vendors) || !Array.isArray(data.projects)) throw new Error();
      if (!window.confirm(`นำเข้าข้อมูลสำรอง (${data.records.length} ชุดเอกสาร, ${data.projects.length} โครงการ, ${data.vendors.length} ผู้ขาย) เข้าสู่ฐานข้อมูลโรงเรียน?`)) return;
      await props.onImportBundle({
        config: props.isAdmin && data.config ? data.config : undefined,
        projects: data.projects,
        vendors: data.vendors,
        records: data.records,
      });
      props.showToast('นำเข้าข้อมูลเข้าฐานข้อมูลโรงเรียนเรียบร้อยแล้ว');
    } catch {
      window.alert('ไฟล์สำรองไม่ถูกต้อง');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-3 shadow-xs">
        <span className={`text-sm ${dirty ? 'font-medium text-amber-700' : 'text-slate-500'}`}>
          {dirty ? 'มีการแก้ไขที่ยังไม่บันทึก — กด "บันทึกการตั้งค่า" เพื่อบันทึกลงฐานข้อมูล' : 'ข้อมูลการตั้งค่าตรงกับฐานข้อมูลล่าสุด'}
        </span>
        <Button variant="primary" icon={<Save size={16} />} disabled={!dirty} onClick={saveSettings}>
          บันทึกการตั้งค่า
        </Button>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="บุคลากรผู้ลงนามในเอกสาร" icon={<Users size={18} className="text-teal-700" />} className="lg:col-span-2">
          <div className="space-y-4">
            {people.map(([k, label]) => {
              const person = (draftConfig[k] as Person | undefined) ?? { name: '', position: '' };
              return (
                <div key={k} className="grid gap-3 sm:grid-cols-[180px_1fr_1fr] sm:items-end">
                  <div className="text-sm font-medium text-slate-700 sm:pb-2.5">{label}</div>
                  <Field label="ชื่อ-สกุล">
                    <TextInput value={person.name} onChange={(v) => setPerson(k, 'name', v)} />
                  </Field>
                  <Field label="ตำแหน่งที่พิมพ์ใต้ลายเซ็น">
                    <TextInput value={person.position} onChange={(v) => setPerson(k, 'position', v)} />
                  </Field>
                </div>
              );
            })}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={resetSignersOnly}>
                คืนค่าเริ่มต้น (เฉพาะ 7 ตำแหน่ง)
              </Button>
              <Button variant="primary" icon={<Save size={16} />} disabled={!dirty} onClick={saveSettings}>
                บันทึกการตั้งค่า
              </Button>
            </div>
          </div>
        </Card>
        <TeachersCard config={draftConfig} setConfig={(v) => {
          setDirty(true);
          setDraftConfig((prev) => (typeof v === 'function' ? v(prev) : v));
        }} />
        <Card title="รูปแบบเอกสาร" icon={<Settings size={18} className="text-teal-700" />} className="lg:col-span-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!draftConfig.showDeputy} onChange={(e) => setDraft((c) => ({ ...c, showDeputy: e.target.checked }))} className="size-4 accent-teal-700" />
            แสดงช่องความเห็น/ลงนามรองผู้อำนวยการ (แบบฟอร์มปี 2569 ไม่มี)
          </label>
        </Card>
        <div className="space-y-6">
          <Card title="ข้อมูลโรงเรียน" icon={<Building2 size={18} className="text-teal-700" />}>
            <div className="space-y-3">
              <Field label="ชื่อโรงเรียน">
                <TextInput value={draftConfig.schoolName} onChange={(v) => setDraft((c) => ({ ...c, schoolName: v }))} />
              </Field>
              <Field label="สังกัด (ย่อ)">
                <TextInput value={draftConfig.affiliationShort} onChange={(v) => setDraft((c) => ({ ...c, affiliationShort: v }))} />
              </Field>
              <Field label="ที่อยู่">
                <TextInput value={draftConfig.address} onChange={(v) => setDraft((c) => ({ ...c, address: v }))} />
              </Field>
              <Field label="โทรศัพท์">
                <TextInput value={draftConfig.phone} onChange={(v) => setDraft((c) => ({ ...c, phone: v }))} />
              </Field>
              <Field label="รหัสหนังสือ" hint="เช่น ศธ.04024.137">
                <TextInput value={draftConfig.docPrefix} onChange={(v) => setDraft((c) => ({ ...c, docPrefix: v }))} />
              </Field>
            </div>
          </Card>
          <Card title="สิทธิ์เจ้าหน้าที่พัสดุ (Firestore)" icon={<Users size={18} className="text-teal-700" />}>
            <p className="mb-2 text-xs text-slate-500">
              ระบุอีเมล Google ของเจ้าหน้าที่พัสดุ / หัวหน้าเจ้าหน้าที่ / ผอ. (บรรทัดละ 1 อีเมล) เพื่อให้มีสิทธิ์อนุมัติ คุมคลัง และตรวจนับร่วมกับแอดมิน
            </p>
            <textarea
              rows={4}
              disabled={!props.isAdmin}
              value={officerEmailsDraft}
              onChange={(e) => {
                if (props.isAdmin) {
                  setDirty(true);
                  setOfficerEmailsDraft(e.target.value);
                }
              }}
              placeholder="officer@gmail.com&#10;director@gmail.com"
              className={`${inputCls} font-mono text-xs`}
            />
            {!props.isAdmin && <p className="mt-1.5 text-xs text-amber-700">เฉพาะแอดมินเท่านั้นที่แก้ไขรายชื่ออีเมลสิทธิ์ได้</p>}
          </Card>
          <Card title="สำรอง & ย้ายข้อมูล (.json)" icon={<Download size={18} className="text-teal-700" />}>
            <p className="mb-3 text-sm text-slate-500">ส่งออกข้อมูลสำรอง หรือนำเข้าไฟล์ .json ที่ส่งออกจากโปรแกรมจัดซื้อจัดจ้างเดิมเข้าสู่ฐานข้อมูลกลางได้ทันที</p>
            <div className="flex flex-wrap gap-2">
              <Button icon={<Download size={16} />} onClick={exportAll}>ส่งออก (.json)</Button>
              <Button icon={<Upload size={16} />} onClick={() => fileRef.current?.click()}>นำเข้า (.json)</Button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importAll(f);
                  e.target.value = '';
                }}
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Form Wizard
// ---------------------------------------------------------------------------

const STEPS = [
  { title: 'โครงการ & เลขที่หนังสือ', icon: FolderKanban },
  { title: 'รายการพัสดุ', icon: FileText },
  { title: 'ผู้ขาย / ผู้สำรองจ่าย', icon: Store },
  { title: 'กรรมการ & วันที่', icon: Users },
  { title: 'ไฟล์แนบ', icon: Camera },
  { title: 'สรุปกิจกรรม', icon: ClipboardCheck },
  { title: 'ตรวจทาน', icon: Check },
] as const;

function addDays(iso: string, days: number): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

function Wizard(props: {
  initial: ProcurementRecord;
  isNew: boolean;
  initialStep?: number;
  canManage: boolean;
  onAutosave: (r: ProcurementRecord) => void;
  config: SchoolConfig;
  vendors: Vendor[];
  setVendors: Setter<Vendor[]>;
  projects: Project[];
  setProjects: Setter<Project[]>;
  records: ProcurementRecord[];
  onCancel: () => void;
  onSave: (r: ProcurementRecord, thenPrint: boolean) => void;
}) {
  const [r, setR] = useState<ProcurementRecord>(props.initial);
  const [step, setStep] = useState(props.initialStep ?? 0);
  const [savedAt, setSavedAt] = useState<string>('');
  const people = useMemo(() => peopleDirectory(props.config, props.records), [props.config, props.records]);
  const autosaveRef = useRef(props.onAutosave);
  useEffect(() => {
    autosaveRef.current = props.onAutosave;
  });
  // บันทึกอัตโนมัติเฉพาะรายการที่มีอยู่แล้ว (หน่วง 0.8 วินาที)
  const first = useRef(true);
  useEffect(() => {
    if (props.isNew) return;
    if (first.current) {
      first.current = false;
      return;
    }
    const t = window.setTimeout(() => {
      autosaveRef.current(r);
      setSavedAt(new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }));
    }, 800);
    return () => window.clearTimeout(t);
  }, [r, props.isNew]);
  const set = <K extends keyof ProcurementRecord>(k: K, v: ProcurementRecord[K]) => setR((x) => ({ ...x, [k]: v }));
  const terms = getTerms(r.type);
  const summary = useMemo(() => summarizeItems(r.items, r.vatMode), [r.items, r.vatMode]);
  const budget = budgetForRecord(r, props.projects, props.records);

  const issues = validate(r);

  return (
    <PeopleContext.Provider value={people}>
    <div className="space-y-6">
      <datalist id="kmd-people">
        {people.map((pp) => (
          <option key={pp.name} value={pp.name}>{pp.position}</option>
        ))}
      </datalist>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button onClick={props.onCancel} className="mb-1 flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
            <ArrowLeft size={15} /> กลับหน้าหลัก
          </button>
          <h1 className="text-xl font-semibold tracking-tight">
            {props.isNew ? 'สร้างชุดเอกสาร' : 'แก้ไขชุดเอกสาร'} — {PROCUREMENT_TYPE_LABEL[r.type]}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {props.isNew ? (
            <span className="flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
              <AlertTriangle size={13} />
              รายการใหม่ — กรุณากดปุ่ม 'บันทึก' เพื่อเก็บข้อมูล
            </span>
          ) : (
            <span className="flex items-center gap-1 text-xs text-slate-500">
              <Check size={13} className={savedAt ? 'text-emerald-600' : 'text-slate-300'} />
              {savedAt ? `บันทึกอัตโนมัติแล้ว ${savedAt} น.` : 'บันทึกอัตโนมัติเมื่อแก้ไข'}
            </span>
          )}
          <Button icon={<Save size={16} />} onClick={() => props.onSave(r, false)}>บันทึก & กลับ</Button>
          <Button variant="primary" icon={<Printer size={16} />} onClick={() => props.onSave(r, true)}>บันทึก & พิมพ์</Button>
        </div>
      </div>

      <ol className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const active = i === step;
          const done = i < step;
          return (
            <li key={s.title}>
              <button
                onClick={() => setStep(i)}
                className={`flex w-full flex-col items-start gap-1 rounded-xl border px-3 py-2.5 text-left transition ${
                  active
                    ? 'border-teal-700 bg-teal-700 text-white shadow-sm'
                    : done
                      ? 'border-teal-200 bg-teal-50 text-teal-900'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs opacity-80">
                  {done ? <Check size={13} /> : <Icon size={13} />} ขั้นที่ {i + 1}
                </span>
                <span className="text-[13px] font-medium leading-tight">{s.title}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          {step === 0 && <StepGeneral r={r} set={set} setR={setR} projects={props.projects} setProjects={props.setProjects} records={props.records} canManage={props.canManage} schoolName={props.config.schoolName} />}
          {step === 1 && <StepItems r={r} set={set} />}
          {step === 2 && (r.type === 'ADVANCE_BUY' ? <StepPayer r={r} set={set} /> : <StepVendor r={r} set={set} vendors={props.vendors} setVendors={props.setVendors} canManage={props.canManage} />)}
          {step === 3 && <StepCommittee r={r} set={set} setR={setR} />}
          {step === 4 && <StepAttachments r={r} set={set} />}
          {step === 5 && <StepReport r={r} set={set} />}
          {step === 6 && <StepReview r={r} issues={issues} vendors={props.vendors} projects={props.projects} />}

          <div className="flex justify-between">
            <Button icon={<ArrowLeft size={16} />} disabled={step === 0} onClick={() => setStep((s) => s - 1)}>ย้อนกลับ</Button>
            {step < STEPS.length - 1 ? (
              <Button variant="primary" onClick={() => setStep((s) => s + 1)}>
                ถัดไป <ArrowRight size={16} />
              </Button>
            ) : (
              <Button variant="primary" icon={<Printer size={16} />} onClick={() => props.onSave(r, true)}>บันทึก & เปิดหน้าพิมพ์</Button>
            )}
          </div>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="text-xs font-medium text-slate-500">ยอด{terms.action}ครั้งนี้</div>
            <div className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{formatMoney(summary.grandTotal)}</div>
            <div className="mt-1 text-sm text-slate-600">({toThaiBahtText(summary.grandTotal)})</div>
            {r.vatMode !== 'NONE' && (
              <dl className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-sm">
                <div className="flex justify-between"><dt className="text-slate-500">มูลค่าสินค้า/บริการ</dt><dd className="tabular-nums">{formatMoney(summary.subtotal)}</dd></div>
                <div className="flex justify-between"><dt className="text-slate-500">ภาษีมูลค่าเพิ่ม 7%</dt><dd className="tabular-nums">{formatMoney(summary.vat)}</dd></div>
              </dl>
            )}
            <div className="mt-3 text-xs text-slate-500">{r.items.length} รายการ · {VAT_MODE_LABEL[r.vatMode]}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-3 text-sm font-medium">งบประมาณโครงการ</div>
            {budget ? <BudgetSummary balance={budget} compact /> : <p className="text-sm text-slate-500">ยังไม่ได้เลือกโครงการ</p>}
          </div>
          {issues.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <div className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle size={15} /> ยังขาด {issues.length} รายการ</div>
              <ul className="list-disc space-y-0.5 pl-5">
                {issues.slice(0, 6).map((i) => <li key={i}>{i}</li>)}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
    </PeopleContext.Provider>
  );
}

function validate(r: ProcurementRecord): string[] {
  const out: string[] = [];
  if (!r.projectId) out.push('เลือกโครงการ');
  if (!r.title.trim()) out.push('ชื่องาน');
  if (!r.requester.name.trim()) out.push('ผู้รับผิดชอบกิจกรรม');
  if (!r.procurementMemoNo.trim()) out.push('เลขที่หนังสือชุดจัดซื้อ (กง...)');
  if (r.items.length === 0 || r.items.some((i) => !i.description.trim())) out.push('รายการพัสดุให้ครบ');
  if (r.items.some((i) => i.unitPrice <= 0 || i.quantity <= 0)) out.push('จำนวน/ราคาต่อหน่วยต้องมากกว่า 0');
  if (r.type === 'ADVANCE_BUY') {
    if (!r.advancePayer?.name?.trim()) out.push('ผู้สำรองจ่ายเงิน');
    if (r.items.some((i) => !i.shop?.trim())) out.push('ร้านค้าของแต่ละรายการ');
  } else if (!r.vendorId) out.push(`เลือก${getTerms(r.type).party}`);
  if (r.committee.slice(0, r.committeeSize).some((c) => !c.name.trim())) out.push('รายชื่อกรรมการตรวจรับ');
  return out;
}

type StepProps = {
  r: ProcurementRecord;
  set: <K extends keyof ProcurementRecord>(k: K, v: ProcurementRecord[K]) => void;
};

// ---------------------------------------------------------------------------
// เลือกชื่อบุคลากร: พิมพ์บางส่วนแล้วเลือกจากรายการ ตำแหน่งเติมให้อัตโนมัติ
// ---------------------------------------------------------------------------

const PeopleContext = createContext<Person[]>([]);

function NameInput({ value, onChange, onPick }: { value: string; onChange: (v: string) => void; onPick: (p: Person) => void }) {
  const people = useContext(PeopleContext);
  return (
    <input
      list="kmd-people"
      value={value}
      placeholder="พิมพ์หรือเลือกชื่อ"
      onChange={(e) => {
        const v = e.target.value;
        const hit = people.find((pp) => pp.name === v.trim());
        if (hit) onPick({ ...hit });
        else onChange(v);
      }}
      className={inputCls}
    />
  );
}

function PersonFields({ label, value, onChange, positionSuffix, schoolName = 'โรงเรียนบ้านคลองมดแดง' }: { label: string; value: Person; onChange: (p: Person) => void; positionSuffix?: boolean; schoolName?: string }) {
  return (
    <>
      <Field label={`${label} (ชื่อ-สกุล)`}>
        <NameInput
          value={value.name}
          onChange={(v) => onChange({ ...value, name: v })}
          onPick={(pp) => onChange({ name: pp.name, position: positionSuffix && pp.position && !pp.position.includes('โรงเรียน') ? `${pp.position}${schoolName}` : pp.position })}
        />
      </Field>
      <Field label="ตำแหน่ง">
        <TextInput value={value.position} onChange={(v) => onChange({ ...value, position: v })} />
      </Field>
    </>
  );
}

function StepGeneral({ r, set, setR, projects, setProjects, records, canManage, schoolName }: StepProps & {
  setR: Setter<ProcurementRecord>;
  projects: Project[];
  setProjects: Setter<Project[]>;
  records: ProcurementRecord[];
  canManage: boolean;
  schoolName: string;
}) {
  const fillNumbers = () => {
    const n = nextNumbers(records, docYearOf(r), r.type, r.id);
    if (!n.requestMemoNo && !n.orderNo && !n.commandNo) {
      window.alert('ยังไม่มีชุดเอกสารก่อนหน้าให้นับต่อ — กรอกเลขที่ชุดแรกเอง แล้วชุดถัดไประบบจะเติมให้');
      return;
    }
    setR((x) => ({
      ...x,
      requestMemoNo: n.requestMemoNo || x.requestMemoNo,
      procurementMemoNo: n.procurementMemoNo || x.procurementMemoNo,
      orderNo: n.orderNo || x.orderNo,
      commandNo: n.commandNo || x.commandNo,
    }));
  };
  const [newProject, setNewProject] = useState<Project | null>(null);
  const terms = getTerms(r.type);
  return (
    <>
      <Card title="ประเภทงาน" icon={<FileText size={18} className="text-teal-700" />}>
        <div className="grid gap-3 sm:grid-cols-3">
          {(['BUY', 'ADVANCE_BUY', 'HIRE', 'CONTRACT_HIRE'] as ProcurementType[]).map((t) => {
            const tt = getTerms(t);
            return (
              <button
                key={t}
                onClick={() =>
                  setR((x) => {
                    const prevDefault = getTerms(x.type).defaultCategory;
                    const nextQuotationForm =
                      t === 'HIRE' || t === 'CONTRACT_HIRE'
                        ? 'STANDARD'
                        : 'SCHOOL_WRITTEN';
                    const nextReportRecipient =
                      t === 'BUY' ? 'HEAD_OFFICER' : 'DIRECTOR';
                    return {
                      ...x,
                      type: t,
                      quotationForm: t === 'ADVANCE_BUY' ? x.quotationForm : nextQuotationForm,
                      reportRecipient: nextReportRecipient,
                      orderNo: t === 'ADVANCE_BUY' ? '' : x.orderNo,
                      items: x.items.map((it) =>
                        it.category === prevDefault ? { ...it, category: tt.defaultCategory } : it,
                      ),
                    };
                  })
                }
                className={`rounded-xl border p-4 text-left transition ${
                  r.type === t ? 'border-teal-700 bg-teal-50 ring-2 ring-teal-700/20' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="font-semibold">{PROCUREMENT_TYPE_LABEL[t]}</div>
                <div className="mt-1 text-xs text-slate-500">{tt.party} · {tt.order} · ตรวจรับ{tt.goods}</div>
              </button>
            );
          })}
        </div>
      </Card>

      <Card title="โครงการและกิจกรรม" icon={<FolderKanban size={18} className="text-teal-700" />}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="โครงการตามแผนปฏิบัติการ" className="sm:col-span-2">
            <div className="flex gap-2">
              <select value={r.projectId} onChange={(e) => set('projectId', e.target.value)} className={inputCls}>
                <option value="">— เลือกโครงการ —</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.academicYear})</option>
                ))}
              </select>
              {canManage && (
                <Button icon={<Plus size={16} />} onClick={() => setNewProject(emptyProject())} title="เพิ่มโครงการ" />
              )}
            </div>
          </Field>
          <Field label="ชื่อกิจกรรม" className="sm:col-span-2">
            <TextInput value={r.activityName} onChange={(v) => set('activityName', v)} placeholder="กิจกรรม... ปีการศึกษา 2569" />
          </Field>
          <Field label={`ชื่องานที่จะ${terms.verb}`} hint={`พิมพ์ต่อจากคำว่า “${terms.action}” เช่น วัสดุสำหรับกิจกรรม...`} className="sm:col-span-2">
            <TextInput value={r.title} onChange={(v) => set('title', v)} />
          </Field>
          <Field label="เหตุผลและความจำเป็น">
            <TextInput value={r.reason} onChange={(v) => set('reason', v)} />
          </Field>
          <Field label="สถานที่จัดกิจกรรม">
            <TextInput value={r.location} onChange={(v) => set('location', v)} />
          </Field>
          <Field label="ปีการศึกษา">
            <TextInput value={r.academicYear} onChange={(v) => set('academicYear', v)} />
          </Field>
          <Field label="ปีในเลขที่หนังสือ (ปีงบประมาณ)" hint="เช่น กง005/2570 · ใบสั่ง 002/2570">
            <TextInput value={r.docYear ?? ''} onChange={(v) => set('docYear', v)} placeholder={r.academicYear} />
          </Field>
          <Field label="ดำเนินการภายในวันที่">
            <TextInput type="date" value={r.activityDate} onChange={(v) => set('activityDate', v)} />
          </Field>
        </div>
      </Card>

      <Card title="ผู้ขออนุญาต" icon={<Users size={18} className="text-teal-700" />}>
        <div className="grid gap-4 sm:grid-cols-2">
          <PersonFields label="ผู้รับผิดชอบกิจกรรม" value={r.requester} onChange={(v) => set('requester', v)} positionSuffix schoolName={schoolName} />
          <PersonFields label="หัวหน้ากลุ่มงาน (เสนอความเห็นหน้า 1)" value={r.groupHead} onChange={(v) => set('groupHead', v)} schoolName={schoolName} />
        </div>
      </Card>

      <Card
        title="เลขที่หนังสือ"
        icon={<FileText size={18} className="text-teal-700" />}
        actions={<Button icon={<Sparkles size={16} />} onClick={fillNumbers}>เติมเลขที่ถัดไปอัตโนมัติ</Button>}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="บันทึกขออนุญาตดำเนินกิจกรรม" hint={`ที่ .../${r.requestMemoNo || 'กง...'}/${docYearOf(r)}`}>
            <TextInput value={r.requestMemoNo} onChange={(v) => set('requestMemoNo', v)} placeholder="กง016" />
          </Field>
          <Field label="ชุดจัดซื้อจัดจ้าง (รัน .1 .2 .3)" hint={`${r.procurementMemoNo || 'กง...'}.1 / .2 / .3`}>
            <TextInput value={r.procurementMemoNo} onChange={(v) => set('procurementMemoNo', v)} placeholder="กง098" />
          </Field>
          <Field label="วันที่ขออนุญาต">
            <TextInput type="date" value={r.requestDate} onChange={(v) => set('requestDate', v)} />
          </Field>
        </div>
        <div className="mt-5 border-t border-slate-100 pt-4">
          <div className="mb-2 text-sm font-medium text-slate-700">สิ่งที่ส่งมาด้วย (หน้า 1)</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {([
              ['attachCommand', 'คำสั่งโรงเรียน'],
              ['attachProjectCopy', 'สำเนาโครงการ/กิจกรรม'],
              ['attachEstimate', 'รายละเอียดประมาณการขอเบิก'],
              ['attachQuotation', 'ใบเสนอราคา'],
              ['attachOther', 'เอกสารหลักฐานอื่น ๆ'],
            ] as const).map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={r[k]} onChange={(e) => set(k, e.target.checked)} className="size-4 accent-teal-700" />
                {label}
              </label>
            ))}
          </div>
          <Field label="เลขที่คำสั่งที่แนบ (คำสั่งดำเนินงาน)" hint="ว่าง = ใช้เลขคำสั่งแต่งตั้งผู้ตรวจรับ" className="mt-3 sm:w-72">
            <TextInput value={r.attachCommandNo ?? ''} onChange={(v) => set('attachCommandNo', v)} placeholder="364/2569" />
          </Field>
        </div>
      </Card>

      {newProject && (
        <ProjectForm
          project={newProject}
          onCancel={() => setNewProject(null)}
          onSave={(p) => {
            setProjects((l) => [...l, p]);
            set('projectId', p.id);
            setNewProject(null);
          }}
        />
      )}
    </>
  );
}

/** แยกข้อความที่วางจาก Excel (คั่นด้วย Tab) เป็นรายการพัสดุ */
function parseExcelRows(text: string, category: ExpenseCategory): LineItem[] {
  const rows = text
    .split(/\r?\n/)
    .map((line) => line.split('\t').map((c) => c.trim()))
    .filter((cells) => cells.some(Boolean));
  const isNum = (s: string) => /^-?[\d,]+(\.\d+)?$/.test(s.replace(/\s/g, ''));
  const out: LineItem[] = [];
  for (const original of rows) {
    let cells = [...original];
    // ตัดคอลัมน์ลำดับที่
    if (cells.length > 2 && /^\d{1,3}\.?$/.test(cells[0]) && !isNum(cells[1])) cells = cells.slice(1);
    const description = cells[0];
    if (!description || isNum(description)) continue;
    const rest = cells.slice(1).filter((c) => c !== '');
    let quantity = 1;
    let unit = '';
    let unitPrice = 0;
    const combined = rest[0] ? /^([\d,.]+)\s*(\D.*)$/.exec(rest[0]) : null;
    if (combined) {
      // "2 แพ็ค" | ราคา | (รวม)
      quantity = parseNumber(combined[1]);
      unit = combined[2].trim();
      unitPrice = parseNumber(rest[1]);
    } else if (rest.length >= 3 && !isNum(rest[1])) {
      // จำนวน | หน่วย | ราคา | (รวม)
      quantity = parseNumber(rest[0]);
      unit = rest[1];
      unitPrice = parseNumber(rest[2]);
    } else if (rest.length >= 2 && isNum(rest[0]) && isNum(rest[1])) {
      // จำนวน | ราคา
      quantity = parseNumber(rest[0]);
      unitPrice = parseNumber(rest[1]);
    } else if (rest.length === 1) {
      unitPrice = parseNumber(rest[0]);
    }
    // ข้ามแถวหัวตาราง
    if (/^(รายการ|ลำดับ|รายละเอียด)/.test(description) && unitPrice === 0) continue;
    out.push({ id: uid(), description, quantity: quantity || 1, unit, unitPrice, category });
  }
  return out;
}

function StepItems({ r, set }: StepProps) {
  const adv = r.type === 'ADVANCE_BUY';
  const terms = getTerms(r.type);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [replace, setReplace] = useState(false);
  const preview = useMemo(() => parseExcelRows(pasteText, terms.defaultCategory), [pasteText, terms.defaultCategory]);
  const summary = summarizeItems(r.items, r.vatMode);

  const update = (id: string, patch: Partial<LineItem>) => set('items', r.items.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  const remove = (id: string) => set('items', r.items.filter((it) => it.id !== id));
  const add = () => set('items', [...r.items, emptyLineItem(terms.defaultCategory)]);

  const applyPaste = () => {
    const blank = r.items.filter((i) => i.description.trim());
    set('items', replace ? preview : [...blank, ...preview]);
    setPasteOpen(false);
    setPasteText('');
  };

  const readClipboard = async () => {
    try {
      setPasteText(await navigator.clipboard.readText());
    } catch {
      window.alert('เบราว์เซอร์ไม่อนุญาตให้อ่านคลิปบอร์ด — กด Ctrl+V ในช่องด้านล่างแทน');
    }
  };

  return (
    <Card
      title={`รายการ${terms.goods}`}
      icon={<FileText size={18} className="text-teal-700" />}
      actions={
        <>
          <Button icon={<ClipboardPaste size={16} />} onClick={() => setPasteOpen(true)}>วางจาก Excel</Button>
          <Button variant="primary" icon={<Plus size={16} />} onClick={add}>เพิ่มรายการ</Button>
        </>
      }
    >
      {adv && (
        <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          ชุดสำรองจ่าย: ใส่ชื่อร้านทุกรายการ (รายการติดกันร้านเดียวกันจะรวมช่องให้ในใบตรวจรับ) · ติ๊ก “ไม่มีใบเสร็จ” เฉพาะรายการที่ต้องทำใบรับรองแทนใบเสร็จ (ไม่ติ๊กเลย = ใส่ทุกรายการ)
        </p>
      )}
      <datalist id="kmd-shops">
        {[...new Set(r.items.map((x) => x.shop?.trim()).filter(Boolean))].map((sh) => (
          <option key={sh} value={sh} />
        ))}
      </datalist>
      <div className="-mx-5 overflow-x-auto">
        <table className={`w-full ${adv ? 'min-w-[1100px]' : 'min-w-[860px]'} text-sm`}>
          <thead>
            <tr className="border-y border-slate-100 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <th className="w-10 px-3 py-2 text-center">ที่</th>
              <th className="px-2 py-2">รายการ</th>
              <th className="w-24 px-2 py-2 text-right">จำนวน</th>
              <th className="w-24 px-2 py-2">หน่วย</th>
              <th className="w-32 px-2 py-2 text-right">ราคา/หน่วย</th>
              <th className="w-36 px-2 py-2">หมวดรายจ่าย</th>
              {adv && <th className="w-44 px-2 py-2">ร้านค้า</th>}
              {adv && <th className="w-16 px-2 py-2 text-center" title="ไม่มีใบเสร็จ — ใส่ในใบรับรองแทนใบเสร็จ (บก.111)">ไม่มีใบเสร็จ</th>}
              <th className="w-28 px-2 py-2 text-right">รวม</th>
              <th className="w-10 px-2 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {r.items.map((it, i) => (
              <tr key={it.id}>
                <td className="px-3 py-1.5 text-center text-slate-500">{i + 1}</td>
                <td className="px-2 py-1.5">
                  <input value={it.description} onChange={(e) => update(it.id, { description: e.target.value })} className={inputCls} placeholder="ชื่อพัสดุ / รายละเอียดงาน" />
                </td>
                <td className="px-2 py-1.5"><NumberInput value={it.quantity} min={0} onChange={(v) => update(it.id, { quantity: v })} /></td>
                <td className="px-2 py-1.5">
                  <input value={it.unit} onChange={(e) => update(it.id, { unit: e.target.value })} className={inputCls} placeholder="ชิ้น" />
                </td>
                <td className="px-2 py-1.5"><NumberInput value={it.unitPrice} min={0} onChange={(v) => update(it.id, { unitPrice: v })} /></td>
                <td className="px-2 py-1.5">
                  <Select<ExpenseCategory>
                    value={it.category}
                    onChange={(v) => update(it.id, { category: v })}
                    options={Object.entries(EXPENSE_CATEGORY_LABEL).map(([value, label]) => ({ value: value as ExpenseCategory, label }))}
                  />
                </td>
                {adv && (
                  <td className="px-2 py-1.5">
                    <input list="kmd-shops" value={it.shop ?? ''} onChange={(e) => update(it.id, { shop: e.target.value })} className={inputCls} placeholder="ร้าน..." />
                  </td>
                )}
                {adv && (
                  <td className="px-2 py-1.5 text-center">
                    <input type="checkbox" checked={!!it.noReceipt} onChange={(e) => update(it.id, { noReceipt: e.target.checked })} className="size-4 accent-teal-700" />
                  </td>
                )}
                <td className="px-2 py-1.5 text-right font-medium tabular-nums">{formatMoney(lineTotal(it))}</td>
                <td className="px-2 py-1.5">
                  <button onClick={() => remove(it.id)} className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="ลบรายการ">
                    <Trash2 size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-5 grid gap-5 border-t border-slate-100 pt-5 sm:grid-cols-2">
        <div className="space-y-4">
          <Field label="ภาษีมูลค่าเพิ่ม">
            <div className="grid grid-cols-3 gap-2">
              {(['NONE', 'INCLUDED', 'EXCLUDED'] as VatMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => set('vatMode', m)}
                  className={`rounded-lg border px-2 py-2 text-sm transition ${
                    r.vatMode === m ? 'border-teal-700 bg-teal-50 font-medium text-teal-900' : 'border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {VAT_MODE_LABEL[m]}
                </button>
              ))}
            </div>
          </Field>
          <Field label="หักภาษี ณ ที่จ่าย" hint="คิดจากมูลค่าก่อน VAT (แสดงในบันทึกขออนุมัติจ่ายเงิน)">
            <Select<string>
              value={String(r.withholdingTaxPercent)}
              onChange={(v) => set('withholdingTaxPercent', Number(v))}
              options={[
                { value: '0', label: 'ไม่หัก' },
                { value: '1', label: 'หัก 1% (ซื้อ/ค่าขนส่ง)' },
                { value: '2', label: 'หัก 2% (ค่าโฆษณา)' },
                { value: '3', label: 'หัก 3% (ค่าจ้างทำของ/บริการ)' },
              ]}
            />
          </Field>
        </div>
        <dl className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm">
          <div className="flex justify-between"><dt className="text-slate-500">รวมตามรายการ</dt><dd className="tabular-nums">{formatMoney(summary.itemsTotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">มูลค่าสินค้า/บริการ</dt><dd className="tabular-nums">{formatMoney(summary.subtotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">ภาษีมูลค่าเพิ่ม 7%</dt><dd className="tabular-nums">{formatMoney(summary.vat)}</dd></div>
          <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold"><dt>รวมเป็นเงินทั้งสิ้น</dt><dd className="tabular-nums">{formatMoney(summary.grandTotal)}</dd></div>
          <div className="text-right text-xs text-slate-500">({toThaiBahtText(summary.grandTotal)})</div>
        </dl>
      </div>

      {pasteOpen && (
        <Modal
          wide
          title="วางรายการจาก Excel"
          onClose={() => setPasteOpen(false)}
          footer={
            <>
              <label className="mr-auto flex items-center gap-2 text-sm">
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="size-4 accent-teal-700" />
                แทนที่รายการเดิมทั้งหมด
              </label>
              <Button onClick={() => setPasteOpen(false)}>ยกเลิก</Button>
              <Button variant="primary" disabled={preview.length === 0} onClick={applyPaste}>เพิ่ม {preview.length} รายการ</Button>
            </>
          }
        >
          <p className="mb-3 text-sm text-slate-600">
            คัดลอกเซลล์จาก Excel/Google Sheets เรียงคอลัมน์ <b>รายการ | จำนวน | หน่วย | ราคาต่อหน่วย</b> (มีคอลัมน์ลำดับ/รวมเงินก็ได้)
            หรือ <b>รายการ | “2 แพ็ค” | ราคา</b>
          </p>
          <div className="mb-2 flex justify-end">
            <Button icon={<ClipboardPaste size={16} />} onClick={readClipboard}>อ่านจากคลิปบอร์ด</Button>
          </div>
          <textarea
            autoFocus
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={7}
            className={`${inputCls} font-mono text-xs`}
            placeholder={'ถุงขยะดำ ขนาด 30×40 นิ้ว\t2\tแพ็ค\t80\nฟิวเจอร์บอร์ด ขนาด 65×122 ซม.\t2\tแผ่น\t52'}
          />
          {preview.length > 0 && (
            <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr><th className="px-3 py-1.5 text-left">รายการ</th><th className="px-3 py-1.5 text-right">จำนวน</th><th className="px-3 py-1.5 text-left">หน่วย</th><th className="px-3 py-1.5 text-right">ราคา/หน่วย</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.map((p) => (
                    <tr key={p.id}><td className="px-3 py-1.5">{p.description}</td><td className="px-3 py-1.5 text-right tabular-nums">{p.quantity}</td><td className="px-3 py-1.5">{p.unit}</td><td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(p.unitPrice)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      )}
    </Card>
  );
}

/** ชุดสำรองจ่าย: ผู้สำรองจ่ายเงิน แทนผู้ขาย */
function StepPayer({ r, set }: StepProps) {
  const payer = r.advancePayer ?? { name: '', position: 'ครู', address: '' };
  const up = (patch: Partial<typeof payer>) => set('advancePayer', { ...payer, ...patch });
  return (
    <Card title="ผู้สำรองจ่ายเงิน" icon={<Wallet size={18} className="text-teal-700" />}>
      <p className="mb-4 text-sm text-slate-500">
        ครูที่ออกเงินซื้อไปก่อน — ชื่อนี้จะอยู่ในใบตรวจรับ บันทึกขออนุมัติเบิกจ่าย ใบสำคัญรับเงิน และใบรับรองแทนใบเสร็จ (บก.111)
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="ชื่อ-สกุล">
          <NameInput value={payer.name} onChange={(v) => up({ name: v })} onPick={(pp) => up({ name: pp.name, position: pp.position || payer.position })} />
        </Field>
        <Field label="ตำแหน่ง">
          <TextInput value={payer.position} onChange={(v) => up({ position: v })} />
        </Field>
        <Field label="ที่อยู่ (บ้านเลขที่ หมู่ ตำบล อำเภอ จังหวัด รหัสไปรษณีย์)" className="sm:col-span-2">
          <TextInput value={payer.address} onChange={(v) => up({ address: v })} placeholder="17/1 หมู่ที่ 4 ตำบล... อำเภอ... จังหวัดกำแพงเพชร 62000" />
        </Field>
      </div>
    </Card>
  );
}

function StepVendor({ r, set, vendors, setVendors, canManage }: StepProps & { vendors: Vendor[]; setVendors: Setter<Vendor[]>; canManage: boolean }) {
  const terms = getTerms(r.type);
  const [adding, setAdding] = useState<Vendor | null>(null);
  const vendor = vendors.find((v) => v.id === r.vendorId);
  return (
    <>
      <Card
        title={terms.party}
        icon={<Store size={18} className="text-teal-700" />}
        actions={canManage ? <Button icon={<Plus size={16} />} onClick={() => setAdding({ ...emptyVendor(), kind: r.type === 'BUY' ? 'SHOP' : 'PERSON' })}>เพิ่มใหม่</Button> : undefined}
      >
        {vendors.length === 0 ? (
          <p className="text-sm text-slate-500">ยังไม่มีข้อมูล{terms.party} — กด “เพิ่มใหม่”</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {vendors.map((v) => (
              <button
                key={v.id}
                onClick={() => set('vendorId', v.id)}
                className={`rounded-xl border p-4 text-left transition ${
                  r.vendorId === v.id ? 'border-teal-700 bg-teal-50 ring-2 ring-teal-700/20' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium">{v.name}</div>
                  {r.vendorId === v.id && <Check size={16} className="shrink-0 text-teal-700" />}
                </div>
                <div className="mt-1 text-xs text-slate-500">{VENDOR_KIND_LABEL[v.kind]} · {v.taxId || 'ไม่มีเลขผู้เสียภาษี'}</div>
                <div className="mt-1 line-clamp-1 text-xs text-slate-500">{v.address}</div>
              </button>
            ))}
          </div>
        )}
        {vendor && canManage && (
          <div className="mt-4 flex justify-end">
            <Button variant="ghost" icon={<Pencil size={15} />} onClick={() => setAdding(vendor)}>แก้ไขข้อมูล {vendor.name}</Button>
          </div>
        )}
      </Card>

      <Card title="ใบเสนอราคาและใบสั่ง" icon={<FileText size={18} className="text-teal-700" />}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="รูปแบบใบเสนอราคา" className="sm:col-span-2">
            <div className="grid grid-cols-2 gap-2">
              {([
                ['SCHOOL_WRITTEN', 'ฟอร์มเขียนที่โรงเรียน', 'ข้าพเจ้า... มีผู้ตกลงราคาลงนาม'],
                ['STANDARD', 'แบบเสนอราคา (ข้อ 1–4)', 'ใช้กับชุดจัดจ้าง — มีผู้ต่อรองราคาลงนาม'],
              ] as const).map(([k, label, sub]) => (
                <button
                  key={k}
                  onClick={() => set('quotationForm', k)}
                  className={`rounded-lg border px-3 py-2.5 text-left text-sm transition ${
                    r.quotationForm === k ? 'border-teal-700 bg-teal-50' : 'border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-medium">{label}</div>
                  <div className="text-xs text-slate-500">{sub}</div>
                </button>
              ))}
            </div>
          </Field>
          <Field label="ผู้ตกลงราคา">
            <NameInput value={r.priceNegotiator.name} onPick={(pp) => set('priceNegotiator', pp)} onChange={(v) => set('priceNegotiator', { ...r.priceNegotiator, name: v })} />
          </Field>
          <Field label="เลขที่ใบเสนอราคา (ถ้ามี)">
            <TextInput value={r.quotationNo} onChange={(v) => set('quotationNo', v)} />
          </Field>
          <Field label={`เลขที่${terms.order}`}>
            <TextInput value={r.orderNo} onChange={(v) => set('orderNo', v)} placeholder="051/2569" />
          </Field>
          <Field label="เลขที่ใบส่งของ / ใบส่งมอบ">
            <TextInput value={r.deliveryNoteNo} onChange={(v) => set('deliveryNoteNo', v)} placeholder="QU6900892" />
          </Field>
          <Field label="กำหนดส่งมอบภายใน (วัน)">
            <NumberInput value={r.deliveryDays} onChange={(v) => set('deliveryDays', v)} step="1" min={0} />
          </Field>
          <Field label="กำหนดยืนราคา (วัน)">
            <NumberInput value={r.priceValidDays} onChange={(v) => set('priceValidDays', v)} step="1" min={0} />
          </Field>
          <Field label="ระยะเวลารับประกัน">
            <TextInput value={r.warranty} onChange={(v) => set('warranty', v)} />
          </Field>
        </div>
      </Card>

      {adding && (
        <VendorForm
          vendor={adding}
          onCancel={() => setAdding(null)}
          onSave={(v) => {
            setVendors((l) => (l.some((x) => x.id === v.id) ? l.map((x) => (x.id === v.id ? v : x)) : [...l, v]));
            set('vendorId', v.id);
            setAdding(null);
          }}
        />
      )}
    </>
  );
}

function StepCommittee({ r, set, setR }: StepProps & { setR: Setter<ProcurementRecord> }) {
  const terms = getTerms(r.type);
  const total = summarizeItems(r.items, r.vatMode).grandTotal;
  const setSize = (n: 1 | 2 | 3) =>
    setR((x) => {
      const committee = [...x.committee];
      while (committee.length < n) committee.push({ name: '', position: 'ครู' });
      return { ...x, committeeSize: n, committee };
    });
  const updateMember = (i: number, patch: Partial<{ name: string; position: string }>) =>
    set('committee', r.committee.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));

  const autoDates = () => {
    const base = r.requestDate;
    if (!base) {
      window.alert('กรอกวันที่ขออนุญาต (ขั้นที่ 1) ก่อน');
      return;
    }
    const order = addDays(base, 1);
    const delivery = addDays(order, Math.min(r.deliveryDays, 3));
    setR((x) => ({
      ...x,
      reportDate: base,
      commandDate: base,
      quotationDate: base,
      approvalDate: order,
      orderDate: order,
      dueDate: addDays(order, x.deliveryDays),
      deliveryDate: delivery,
      inspectionDate: delivery,
      paymentDate: addDays(delivery, 1),
    }));
  };

  const dates: Array<[keyof ProcurementRecord, string]> = [
    ['reportDate', `รายงานขอ${terms.shortVerb} (.1)`],
    ['commandDate', 'คำสั่งแต่งตั้งกรรมการ'],
    ['quotationDate', 'ใบเสนอราคา'],
    ['approvalDate', 'รายงานผลการพิจารณา (.2)'],
    ['orderDate', `${terms.order}`],
    ['dueDate', 'ครบกำหนดส่งมอบ'],
    ['deliveryDate', `${terms.deliverVerb}`],
    ['inspectionDate', 'ตรวจรับ'],
    ['paymentDate', 'ขออนุมัติจ่ายเงิน (.3) / รับเงิน'],
  ];

  return (
    <>
      <Card title={`คณะกรรมการตรวจรับ${terms.goods}`} icon={<Users size={18} className="text-teal-700" />}>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <span className="text-sm text-slate-600">จำนวน</span>
          {([1, 2, 3] as const).map((n) => (
            <button
              key={n}
              onClick={() => setSize(n)}
              className={`size-10 rounded-lg border text-sm font-semibold transition ${
                r.committeeSize === n ? 'border-teal-700 bg-teal-700 text-white' : 'border-slate-300 hover:bg-slate-50'
              }`}
            >
              {n}
            </button>
          ))}
          <span className="text-xs text-slate-500">คน {r.committeeSize === 1 && total > 100000 && <span className="text-amber-700">· วงเงินเกิน 100,000 บาท ควรแต่งตั้งเป็นคณะกรรมการ</span>}</span>
        </div>
        <div className="space-y-3">
          {r.committee.slice(0, r.committeeSize).map((c, i) => (
            <div key={i} className="grid gap-3 sm:grid-cols-[140px_1fr_200px] sm:items-end">
              <div className="text-sm font-medium text-slate-700 sm:pb-2.5">{committeeRoleLabel(i, r.committeeSize)}</div>
              <Field label="ชื่อ-สกุล"><NameInput value={c.name} onPick={(pp) => updateMember(i, pp)} onChange={(v) => updateMember(i, { name: v })} /></Field>
              <Field label="ตำแหน่ง"><TextInput value={c.position} onChange={(v) => updateMember(i, { position: v })} /></Field>
            </div>
          ))}
        </div>
        <div className="mt-5 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <Field label="เลขที่คำสั่งโรงเรียน">
            <TextInput value={r.commandNo} onChange={(v) => set('commandNo', v)} placeholder="265/2569" />
          </Field>
          <Field label="รายงานผลการพิจารณา (.2) เรียน">
            <Select
              value={r.reportRecipient}
              onChange={(v) => set('reportRecipient', v)}
              options={[
                { value: 'HEAD_OFFICER', label: 'หัวหน้าเจ้าหน้าที่ (หัวหน้าเจ้าหน้าที่อนุมัติ)' },
                { value: 'DIRECTOR', label: 'ผู้อำนวยการโรงเรียน (ผอ.อนุมัติ)' },
              ]}
            />
          </Field>
        </div>
      </Card>

      <Card
        title="วันที่ในเอกสาร"
        icon={<FileText size={18} className="text-teal-700" />}
        actions={<Button icon={<Sparkles size={16} />} onClick={autoDates}>เติมวันที่ต่อเนื่องอัตโนมัติ</Button>}
      >
        <p className="mb-3 text-sm text-slate-500">ตามแบบฟอร์มโรงเรียน เอกสารจะเว้นวันที่ไว้ให้เขียนด้วยมือ — ติ๊กด้านล่างถ้าต้องการพิมพ์วันที่ที่กรอกไว้</p>
        <label className="mb-4 flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={!!r.printDates} onChange={(e) => set('printDates', e.target.checked)} className="size-4 accent-teal-700" />
          พิมพ์วันที่ลงในเอกสาร
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          {dates.map(([k, label]) => (
            <Field key={k} label={label} hint={formatThaiDate(r[k] as string) || ' '}>
              <TextInput type="date" value={r[k] as string} onChange={(v) => set(k, v as never)} />
            </Field>
          ))}
        </div>
      </Card>
    </>
  );
}

function StepAttachments({ r, set }: StepProps) {
  const terms = getTerms(r.type);
  const idRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const handleId = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      set('idCardImage', await compressImage(file, 960, 0.72));
    } catch (e) {
      window.alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const handlePhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const imgs = await Promise.all(Array.from(files).map((f) => compressImage(f, 960, 0.72)));
      set('deliveryPhotos', [...r.deliveryPhotos, ...imgs].slice(0, 8));
    } catch (e) {
      window.alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card title={`สำเนาบัตรประชาชน${terms.party}`} icon={<IdCard size={18} className="text-teal-700" />}>
        <p className="mb-3 text-sm text-slate-500">แนบท้ายใบสำคัญรับเงิน พร้อมข้อความ “สำเนาถูกต้อง”</p>
        {r.idCardImage ? (
          <div className="flex flex-wrap items-start gap-4">
            <img src={r.idCardImage} alt="สำเนาบัตรประชาชน" className="max-h-56 rounded-lg border border-slate-200" />
            <Button variant="danger" icon={<Trash2 size={15} />} onClick={() => set('idCardImage', '')}>ลบรูป</Button>
          </div>
        ) : (
          <DropZone label="เลือกรูปบัตรประชาชน" busy={busy} onClick={() => idRef.current?.click()} onFiles={(f) => handleId(f[0])} />
        )}
        <input ref={idRef} type="file" accept="image/*" hidden onChange={(e) => { void handleId(e.target.files?.[0]); e.target.value = ''; }} />
      </Card>

      <Card title={`ภาพการตรวจรับ${terms.goods}`} icon={<Camera size={18} className="text-teal-700" />}>
        <p className="mb-3 text-sm text-slate-500">สูงสุด 8 ภาพ พิมพ์ในหน้า “ภาพการตรวจรับ” หน้าละ 2 ภาพ</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {r.deliveryPhotos.map((src, i) => (
            <div key={i} className="group relative overflow-hidden rounded-lg border border-slate-200">
              <img src={src} alt={`ภาพที่ ${i + 1}`} className="aspect-[4/3] w-full object-cover" />
              <button
                onClick={() => set('deliveryPhotos', r.deliveryPhotos.filter((_, idx) => idx !== i))}
                className="absolute right-1.5 top-1.5 rounded-md bg-white/90 p-1 text-red-600 shadow-sm"
                aria-label="ลบภาพ"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          {r.deliveryPhotos.length < 8 && (
            <DropZone label="เพิ่มภาพ" busy={busy} compact onClick={() => photoRef.current?.click()} onFiles={(f) => handlePhotos(f)} />
          )}
        </div>
        <input ref={photoRef} type="file" accept="image/*" multiple hidden onChange={(e) => { void handlePhotos(e.target.files); e.target.value = ''; }} />
      </Card>
    </>
  );
}

function DropZone({ label, onClick, onFiles, busy, compact }: {
  label: string;
  onClick: () => void;
  onFiles: (f: FileList) => void;
  busy?: boolean;
  compact?: boolean;
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      onClick={onClick}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files); }}
      className={`flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-sm text-slate-500 transition ${
        compact ? 'aspect-[4/3]' : 'py-10'
      } ${over ? 'border-teal-600 bg-teal-50' : 'border-slate-300 hover:border-slate-400 hover:bg-slate-50'}`}
    >
      <Upload size={20} />
      {busy ? 'กำลังย่อรูป…' : label}
      {!compact && <span className="text-xs text-slate-400">หรือลากไฟล์มาวาง</span>}
    </button>
  );
}


function TextArea({ value, onChange, rows = 4, placeholder }: { value: string; onChange: (v: string) => void; rows?: number; placeholder?: string }) {
  return (
    <textarea
      value={value}
      rows={rows}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={`${inputCls} leading-relaxed`}
    />
  );
}

/** รายการประเมินความพึงพอใจ + ค่าเฉลี่ยรายข้อ (ระบบคำนวณค่าเฉลี่ยรวมและระดับให้) */
function EvalEditor({ rp, up }: { rp: ActivityReport; up: (patch: Partial<ActivityReport>) => void }) {
  const text = evalItemsOf(rp);
  const items = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const questions = items.filter((l) => !l.startsWith('#'));
  const means = rp.evalMeans ?? [];
  const nums = means.map((m) => Number.parseFloat(m)).filter((n) => Number.isFinite(n));
  const overall = nums.length ? nums.reduce((a, x) => a + x, 0) / nums.length : NaN;
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-4">
      <Field label="รายการประเมินความพึงพอใจ (1 บรรทัดต่อ 1 ข้อ)" hint="บรรทัดที่ขึ้นต้นด้วย # คือหัวข้อด้าน เช่น # ด้านการอำนวยความสะดวกและสถานที่">
        <TextArea value={text} onChange={(v) => up({ evalItems: v })} rows={8} />
      </Field>
      <div>
        <div className="mb-2 text-sm font-medium text-slate-700">ค่าเฉลี่ยรายข้อ (กรอกหลังสรุปแบบประเมิน — ว่างไว้ได้)</div>
        <div className="space-y-1.5">
          {questions.map((q, i) => (
            <div key={i} className="grid grid-cols-[28px_1fr_90px] items-center gap-2 text-sm">
              <span className="text-slate-400">{i + 1}</span>
              <span className="truncate">{q}</span>
              <input
                value={means[i] ?? ''}
                onChange={(e) => {
                  const next = Array.from({ length: Math.max(questions.length, means.length) }, (_, idx) => means[idx] ?? '');
                  next[i] = e.target.value;
                  up({ evalMeans: next });
                }}
                inputMode="decimal"
                placeholder="4.69"
                className={`${inputCls} !py-1 text-center`}
              />
            </div>
          ))}
        </div>
        {Number.isFinite(overall) && (
          <p className="mt-2 text-sm text-teal-800">ค่าเฉลี่ยรวม {overall.toFixed(2)} — ระบบใส่ในข้อ 4.2 และตารางสรุปในภาคผนวกให้อัตโนมัติ</p>
        )}
      </div>
    </div>
  );
}

/** ตารางผู้เข้าร่วมรายชั้น */
function AttendanceEditor({ rp, up }: { rp: ActivityReport; up: (patch: Partial<ActivityReport>) => void }) {
  const rows = rp.attendance ?? [];
  const set = (list: typeof rows) => up({ attendance: list });
  const total = rows.reduce((a, x) => a + (x.total || 0), 0);
  const came = rows.reduce((a, x) => a + (x.attended || 0), 0);
  const preset = ['อนุบาลปีที่ 2', 'อนุบาลปีที่ 3', ...[1, 2, 3, 4, 5, 6].map((n) => `ประถมศึกษาปีที่ ${n}`), ...[1, 2, 3].map((n) => `มัธยมศึกษาปีที่ ${n}`)];
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-slate-700">ตารางผู้เข้าร่วมรายชั้น (ไม่บังคับ — พิมพ์ในภาคผนวก)</span>
        <div className="flex gap-2">
          {rows.length === 0 && (
            <Button onClick={() => set(preset.map((level) => ({ level, total: 0, attended: 0 })))}>ใส่ชั้น อ.2 – ม.3</Button>
          )}
          <Button icon={<Plus size={15} />} onClick={() => set([...rows, { level: '', total: 0, attended: 0 }])}>เพิ่มแถว</Button>
        </div>
      </div>
      {rows.length > 0 && (
        <div className="hidden grid-cols-[1fr_90px_90px_70px_36px] gap-2 text-xs text-slate-500 sm:grid">
          <span>ระดับชั้น</span>
          <span className="text-center">นักเรียน</span>
          <span className="text-center">มาลงชื่อ</span>
          <span className="text-center">ร้อยละ</span>
          <span />
        </div>
      )}
      {rows.map((x, i) => (
        <div key={i} className="grid grid-cols-1 items-center gap-2 rounded-lg border border-slate-100 p-2 sm:grid-cols-[1fr_90px_90px_70px_36px] sm:border-0 sm:p-0">
          <input value={x.level} onChange={(e) => set(rows.map((y, k) => (k === i ? { ...y, level: e.target.value } : y)))} placeholder="ระดับชั้น" className={inputCls} />
          <div className="grid grid-cols-[1fr_1fr_auto_36px] items-center gap-2 sm:contents">
            <NumberInput value={x.total} onChange={(v) => set(rows.map((y, k) => (k === i ? { ...y, total: v } : y)))} step="1" min={0} />
            <NumberInput value={x.attended} onChange={(v) => set(rows.map((y, k) => (k === i ? { ...y, attended: v } : y)))} step="1" min={0} />
            <span className="text-center text-sm tabular-nums">{x.total ? ((x.attended * 100) / x.total).toFixed(2) : '-'}</span>
            <button onClick={() => set(rows.filter((_, k) => k !== i))} className="rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="ลบแถว">
              <Trash2 size={15} className="mx-auto" />
            </button>
          </div>
        </div>
      ))}
      {total > 0 && (
        <p className="text-sm text-teal-800">
          รวม {came} จาก {total} คน = ร้อยละ {((came * 100) / total).toFixed(2)} — ใช้กรอกผลตัวชี้วัดได้
        </p>
      )}
    </div>
  );
}

/** เอกสารภาคผนวกแบบสแกน (ใบลงทะเบียน ฯลฯ) */
function ScanEditor({ rp, up }: { rp: ActivityReport; up: (patch: Partial<ActivityReport>) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const scans = rp.appendixScans ?? [];
  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const imgs = await Promise.all(Array.from(files).map((f) => compressImage(f, 1100, 0.68)));
      up({ appendixScans: [...scans, ...imgs.map((src) => ({ src, caption: '' }))].slice(0, 20) });
    } catch (e) {
      window.alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="เอกสารภาคผนวก (สแกน/ถ่ายรูป หน้าละ 1 ภาพ)" icon={<FileText size={18} className="text-teal-700" />}>
      <p className="mb-3 text-sm text-slate-500">เช่น ใบลงทะเบียนผู้เข้าร่วม คำสั่ง — สูงสุด 20 หน้า (รูปใหญ่จะใช้พื้นที่เก็บมาก)</p>
      <div className="grid gap-3 sm:grid-cols-4">
        {scans.map((sc, i) => (
          <div key={i} className="space-y-1.5 rounded-xl border border-slate-200 p-2">
            <div className="relative">
              <img src={sc.src} alt={`เอกสาร ${i + 1}`} className="aspect-[3/4] w-full rounded-md object-cover" />
              <button onClick={() => up({ appendixScans: scans.filter((_, k) => k !== i) })} className="absolute right-1 top-1 rounded-md bg-white/90 p-1 text-red-600 shadow-sm" aria-label="ลบ">
                <Trash2 size={13} />
              </button>
            </div>
            <input
              value={sc.caption}
              onChange={(e) => up({ appendixScans: scans.map((x, k) => (k === i ? { ...x, caption: e.target.value } : x)) })}
              placeholder="หัวเรื่อง (ว่างได้)"
              className={`${inputCls} !py-1 text-xs`}
            />
          </div>
        ))}
        {scans.length < 20 && <DropZone label="เพิ่มเอกสาร" busy={busy} compact onClick={() => ref.current?.click()} onFiles={(f) => add(f)} />}
      </div>
      <input ref={ref} type="file" accept="image/*" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
    </Card>
  );
}

function StepReport({ r, set }: StepProps) {
  const rp = reportOf(r);
  const photoRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const up = (patch: Partial<ActivityReport>) => set('report', { ...rp, ...patch });
  const total = summarizeItems(r.items, r.vatMode).grandTotal;
  const updateIndicator = (i: number, patch: Partial<ActivityReport['indicators'][number]>) =>
    up({ indicators: rp.indicators.map((x, k) => (k === i ? { ...x, ...patch } : x)) });

  const addPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const imgs = await Promise.all(Array.from(files).map((f) => compressImage(f, 960, 0.72)));
      up({ photos: [...rp.photos, ...imgs.map((src) => ({ src, caption: '' }))].slice(0, 12) });
    } catch (e) {
      window.alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="rounded-2xl border border-teal-200 bg-teal-50 px-5 py-4 text-sm text-teal-900">
        ส่วนนี้ใช้ทำ <b>รายงานผลการดำเนินโครงการ/กิจกรรม</b> ที่ส่งงานแผนงานหลังจบกิจกรรม — กรอกภายหลังได้ ไม่กระทบชุดจัดซื้อ
      </div>
      <Card title="ข้อมูลผู้รายงาน" icon={<Users size={18} className="text-teal-700" />}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="ระดับชั้นที่สอน">
            <TextInput value={rp.classLevel} onChange={(v) => up({ classLevel: v })} placeholder="ป.6" />
          </Field>
          <Field label="กลุ่มสาระการเรียนรู้">
            <TextInput value={rp.subjectGroup} onChange={(v) => up({ subjectGroup: v })} placeholder="วิทยาศาสตร์และเทคโนโลยี" />
          </Field>
          <Field label="กลุ่มบริหารงาน">
            <TextInput value={rp.adminGroup} onChange={(v) => up({ adminGroup: v })} placeholder="วิชาการ" />
          </Field>
          <Field label="ระยะเวลาดำเนินการ">
            <TextInput value={rp.period} onChange={(v) => up({ period: v })} placeholder="10 - 14 สิงหาคม 2569" />
          </Field>
          <Field label="ผู้รับผิดชอบโครงการ/กิจกรรม" className="sm:col-span-2">
            <TextInput value={rp.responsibles} onChange={(v) => up({ responsibles: v })} placeholder={r.requester.name || 'ชื่อผู้รับผิดชอบ'} />
          </Field>
          <Field label="เลขที่บันทึกรายงาน" hint="เช่น บท.005/2569">
            <TextInput value={rp.memoNo} onChange={(v) => up({ memoNo: v })} />
          </Field>
          <Field label="วันที่รายงาน" hint="พิมพ์เมื่อติ๊ก “พิมพ์วันที่”">
            <TextInput type="date" value={rp.reportDate} onChange={(v) => up({ reportDate: v })} />
          </Field>
        </div>
      </Card>

      <Card title="ส่วนที่ 1–2: ข้อมูลโครงการและผลการดำเนินงาน" icon={<FileText size={18} className="text-teal-700" />}>
        <div className="space-y-4">
          <Field label="สนองนโยบาย/กลยุทธ์/จุดเน้น/มาตรฐาน" hint="หัวข้อพิมพ์ชิดซ้าย (ตัวหนา) — ข้อย่อยเว้นวรรค 2 ช่องนำหน้า">
            <TextArea value={rp.alignment} onChange={(v) => up({ alignment: v })} rows={8} />
          </Field>
          <Field label="วัตถุประสงค์ (1 บรรทัดต่อ 1 ข้อ)">
            <TextArea value={rp.objectives} onChange={(v) => up({ objectives: v })} placeholder="เพื่อส่งเสริมให้นักเรียน..." />
          </Field>
          <Field label="ความสำเร็จการดำเนินโครงการ/กิจกรรม">
            <div className="space-y-2">
              {(Object.keys(ACTIVITY_STATUS_LABEL) as ActivityStatus[]).map((st) => (
                <label key={st} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="activity-status" checked={rp.status === st} onChange={() => up({ status: st })} className="size-4 accent-teal-700" />
                  {ACTIVITY_STATUS_LABEL[st]}
                </label>
              ))}
              {rp.status === 'NOT_DONE' && <TextInput value={rp.notDoneReason} onChange={(v) => up({ notDoneReason: v })} placeholder="เนื่องจาก..." />}
            </div>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="เป้าหมายเชิงปริมาณ (1 บรรทัดต่อ 1 ข้อ)">
              <TextArea value={rp.quantTargets} onChange={(v) => up({ quantTargets: v })} placeholder="นักเรียนร้อยละ 90 เข้าร่วมกิจกรรม" />
            </Field>
            <Field label="เป้าหมายเชิงคุณภาพ">
              <TextArea value={rp.qualTargets} onChange={(v) => up({ qualTargets: v })} placeholder="นักเรียนมีความรู้ ความเข้าใจ..." />
            </Field>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-slate-700">ผลสำเร็จตามตัวชี้วัด (ร้อยละ)</span>
              <Button icon={<Plus size={15} />} onClick={() => up({ indicators: [...rp.indicators, { text: '', target: '', result: '' }] })}>
                เพิ่มตัวชี้วัด
              </Button>
            </div>
            <div className="space-y-2">
              {rp.indicators.map((row, i) => (
                <div key={i} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-100 p-2 sm:grid-cols-[1fr_80px_100px_36px] sm:border-0 sm:p-0">
                  <input value={row.text} onChange={(e) => updateIndicator(i, { text: e.target.value })} className={inputCls} placeholder="ตัวชี้วัดความสำเร็จ" />
                  <div className="grid grid-cols-[1fr_1fr_36px] gap-2 sm:contents">
                    <input value={row.target} onChange={(e) => updateIndicator(i, { target: e.target.value })} className={`${inputCls} text-center`} placeholder="เป้าหมาย" />
                    <input value={row.result} onChange={(e) => updateIndicator(i, { result: e.target.value })} className={`${inputCls} text-center`} placeholder="ผลที่ได้" />
                    <button
                      onClick={() => up({ indicators: rp.indicators.filter((_, k) => k !== i) })}
                      className="rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label="ลบตัวชี้วัด"
                    >
                      <Trash2 size={15} className="mx-auto" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="ผลสำเร็จโดยรวม (ร้อยละ)">
              <TextInput value={rp.overallPercent} onChange={(v) => up({ overallPercent: v })} />
            </Field>
            <Field label="ความพึงพอใจ ค่าเฉลี่ย">
              <TextInput value={rp.satisfactionMean} onChange={(v) => up({ satisfactionMean: v })} placeholder="4.52" />
            </Field>
            <Field label="อยู่ในระดับ">
              <TextInput value={rp.satisfactionLevel} onChange={(v) => up({ satisfactionLevel: v })} placeholder="มากที่สุด" />
            </Field>
          </div>
          <Field
            label="งบประมาณที่ได้รับอนุมัติสำหรับกิจกรรมนี้ (บาท)"
            hint={`ว่าง = ใช้ยอดขอใช้ครั้งนี้ ${formatMoney(total)} บาท · งบที่ใช้ไปรวมจากทุกชุดเอกสารของกิจกรรมเดียวกันอัตโนมัติ`}
          >
            <input
              type="number"
              value={rp.approvedBudget ?? ''}
              onChange={(e) => up({ approvedBudget: e.target.value === '' ? null : parseNumber(e.target.value) })}
              className={`${inputCls} sm:w-60`}
            />
          </Field>
        </div>
      </Card>

      <Card title="ส่วนที่ 3: สรุปผลในภาพรวม" icon={<Check size={18} className="text-teal-700" />}>
        <div className="space-y-4">
          <Field label="จุดเด่น (1 บรรทัดต่อ 1 ข้อ)">
            <TextArea value={rp.strengths} onChange={(v) => up({ strengths: v })} />
          </Field>
          <Field label="จุดที่ควรพัฒนา">
            <TextArea value={rp.improvements} onChange={(v) => up({ improvements: v })} />
          </Field>
          <Field label="ข้อเสนอแนะ">
            <TextArea value={rp.suggestions} onChange={(v) => up({ suggestions: v })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="หัวแบบสำรวจ (ต่อจากชื่อโรงเรียน)" className="sm:col-span-2">
              <TextInput value={rp.evalSubtitle ?? ''} onChange={(v) => up({ evalSubtitle: v })} placeholder="ภาคเรียนที่ 2 ปีการศึกษา 2569" />
            </Field>
            <Field label="จำนวนผู้ตอบแบบสำรวจ">
              <NumberInput value={rp.evalRespondents ?? 0} onChange={(v) => up({ evalRespondents: v || undefined })} step="1" min={0} />
            </Field>
            <Field label="กลุ่มผู้ตอบ (ส่วนที่ 1 ของแบบสำรวจ)" hint="คั่นด้วย , — ว่าง = ไม่มีส่วนที่ 1" className="sm:col-span-3">
              <TextInput value={rp.evalGroups ?? ''} onChange={(v) => up({ evalGroups: v })} placeholder="อนุบาล, ป.1-3, ป.4-6, ม.1-3" />
            </Field>
          </div>
          <EvalEditor rp={rp} up={up} />
          <AttendanceEditor rp={rp} up={up} />
          <div className="hidden">
            <Field label="ข้อประเมิน 3.4 (กำหนดเอง)">
              <TextInput value={rp.extraEvalItems[0]} onChange={(v) => up({ extraEvalItems: [v, rp.extraEvalItems[1]] })} />
            </Field>
            <Field label="ข้อประเมิน 3.5 (กำหนดเอง)">
              <TextInput value={rp.extraEvalItems[1]} onChange={(v) => up({ extraEvalItems: [rp.extraEvalItems[0], v] })} />
            </Field>
          </div>
        </div>
      </Card>

      <ScanEditor rp={rp} up={up} />
      <Card title="ภาพกิจกรรม (2 ภาพต่อหน้า พร้อมคำบรรยาย)" icon={<Camera size={18} className="text-teal-700" />}>
        <div className="grid gap-4 sm:grid-cols-2">
          {rp.photos.map((ph, i) => (
            <div key={i} className="space-y-2 rounded-xl border border-slate-200 p-3">
              <div className="relative">
                <img src={ph.src} alt={`ภาพกิจกรรม ${i + 1}`} className="aspect-[4/3] w-full rounded-lg object-cover" />
                <button
                  onClick={() => up({ photos: rp.photos.filter((_, k) => k !== i) })}
                  className="absolute right-1.5 top-1.5 rounded-md bg-white/90 p-1 text-red-600 shadow-sm"
                  aria-label="ลบภาพ"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <TextInput
                value={ph.caption}
                onChange={(v) => up({ photos: rp.photos.map((x, k) => (k === i ? { ...x, caption: v } : x)) })}
                placeholder="คำบรรยายใต้ภาพ"
              />
            </div>
          ))}
          {rp.photos.length < 12 && <DropZone label="เพิ่มภาพกิจกรรม" busy={busy} onClick={() => photoRef.current?.click()} onFiles={(f) => addPhotos(f)} />}
        </div>
        <input
          ref={photoRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void addPhotos(e.target.files);
            e.target.value = '';
          }}
        />
      </Card>
    </>
  );
}

function StepReview({ r, issues, vendors, projects }: { r: ProcurementRecord; issues: string[]; vendors: Vendor[]; projects: Project[] }) {
  const terms = getTerms(r.type);
  const vendor = vendors.find((v) => v.id === r.vendorId);
  const project = projects.find((p) => p.id === r.projectId);
  const summary = summarizeItems(r.items, r.vatMode);
  const isAdvance = r.type === 'ADVANCE_BUY';
  const partyLabel = isAdvance ? 'ผู้สำรองจ่าย' : terms.party;
  const partyValue = isAdvance ? (r.advancePayer?.name || '—') : (vendor?.name ?? '—');
  const rows: Array<[string, string]> = [
    ['ประเภท', PROCUREMENT_TYPE_LABEL[r.type]],
    ['โครงการ', project?.name ?? '—'],
    ['กิจกรรม', r.activityName || '—'],
    ['งาน', `${terms.action}${r.title}`],
    ['ผู้รับผิดชอบ', r.requester.name || '—'],
    [partyLabel, partyValue],
    ['จำนวนเงิน', `${formatMoney(summary.grandTotal)} บาท (${toThaiBahtText(summary.grandTotal)})`],
    ['คณะกรรมการตรวจรับ', r.committee.slice(0, r.committeeSize).map((c) => c.name || '…').join(', ')],
    ['ไฟล์แนบ', `${r.idCardImage ? 'บัตรประชาชน 1 รูป' : 'ไม่มีบัตรประชาชน'} · ภาพถ่าย ${r.deliveryPhotos.length} ภาพ`],
  ];
  return (
    <Card title={isAdvance ? 'ตรวจทานก่อนพิมพ์ชุดเอกสารสำรองจ่าย' : 'ตรวจทานก่อนพิมพ์ชุดเอกสาร'} icon={<Check size={18} className="text-teal-700" />}>
      <dl className="divide-y divide-slate-100 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="grid gap-1 py-2.5 sm:grid-cols-[160px_1fr]">
            <dt className="text-slate-500">{k}</dt>
            <dd className="text-slate-900">{v}</dd>
          </div>
        ))}
      </dl>
      {issues.length === 0 ? (
        <p className="mt-4 flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <Check size={16} /> ข้อมูลครบ พร้อมพิมพ์
        </p>
      ) : (
        <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          ยังพิมพ์ได้ แต่ช่องที่ขาดจะเป็นเส้นจุด: {issues.join(', ')}
        </p>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// ความคืบหน้า 3 ช่วงของกิจกรรม
// ---------------------------------------------------------------------------

const STAGE_PILL: Array<{ key: 'before' | 'procure' | 'after'; label: string }> = [
  { key: 'before', label: 'ขออนุญาต' },
  { key: 'procure', label: 'จัดซื้อจัดจ้าง' },
  { key: 'after', label: 'สรุปกิจกรรม' },
];

const PILL_STYLE: Record<StageState, string> = {
  done: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  partial: 'bg-amber-50 text-amber-800 ring-amber-200',
  todo: 'bg-slate-50 text-slate-500 ring-slate-200',
};

function StagePills({ record, onPrint }: { record: ProcurementRecord; onPrint: (stage: FormStage) => void }) {
  const st = stageStatus(record);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1">
      {STAGE_PILL.map((s, i) => (
        <span key={s.key} className="flex items-center gap-1">
          {i > 0 && <ArrowRight size={11} className="text-slate-300" />}
          <button
            onClick={() => onPrint(s.key)}
            title={`พิมพ์เอกสารช่วง${s.label}`}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 transition hover:brightness-95 ${PILL_STYLE[st[s.key]]}`}
          >
            {st[s.key] === 'done' ? <Check size={11} /> : st[s.key] === 'partial' ? <Pencil size={10} /> : null}
            {s.label}
          </button>
        </span>
      ))}
    </div>
  );
}

function TeachersCard({ config, setConfig }: { config: SchoolConfig; setConfig: Setter<SchoolConfig> }) {
  const teachers = config.teachers ?? [];
  const update = (list: Person[]) => setConfig((c) => ({ ...c, teachers: list }));
  return (
    <Card
      title="รายชื่อครู/บุคลากร (สำหรับเลือกชื่อ)"
      icon={<Users size={18} className="text-teal-700" />}
      className="lg:col-span-2"
      actions={<Button icon={<Plus size={16} />} onClick={() => update([...teachers, { name: '', position: 'ครู' }])}>เพิ่มชื่อ</Button>}
    >
      <p className="mb-3 text-sm text-slate-500">
        เพิ่มครั้งเดียว แล้วเวลากรอกผู้รับผิดชอบ กรรมการตรวจรับ หรือผู้ตกลงราคา แค่พิมพ์บางส่วนแล้วเลือก — ตำแหน่งเติมให้อัตโนมัติ
      </p>
      <div className="space-y-2">
        {teachers.map((t, i) => (
          <div key={i} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-100 p-2 sm:grid-cols-[1fr_180px_36px] sm:border-0 sm:p-0">
            <input value={t.name} onChange={(e) => update(teachers.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} className={inputCls} placeholder="ชื่อ-สกุล" />
            <div className="grid grid-cols-[1fr_36px] gap-2 sm:contents">
              <input value={t.position} onChange={(e) => update(teachers.map((x, k) => (k === i ? { ...x, position: e.target.value } : x)))} className={inputCls} placeholder="ตำแหน่ง" />
              <button onClick={() => update(teachers.filter((_, k) => k !== i))} className="rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label="ลบชื่อ">
                <Trash2 size={15} className="mx-auto" />
              </button>
            </div>
          </div>
        ))}
        {teachers.length === 0 && <p className="text-sm text-slate-400">ยังไม่มีรายชื่อ</p>}
      </div>
    </Card>
  );
}

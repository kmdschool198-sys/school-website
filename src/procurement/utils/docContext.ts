// ============================================================================
// บริบทและข้อความกลางของเอกสาร — ใช้ร่วมกันระหว่างหน้าพิมพ์ (HTML) และส่งออก Word
// ============================================================================

import {
  type BudgetSource,
  type ExpenseCategory,
  type Person,
  type ProcurementRecord,
  type ProcurementTerms,
  type Project,
  type SchoolConfig,
  type Vendor,
  type ActivityReport,
  DATE_FIELDS,
  docYearOf,
  isBuyType,
  committeeRoleLabel,
  reportOf,
  getTerms,
} from '../types/procurement.ts';
import {
  type BudgetBalance,
  type PriceSummary,
  formatDocNumber,
  formatMoney,
  formatThaiDate,
  summarizeItems,
  toThaiBahtText,
  withholdingTax,
} from './thaiFormatters.ts';

export const CATEGORY_COLS: ExpenseCategory[] = ['COMPENSATION', 'SERVICE', 'MATERIAL', 'UTILITY', 'OTHER'];
export const SOURCE_COLS: BudgetSource[] = ['SUBSIDY', 'ACTIVITY', 'SUPPORT', 'INCOME', 'OTHER'];

// ---------------------------------------------------------------------------
// บริบทเอกสาร
// ---------------------------------------------------------------------------

export interface DocCtx {
  r: ProcurementRecord;
  c: SchoolConfig;
  v: Vendor | undefined;
  p: Project | undefined;
  t: ProcurementTerms;
  s: PriceSummary;
  b: BudgetBalance | null;
  wht: number;
  net: number;
  committee: Array<{ name: string; position: string; role: string }>;
  /** รายงานผลการดำเนินกิจกรรม */
  rp: ActivityReport;
  /** ยอดใช้จ่ายรวมของกิจกรรมนี้ (ทุกชุดเอกสารที่เป็นโครงการ+กิจกรรมเดียวกัน) */
  activitySpent: number;
}

export const DOTS = '..............................';

/** วันที่ไทย หรือเส้นจุดถ้ายังไม่กรอก */
export function dt(iso: string, dots = DOTS): string {
  return formatThaiDate(iso) || dots;
}

export function or(v: string | undefined, dots = DOTS): string {
  return v && v.trim() ? v : dots;
}

export function money(n: number): string {
  return formatMoney(n);
}

export function baht(n: number): string {
  return `${formatMoney(n)} บาท (${toThaiBahtText(n)})`;
}

export function vendorSigner(v: Vendor | undefined): Person {
  if (!v) return { name: DOTS, position: '' };
  if (v.kind === 'PERSON' || !v.representative.trim()) return { name: v.name, position: v.kind === 'PERSON' ? '' : v.representativeTitle };
  return { name: v.representative, position: `${v.representativeTitle} ${v.name}`.trim() };
}

/** "จำนวน 21 รายการ" หรือ "จำนวน 1 งาน" สำหรับงานจ้างรายการเดียว */
export function qtyPhrase(ctx: DocCtx): string {
  const { r } = ctx;
  if (!isBuyType(r.type) && r.items.length === 1) {
    const it = r.items[0];
    return `จำนวน ${it.quantity} ${it.unit || 'งาน'}`;
  }
  return `จำนวน ${r.items.length} รายการ`;
}

export function workName(ctx: DocCtx): string {
  return `${ctx.t.action}${ctx.r.title || DOTS}`;
}

export function committeeTitle(ctx: DocCtx): string {
  return ctx.r.committeeSize === 1 ? 'ผู้ตรวจรับพัสดุ' : 'คณะกรรมการตรวจรับพัสดุ';
}

export function memoNo(ctx: DocCtx, run: number | null, base = ctx.r.procurementMemoNo): string {
  return formatDocNumber(ctx.c.docPrefix, base, run, docYearOf(ctx.r));
}

export function buildDocCtx(
  record: ProcurementRecord,
  config: SchoolConfig,
  vendor: Vendor | undefined,
  project: Project | undefined,
  budget: BudgetBalance | null,
  activitySpent?: number,
): DocCtx {
  // ค่าเริ่มต้นตามแบบฟอร์มโรงเรียน: ไม่พิมพ์วันที่ เว้นให้เขียนด้วยมือ
  if (!record.printDates) {
    record = { ...record };
    for (const k of DATE_FIELDS) if (k !== 'commandDate') record[k] = '';
  }
  const rp = reportOf(record);
  if (!record.printDates) rp.reportDate = '';
  const t = getTerms(record.type);
  const s = summarizeItems(record.items, record.vatMode);
  const wht = withholdingTax(s, record.withholdingTaxPercent);
  return {
    r: record,
    c: config,
    v: vendor,
    p: project,
    t,
    s,
    b: budget,
    wht,
    net: Math.round((s.grandTotal - wht) * 100) / 100,
    committee: record.committee.slice(0, record.committeeSize).map((m, i) => ({
      ...m,
      role: committeeRoleLabel(i, record.committeeSize),
    })),
    rp,
    activitySpent: activitySpent ?? s.grandTotal,
  };
}

// ============================================================================
// ตัวช่วยลดงานกรอกซ้ำ: เลขที่หนังสือถัดไป, ค่าเริ่มต้นจากชุดก่อน, รายชื่อบุคลากร
// ============================================================================

import {
  type Person,
  type ProcurementRecord,
  type ProcurementType,
  type SchoolConfig,
  emptyRecord,
  emptyReport,
  docYearOf,
  getTerms,
  isBuyType,
  reportOf,
} from '../types/procurement.ts';
import { lineTotal } from './thaiFormatters.ts';

/** แยกเลขท้ายของรหัส เช่น "กง098" หรือ "กง098/2569" → { prefix: "กง", n: 98, width: 3 } */
function splitCode(code: string): { prefix: string; n: number; width: number } | null {
  const head = code.trim().split('/')[0].trim();
  const m = /^(.*?)(\d+)$/.exec(head);
  if (!m) return null;
  return { prefix: m[1], n: Number(m[2]), width: m[2].length };
}

/** แยกเลขลำดับ/ปี เช่น "051/2569" → { n: 51, width: 3, year: "2569" } */
function splitRunning(no: string): { n: number; width: number; year: string } | null {
  const m = /^(\d+)\s*\/\s*(\d{4})$/.exec(no.trim());
  if (!m) return null;
  return { n: Number(m[1]), width: m[1].length, year: m[2] };
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

export interface NextNumbers {
  requestMemoNo: string;
  procurementMemoNo: string;
  orderNo: string;
  commandNo: string;
}

/**
 * เลขที่ถัดไปจากชุดเอกสารที่มีอยู่
 * - เลขหนังสือ กง ใช้เลขเดียวกันทั้งบันทึกขออนุญาตและชุดจัดซื้อ (กง005 → ชุดเบิก กง005.1–.3)
 * - เลขใบสั่ง และเลขคำสั่ง นับต่อภายในปีเดียวกัน
 */
export function nextNumbers(records: ProcurementRecord[], year: string, type: ProcurementType, excludeId?: string): NextNumbers {
  const others = records.filter((r) => r.id !== excludeId);
  let memo: { prefix: string; n: number; width: number } = { prefix: 'กง', n: 0, width: 3 };
  for (const r of others) {
    if (docYearOf(r) !== year) continue;
    for (const code of [r.requestMemoNo, r.procurementMemoNo]) {
      const c = splitCode(code ?? '');
      if (c && c.n >= memo.n) memo = c;
    }
  }
  const maxIn = (pick: (r: ProcurementRecord) => string, sameType: boolean) => {
    let best = { n: 0, width: 3 };
    for (const r of others) {
      if (sameType && isBuyType(r.type) !== isBuyType(type)) continue;
      const v = splitRunning(pick(r) ?? '');
      if (v && v.year === year && v.n >= best.n) best = { n: v.n, width: v.width };
    }
    return best;
  };
  // ใบสั่งซื้อกับใบสั่งจ้างนับเลขแยกกัน; สำรองจ่ายไม่มีใบสั่งซื้อ
  const order = type === 'ADVANCE_BUY' ? { n: 0, width: 3 } : maxIn((r) => r.orderNo, true);
  const command = maxIn((r) => r.commandNo, false);
  const hasMemo = memo.n > 0;
  return {
    requestMemoNo: hasMemo ? `${memo.prefix}${pad(memo.n + 1, memo.width)}` : '',
    procurementMemoNo: hasMemo ? `${memo.prefix}${pad(memo.n + 1, memo.width)}` : '',
    orderNo: type === 'ADVANCE_BUY' ? '' : order.n ? `${pad(order.n + 1, order.width)}/${year}` : '',
    commandNo: command.n ? `${pad(command.n + 1, command.width)}/${year}` : '',
  };
}

function latest(records: ProcurementRecord[]): ProcurementRecord | undefined {
  return [...records].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];
}

/** ชุดเอกสารใหม่: ดึงผู้รับผิดชอบ/กรรมการ/โครงการจากชุดล่าสุด (เน้นของครูคนปัจจุบัน) และเติมเลขที่ถัดไปให้ */
export function newRecordFromHistory(
  config: SchoolConfig,
  type: ProcurementType,
  records: ProcurementRecord[],
  currentUserEmail?: string,
): ProcurementRecord {
  const base = emptyRecord(config, type);
  const normEmail = (currentUserEmail ?? '').trim().toLowerCase();
  const ownRecords = normEmail
    ? records.filter((r) => (r.createdByEmail ?? '').trim().toLowerCase() === normEmail)
    : [];
  const last = latest(records);
  const ownLast = latest(ownRecords);
  const filled: ProcurementRecord = last
    ? {
        ...base,
        academicYear: (ownLast ?? last).academicYear || base.academicYear,
        docYear: base.docYear,
        projectId: (ownLast ?? last).projectId,
        requester: ownLast?.requester?.name ? { ...ownLast.requester } : { name: '', position: '' },
        groupHead: { ...(ownLast ?? last).groupHead },
        priceNegotiator: { ...(ownLast ?? last).priceNegotiator },
        committeeSize: (ownLast ?? last).committeeSize,
        committee: (ownLast ?? last).committee.map((m) => ({ ...m })),
        vatMode: type === 'BUY' ? (ownLast ?? last).vatMode : 'NONE',
        advancePayer: type === 'ADVANCE_BUY'
          ? (ownLast?.advancePayer ? { ...ownLast.advancePayer } : undefined)
          : undefined,
        deliveryDays: (ownLast ?? last).deliveryDays,
        priceValidDays: (ownLast ?? last).priceValidDays,
        report: {
          ...emptyReport(),
          classLevel: reportOf(ownLast ?? last).classLevel,
          subjectGroup: reportOf(ownLast ?? last).subjectGroup,
          adminGroup: reportOf(ownLast ?? last).adminGroup,
        },
      }
    : base;
  const nums = nextNumbers(records, docYearOf(filled), type);
  return { ...filled, ...nums, items: filled.items.map((it) => ({ ...it, category: getTerms(type).defaultCategory })) };
}

/** รายชื่อบุคลากรสำหรับเลือกชื่อ (ไม่ซ้ำ): บุคลากรในตั้งค่า + ชื่อที่เคยใช้ในชุดเอกสาร */
export function peopleDirectory(config: SchoolConfig, records: ProcurementRecord[]): Person[] {
  const map = new Map<string, Person>();
  const add = (p?: Person) => {
    const name = p?.name?.trim();
    if (name && !map.has(name)) map.set(name, { name, position: p?.position ?? '' });
  };
  (config.teachers ?? []).forEach(add);
  [config.director, config.deputyDirector, config.headOfficer, config.officer, config.planHead, config.financeOfficer, config.generalAdminHead].forEach(add);
  for (const r of records) {
    add(r.requester);
    r.committee.forEach(add);
    add(r.priceNegotiator);
    add(r.groupHead);
  }
  return [...map.values()];
}

// ---------------------------------------------------------------------------
// สถานะความคืบหน้าของกิจกรรม
// ---------------------------------------------------------------------------

export type StageState = 'done' | 'partial' | 'todo';

export function stageStatus(r: ProcurementRecord): { before: StageState; procure: StageState; after: StageState } {
  const before: StageState = r.projectId && r.requester.name.trim() ? 'done' : r.requester.name.trim() || r.projectId ? 'partial' : 'todo';
  const priced = r.items.some((i) => i.description.trim() && lineTotal(i) > 0);
  const hasParty = r.type === 'ADVANCE_BUY' ? !!r.advancePayer?.name?.trim() : !!r.vendorId;
  const procure: StageState = hasParty && priced && r.committee.slice(0, r.committeeSize).every((m) => m.name.trim())
    ? 'done'
    : hasParty || priced
      ? 'partial'
      : 'todo';
  const rp = reportOf(r);
  const filled = [rp.objectives, rp.quantTargets, rp.strengths, rp.period].filter((x) => x.trim()).length + (rp.photos.length ? 1 : 0);
  const after: StageState = filled >= 3 ? 'done' : filled > 0 ? 'partial' : 'todo';
  return { before, procure, after };
}

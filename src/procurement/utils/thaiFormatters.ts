// ============================================================================
// ตัวจัดรูปแบบภาษาไทยสำหรับเอกสารราชการ
// ============================================================================

import type { LineItem, VatMode } from '../types/procurement.ts';

const DIGIT = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const POSITION = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];

/** อ่านเลขกลุ่มไม่เกิน 6 หลัก (0–999,999) โดย hasHigher = มีหลักล้านขึ้นไปนำหน้า */
function readGroup(n: number, hasHigher: boolean): string {
  if (n === 0) return '';
  const digits = String(n).split('').map(Number).reverse();
  let out = '';
  for (let i = digits.length - 1; i >= 0; i--) {
    const d = digits[i];
    if (d === 0) continue;
    if (i === 1) {
      // หลักสิบ: 1 → "สิบ", 2 → "ยี่สิบ"
      out += d === 1 ? 'สิบ' : d === 2 ? 'ยี่สิบ' : DIGIT[d] + 'สิบ';
    } else if (i === 0) {
      // หลักหน่วย: 1 → "เอ็ด" เมื่อมีหลักที่สูงกว่า
      out += d === 1 && (n > 1 || hasHigher) ? 'เอ็ด' : DIGIT[d];
    } else {
      out += DIGIT[d] + POSITION[i];
    }
  }
  return out;
}

/** อ่านจำนวนเต็มบวก (รองรับหลักล้านซ้อน เช่น ล้านล้าน) */
function readInteger(n: number): string {
  if (n === 0) return DIGIT[0];
  const groups: number[] = [];
  let rest = n;
  while (rest > 0) {
    groups.push(rest % 1_000_000);
    rest = Math.floor(rest / 1_000_000);
  }
  let out = '';
  for (let g = groups.length - 1; g >= 0; g--) {
    const text = readGroup(groups[g], g < groups.length - 1);
    out += text;
    if (g > 0 && (text || out)) out += 'ล้าน';
  }
  return out;
}

/**
 * แปลงตัวเลขเป็นคำอ่านจำนวนเงินบาทตามหลักราชการ
 * toThaiBahtText(9075)      → "เก้าพันเจ็ดสิบห้าบาทถ้วน"
 * toThaiBahtText(101.25)    → "หนึ่งร้อยเอ็ดบาทยี่สิบห้าสตางค์"
 * toThaiBahtText(0.5)       → "ห้าสิบสตางค์"
 */
export function toThaiBahtText(num: number): string {
  if (!Number.isFinite(num)) return '';
  const negative = num < 0;
  const satangTotal = Math.round(Math.abs(num) * 100);
  const baht = Math.floor(satangTotal / 100);
  const satang = satangTotal % 100;

  let text = '';
  if (baht > 0) text += readInteger(baht) + 'บาท';
  if (satang === 0) {
    text += baht === 0 ? 'ศูนย์บาทถ้วน' : 'ถ้วน';
  } else {
    text += readGroup(satang, false) + 'สตางค์';
  }
  return (negative ? 'ลบ' : '') + text;
}

export const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

export const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];

function parseISODate(dateStr: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec((dateStr ?? '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, m: mo, d };
}

/** ปี ค.ศ. → พ.ศ. (ถ้าเป็น พ.ศ. อยู่แล้ว ไม่บวกซ้ำ) */
function toBuddhistYear(y: number): number {
  return y > 2400 ? y : y + 543;
}

/**
 * แปลง YYYY-MM-DD เป็นวันที่แบบไทยเต็ม
 * formatThaiDate('2026-05-05') → "5 พฤษภาคม 2569"
 * ค่าว่าง/ไม่ถูกต้อง → ""
 */
export function formatThaiDate(dateStr: string): string {
  const p = parseISODate(dateStr);
  if (!p) return '';
  return `${p.d} ${THAI_MONTHS[p.m - 1]} ${toBuddhistYear(p.y)}`;
}

/** "5 พ.ค. 69" สำหรับตาราง */
export function formatThaiDateShort(dateStr: string): string {
  const p = parseISODate(dateStr);
  if (!p) return '';
  return `${p.d} ${THAI_MONTHS_SHORT[p.m - 1]} ${String(toBuddhistYear(p.y)).slice(-2)}`;
}

/** "5 พฤษภาคม พ.ศ. 2569" สำหรับคำสั่ง */
export function formatThaiDateWithEra(dateStr: string): string {
  const p = parseISODate(dateStr);
  if (!p) return '';
  return `${p.d} ${THAI_MONTHS[p.m - 1]} พ.ศ. ${toBuddhistYear(p.y)}`;
}

/** ตัวเลขเงิน 2 ตำแหน่ง มีจุลภาค: 9075 → "9,075.00" */
export function formatMoney(n: number): string {
  return (Number.isFinite(n) ? n : 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** ตัวเลขเงินแบบไม่มีทศนิยมเมื่อเป็นจำนวนเต็ม: 9075 → "9,075", 8481.31 → "8,481.31" */
export function formatMoneyShort(n: number): string {
  const v = round2(Number.isFinite(n) ? n : 0);
  return Number.isInteger(v) ? v.toLocaleString('en-US') : formatMoney(v);
}

/** แยกบาท/สตางค์สำหรับตารางราชการ: 8481.31 → ["8,481", "31"] */
export function splitBahtSatang(n: number): [string, string] {
  const satangTotal = Math.round(Math.abs(n) * 100);
  const baht = Math.floor(satangTotal / 100);
  const satang = satangTotal % 100;
  return [(n < 0 ? '-' : '') + baht.toLocaleString('en-US'), String(satang).padStart(2, '0')];
}

/** แปลงข้อความตัวเลข (มีจุลภาค/ช่องว่าง) เป็น number */
export function parseNumber(input: string | number | undefined | null): number {
  if (typeof input === 'number') return Number.isFinite(input) ? input : 0;
  if (!input) return 0;
  const cleaned = String(input).replace(/[,\s฿บาท]/g, '');
  const v = Number.parseFloat(cleaned);
  return Number.isFinite(v) ? v : 0;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// ---------------------------------------------------------------------------
// การคำนวณราคา / ภาษีมูลค่าเพิ่ม
// ---------------------------------------------------------------------------

export interface PriceSummary {
  /** ผลรวมตามรายการ (ราคาต่อหน่วย × จำนวน) */
  itemsTotal: number;
  /** มูลค่าสินค้าหรือบริการ (ก่อน VAT) */
  subtotal: number;
  vat: number;
  /** รวมเป็นเงินทั้งสิ้น */
  grandTotal: number;
}

export function lineTotal(item: Pick<LineItem, 'quantity' | 'unitPrice'>): number {
  return round2(parseNumber(item.quantity) * parseNumber(item.unitPrice));
}

/**
 * คำนวณ VAT 3 โหมด
 * - NONE:     ไม่มี VAT
 * - INCLUDED: ราคารวม VAT แล้ว → ถอด VAT ย้อนกลับ (9,075 → 8,481.31 + 593.69)
 * - EXCLUDED: ราคายังไม่รวม VAT → บวก 7%
 */
export function calculateVat(itemsTotal: number, mode: VatMode): PriceSummary {
  const total = round2(itemsTotal);
  if (mode === 'INCLUDED') {
    const subtotal = round2((total * 100) / 107);
    return { itemsTotal: total, subtotal, vat: round2(total - subtotal), grandTotal: total };
  }
  if (mode === 'EXCLUDED') {
    const vat = round2(total * 0.07);
    return { itemsTotal: total, subtotal: total, vat, grandTotal: round2(total + vat) };
  }
  return { itemsTotal: total, subtotal: total, vat: 0, grandTotal: total };
}

export function summarizeItems(items: LineItem[], mode: VatMode): PriceSummary {
  return calculateVat(
    items.reduce((sum, it) => sum + lineTotal(it), 0),
    mode,
  );
}

/** ภาษีหัก ณ ที่จ่าย คิดจากมูลค่าก่อน VAT */
export function withholdingTax(summary: PriceSummary, percent: number): number {
  if (!percent) return 0;
  return round2((summary.subtotal * percent) / 100);
}

// ---------------------------------------------------------------------------
// งบประมาณโครงการ
// ---------------------------------------------------------------------------

export interface BudgetBalance {
  allocated: number;
  used: number;
  requested: number;
  /** คงเหลือก่อนขอใช้ครั้งนี้ */
  available: number;
  /** คงเหลือสุทธิ = งบจัดสรร - ใช้ไป - ขอใช้ครั้งนี้ */
  remaining: number;
  overBudget: boolean;
}

/** งบจัดสรร - ใช้ไป - ขอใช้ครั้งนี้ = คงเหลือสุทธิ */
export function calculateBudgetBalance(allocated: number, used: number, requested: number): BudgetBalance {
  const a = round2(parseNumber(allocated));
  const u = round2(parseNumber(used));
  const r = round2(parseNumber(requested));
  const available = round2(a - u);
  const remaining = round2(available - r);
  return { allocated: a, used: u, requested: r, available, remaining, overBudget: remaining < 0 };
}

// ---------------------------------------------------------------------------
// เลขที่หนังสือ
// ---------------------------------------------------------------------------

/**
 * สร้างเลขที่หนังสือ: ("ศธ 04024.137", "กง098", 1, "2569") → "ศธ 04024.137/กง098.1/2569"
 * run ว่าง → ไม่มีจุดรัน
 */
export function formatDocNumber(prefix: string, base: string, run: number | null, year: string): string {
  const b = (base ?? '').trim();
  const core = b ? (run ? `${b}.${run}` : b) : '..........';
  return `${prefix}/${core}/${year}`;
}

/** แปลงเลขอารบิกเป็นเลขไทย */
export function toThaiDigits(s: string | number): string {
  return String(s).replace(/[0-9]/g, (d) => '๐๑๒๓๔๕๖๗๘๙'[Number(d)]);
}

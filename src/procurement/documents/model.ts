// ============================================================================
// โมเดลเลย์เอาต์เอกสาร — เขียนแบบฟอร์มครั้งเดียว ใช้ได้ทั้งหน้าพิมพ์ (HTML) และ Word (.docx)
// หน่วย: ความกว้าง/ระยะย่อหน้า = ซม., ระยะห่างบรรทัด/ขนาดอักษร = pt
// ============================================================================

export type Align = 'left' | 'center' | 'right' | 'justify';

export interface Run {
  text: string;
  b?: boolean;
  /** ขีดเส้นใต้ */
  u?: 'dotted' | 'single';
  size?: number;
  /** ใช้ฟอนต์สัญลักษณ์ (☐ ☑ ✓) */
  sym?: boolean;
}

export type Inline = string | Run;

export interface ParaBlock {
  kind: 'p';
  runs: Inline[];
  align?: Align;
  /** ย่อบรรทัดแรก (ซม.) */
  first?: number;
  /** ระยะเยื้องซ้าย (ซม.) */
  left?: number;
  before?: number;
  after?: number;
  size?: number;
  b?: boolean;
  keepNext?: boolean;
}

export interface CellDef {
  content: Block[] | string;
  span?: number;
  rowSpan?: number;
  align?: Align;
  v?: 'top' | 'center' | 'bottom';
  b?: boolean;
  size?: number;
  /** ข้อความแนวตั้ง (หัวตาราง) */
  vertical?: boolean;
  /** ปิดเส้นขอบบางด้าน */
  noBorder?: Array<'top' | 'bottom' | 'left' | 'right'>;
  shade?: boolean;
}

export interface TableBlock {
  kind: 'table';
  /** ความกว้างคอลัมน์ (ซม.) — 0 = ขยายเต็มที่เหลือ */
  widths: number[];
  /** ความกว้างรวม (ซม.) ถ้าไม่กำหนดใช้ความกว้างหน้ากระดาษ */
  total?: number;
  /** เลื่อนตารางจากขอบซ้าย (ซม., ติดลบได้) */
  indent?: number;
  rows: CellDef[][];
  borders?: 'all' | 'none';
  size?: number;
  headerRows?: number;
  /** จัดตารางชิดขวา */
  alignRight?: boolean;
  /** จัดตารางกึ่งกลาง */
  alignCenter?: boolean;
  /** ความสูงขั้นต่ำของแถว (ซม.) ตาม index แถว */
  rowHeights?: Record<number, number>;
}

export interface ImageBlock {
  kind: 'img';
  /** 'garuda' (ตราครุฑ), 'logo' (ตราโรงเรียน) หรือ data URL */
  src: string;
  heightCm?: number;
  widthCm?: number;
  /** ขนาดจริงของรูป (px) สำหรับคำนวณสัดส่วน */
  natural?: { w: number; h: number };
  align?: Align;
}

export interface RuleBlock {
  kind: 'rule';
  style: 'solid' | 'dashed' | 'dotted';
}

export interface SpaceBlock {
  kind: 'space';
  pt: number;
}

export interface PlaceholderBlock {
  kind: 'placeholder';
  text: string;
  widthCm: number;
  heightCm: number;
  align?: Align;
}

export type Block = ParaBlock | TableBlock | ImageBlock | RuleBlock | SpaceBlock | PlaceholderBlock;

export interface DocPage {
  landscape?: boolean;
  blocks: Block[];
}

// ---------------------------------------------------------------------------
// ขนาดหน้ากระดาษ
// ---------------------------------------------------------------------------

export const PAGE = {
  // ตามแบบฟอร์มโรงเรียน (ชุดเบิก 2569): บน 1.5 ล่าง 1.0 ซ้าย 2.5 ขวา 2.0 ซม.
  portrait: { top: 1.5, bottom: 1.0, left: 2.5, right: 2 },
  landscape: { top: 1.5, bottom: 1.5, left: 1.75, right: 1.1 },
};
/** ความกว้างพื้นที่พิมพ์ (ซม.) */
export const PW = 21 - PAGE.portrait.left - PAGE.portrait.right;
export const LW = 29.7 - PAGE.landscape.left - PAGE.landscape.right;
/** ขนาดอักษรเนื้อความ (แบบฟอร์มโรงเรียนใช้ 15.5pt, ตาราง 14pt) */
export const BASE_SIZE = 15.5;
export const TABLE_SIZE = 14;
/** ระยะบรรทัด = ขนาดอักษร × ค่านี้ */
export const LINE_FACTOR = 1.1;
export const GARUDA_RATIO = 339 / 363;

/** ความกว้างคอลัมน์จริง (แทนค่า 0 ด้วยพื้นที่ที่เหลือ) */
export function resolveWidths(t: TableBlock, pageWidth: number): number[] {
  const total = t.total ?? pageWidth;
  const fixed = t.widths.reduce((a, b) => a + b, 0);
  const fills = t.widths.filter((w) => w === 0).length;
  const fill = fills ? Math.max(1, (total - fixed) / fills) : 0;
  return t.widths.map((w) => (w === 0 ? fill : w));
}

// ---------------------------------------------------------------------------
// ตัวช่วยเขียนแบบฟอร์ม
// ---------------------------------------------------------------------------

type POpt = Omit<ParaBlock, 'kind' | 'runs'>;

export function p(runs: Inline[] | string, o: POpt = {}): ParaBlock {
  return { kind: 'p', runs: typeof runs === 'string' ? [runs] : runs, ...o };
}

/** ย่อหน้าราชการ: ย่อบรรทัดแรก 2.5 ซม. กระจายเต็มบรรทัด */
export function para(runs: Inline[] | string, o: POpt = {}): ParaBlock {
  return p(runs, { first: 2.5, align: 'justify', ...o });
}

export function center(runs: Inline[] | string, o: POpt = {}): ParaBlock {
  return p(runs, { align: 'center', ...o });
}

export function b(text: string, o: Omit<Run, 'text' | 'b'> = {}): Run {
  return { text, b: true, ...o };
}

export function r(text: string, o: Omit<Run, 'text'> = {}): Run {
  return { text, ...o };
}

export function box(checked: boolean): Run {
  return { text: checked ? '☑' : '☐', sym: true };
}

export function space(pt: number): SpaceBlock {
  return { kind: 'space', pt };
}

export function rule(style: RuleBlock['style'] = 'solid'): RuleBlock {
  return { kind: 'rule', style };
}

export function garuda(heightCm: number, align: Align = 'left'): ImageBlock {
  return { kind: 'img', src: 'garuda', heightCm, align };
}

/** ตารางไร้เส้นสำหรับจัดวางหลายคอลัมน์ */
export function cols(widths: number[], contents: Array<Block[] | string>, o: { v?: CellDef['v']; total?: number; indent?: number } = {}): TableBlock {
  return {
    kind: 'table',
    widths,
    total: o.total ?? (widths.every((w) => w > 0) ? widths.reduce((a, x) => a + x, 0) : undefined),
    indent: o.indent,
    borders: 'none',
    rows: [contents.map((content) => ({ content, v: o.v }))],
  };
}

/** ตารางไร้เส้นหลายแถว (เช่น รายชื่อกรรมการ) */
export function grid(widths: number[], rows: Array<Array<Inline[] | string>>, o: { indent?: number; size?: number; total?: number } = {}): TableBlock {
  return {
    kind: 'table',
    widths,
    total: o.total ?? widths.reduce((a, x) => a + x, 0),
    indent: o.indent,
    borders: 'none',
    size: o.size,
    rows: rows.map((row) => row.map((c) => ({ content: [p(typeof c === 'string' ? [c] : c)] }))),
  };
}

export interface SigOpt {
  name: string;
  position?: string;
  suffix?: string;
  prefix?: string;
  dots?: number;
  /** undefined = ไม่มีบรรทัดวันที่, '' = "วันที่" เปล่า, อื่น ๆ = ข้อความวันที่ */
  date?: string;
  /** เยื้องซ้าย (ซม.) — ลายเซ็นจัดกึ่งกลางในพื้นที่ที่เหลือ */
  left?: number;
  size?: number;
  align?: Align;
}

/** บล็อกลายเซ็น: ลงชื่อ.......ตำแหน่ง / (ชื่อ) / ตำแหน่ง / วันที่ */
// ความกว้างตัวอักษร TH SarabunPSK (หน่วย em) วัดจากฟอนต์จริง
const W_COMBINING = /[ัิ-ฺ็-๎\u200B]/;
const W_LEADING = /[เ-ไ]/;
function charEm(ch: string): number {
  if (W_COMBINING.test(ch)) return 0;
  if (ch === '.') return 0.162;
  if (ch === ' ') return 0.216;
  if (ch === '(' || ch === ')') return 0.19;
  if (/[0-9]/.test(ch)) return 0.362;
  if (W_LEADING.test(ch)) return 0.203;
  if (ch === 'า') return 0.316;
  return 0.38;
}

/** ความกว้างโดยประมาณของข้อความ (ซม.) */
export function textWidthCm(text: string, sizePt = BASE_SIZE): number {
  let em = 0;
  for (const ch of text) em += charEm(ch);
  return em * sizePt * 0.03528;
}

/**
 * บล็อกลายเซ็น: ลงชื่อ.......ตำแหน่ง / (ชื่อ) / ตำแหน่ง / วันที่
 * มีบรรทัดวันที่ → จัดเป็นกล่อง: "ลงชื่อ" และ "วันที่....." ชิดซ้ายตรงกัน ชื่อ/ตำแหน่งกึ่งกลางใต้เส้น
 */
export function sig(o: SigOpt): Block[] {
  const prefix = o.prefix ?? 'ลงชื่อ';
  const align = o.align ?? 'center';
  const first = `${prefix}${prefix ? ' ' : ''}${'.'.repeat(o.dots ?? 40)}${o.suffix ?? ''}`;
  const lines: string[] = [first, `(${o.name})`];
  if (o.position) lines.push(o.position);
  if (o.date === undefined) {
    if (o.date !== undefined) lines.push(`วันที่ ${o.date}`.trimEnd());
    return lines.map((line, i) => p(line, { align, left: o.left, size: o.size, keepNext: i < lines.length - 1 }));
  }
  const size = o.size ?? BASE_SIZE;
  const dateLine = o.date.trim() ? `วันที่ ${o.date.trim()}` : `วันที่${'.'.repeat(o.dots ?? 40)}`;
  const width = Math.max(...[first, ...lines.slice(1), dateLine].map((l) => textWidthCm(l, size))) * 1.04 + 0.25;
  const box: TableBlock = {
    kind: 'table',
    widths: [width],
    total: width,
    borders: 'none',
    alignCenter: align === 'center',
    size: o.size,
    rows: [
      [
        {
          content: [
            p(first, { size: o.size }),
            ...lines.slice(1).map((l) => p(l, { align: 'center', size: o.size })),
            p(dateLine, { size: o.size }),
          ],
        },
      ],
    ],
  };
  if (!o.left) return [box];
  return [{ kind: 'table', widths: [o.left, 0], borders: 'none', rows: [[{ content: [p('')] }, { content: [box] }]] }];
}

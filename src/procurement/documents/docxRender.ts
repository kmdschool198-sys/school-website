// ============================================================================
// แปลงโมเดลเอกสาร → Word (.docx)
// ============================================================================

import {
  AlignmentType,
  BorderStyle,
  Document,
  HeightRule,
  ImageRun,
  LineRuleType,
  Packer,
  PageOrientation,
  Paragraph,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextDirection,
  TextRun,
  UnderlineType,
  VerticalAlignTable,
  WidthType,
} from 'docx';
import {
  BASE_SIZE,
  type Block,
  type CellDef,
  type DocPage,
  GARUDA_RATIO,
  type Inline,
  LINE_FACTOR,
  LW,
  PAGE,
  PW,
  type ParaBlock,
  type TableBlock,
  resolveWidths,
} from './model.ts';

const FONT = 'TH SarabunPSK';
const SYMBOL_FONT = 'Segoe UI Symbol';
const CM = 567;
const tw = (cm: number) => Math.round(cm * CM);
const px = (cm: number) => Math.round((cm / 2.54) * 96);

const ALIGN = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.THAI_DISTRIBUTE,
} as const;

// ---------------------------------------------------------------------------
// ตัดคำไทย: Word ที่ไม่มีชุดภาษาไทยตัดบรรทัดได้เฉพาะตรงช่องว่าง
// จึงแทรก zero-width space ระหว่างคำ (ใช้ตัวตัดคำของเบราว์เซอร์)
// ---------------------------------------------------------------------------

const THAI = /[฀-๿]/;
const THAI_START = /^[฀-๿]/;
const THAI_END = /[฀-๿]$/;
const ZWSP = '​';
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('th', { granularity: 'word' }) : null;

function thaiBreaks(text: string): string {
  if (!segmenter || !THAI.test(text)) return text;
  let out = '';
  let prevThai = false;
  for (const { segment } of segmenter.segment(text)) {
    if (THAI_START.test(segment) && prevThai) out += ZWSP;
    out += segment;
    prevThai = THAI_END.test(segment);
  }
  return out;
}

// ---------------------------------------------------------------------------

export interface LoadedImage {
  data: Uint8Array;
  type: 'jpg' | 'png';
  w: number;
  h: number;
}

interface Env {
  images: Map<string, LoadedImage>;
}

function textRun(run: Inline, size: number, bold?: boolean): TextRun {
  const o = typeof run === 'string' ? { text: run } : run;
  return new TextRun({
    text: thaiBreaks(o.text),
    bold: o.b || bold || undefined,
    size: (o.size ?? size) * 2,
    font: o.sym ? SYMBOL_FONT : undefined,
    underline: o.u ? { type: o.u === 'dotted' ? UnderlineType.DOTTED : UnderlineType.SINGLE } : undefined,
  });
}

function paragraph(block: ParaBlock, size: number): Paragraph {
  const sz = block.size ?? size;
  return new Paragraph({
    children: block.runs.map((run) => textRun(run, sz, block.b)),
    alignment: ALIGN[block.align ?? 'left'],
    indent: block.first || block.left ? { firstLine: block.first ? tw(block.first) : undefined, left: block.left ? tw(block.left) : undefined } : undefined,
    spacing: {
      before: (block.before ?? 0) * 20,
      after: (block.after ?? 0) * 20,
      line: Math.round(sz * LINE_FACTOR * 20),
      lineRule: LineRuleType.EXACT,
    },
    keepNext: block.keepNext,
  });
}

function blocks(list: Block[], env: Env, width: number, size: number): Array<Paragraph | Table> {
  const out: Array<Paragraph | Table> = [];
  for (const block of list) {
    switch (block.kind) {
      case 'p':
        out.push(paragraph(block, size));
        break;
      case 'space':
        out.push(new Paragraph({ children: [], spacing: { before: 0, after: 0, line: Math.max(20, block.pt * 20), lineRule: LineRuleType.EXACT } }));
        break;
      case 'rule':
        out.push(
          new Paragraph({
            children: [],
            border: {
              bottom: {
                style: block.style === 'dashed' ? BorderStyle.DASHED : block.style === 'dotted' ? BorderStyle.DOTTED : BorderStyle.SINGLE,
                size: 6,
                color: '000000',
                space: 1,
              },
            },
            spacing: { before: 0, after: 60, line: 120, lineRule: LineRuleType.EXACT },
          }),
        );
        break;
      case 'img': {
        let data: Uint8Array | undefined;
        let type: 'png' | 'jpg' = 'png';
        let wpx: number;
        let hpx: number;
        if (block.src === 'garuda' || block.src === 'logo') {
          data = env.images.get(block.src)?.data;
          hpx = px(block.heightCm ?? 1.5);
          wpx = block.src === 'garuda' ? Math.round(hpx * GARUDA_RATIO) : hpx;
        } else {
          const img = env.images.get(block.src);
          data = img?.data;
          type = img?.type ?? 'jpg';
          const maxW = px(block.widthCm ?? width);
          const maxH = px(block.heightCm ?? 10);
          const safeW = img && img.w > 0 ? img.w : maxW;
          const safeH = img && img.h > 0 ? img.h : maxH;
          const k = Math.min(maxW / safeW, maxH / safeH);
          wpx = Math.max(1, Math.round(safeW * k));
          hpx = Math.max(1, Math.round(safeH * k));
        }
        if (data) {
          out.push(
            new Paragraph({
              children: [new ImageRun({ type, data, transformation: { width: wpx, height: hpx } })],
              alignment: ALIGN[block.align ?? 'left'],
            }),
          );
        }
        break;
      }
      case 'placeholder':
        out.push(
          table(
            {
              kind: 'table',
              widths: [block.widthCm],
              total: block.widthCm,
              rows: [[{ content: [{ kind: 'space', pt: (block.heightCm * 28.35) / 2 - 10 }, { kind: 'p', runs: [block.text], align: 'center' }, { kind: 'space', pt: (block.heightCm * 28.35) / 2 - 10 }] }]],
            },
            env,
            width,
            size,
            block.align === 'center',
          ),
        );
        break;
      case 'table':
        out.push(table(block, env, width, size));
        break;
    }
  }
  return out;
}

const LINE = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
const NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

function table(t: TableBlock, env: Env, pageWidth: number, size: number, centerTable = false): Table {
  const widths = resolveWidths(t, pageWidth);
  const bordered = t.borders !== 'none';
  const sz = t.size ?? size;
  const cell = (c: CellDef, colIndex: number): TableCell => {
    const cellSize = c.size ?? sz;
    let w = 0;
    for (let i = colIndex; i < colIndex + (c.span ?? 1); i++) w += widths[i] ?? 0;
    const content: Block[] =
      typeof c.content === 'string'
        ? c.content.split('\n').map((line) => ({ kind: 'p', runs: [line], align: c.align, b: c.b }) as ParaBlock)
        : c.content.map((b) => (b.kind === 'p' && (c.align || c.b) ? { ...b, align: b.align ?? c.align, b: b.b ?? c.b } : b));
    const off = new Set(c.noBorder ?? []);
    const children = blocks(content, env, w, cellSize);
    return new TableCell({
      children: children.length ? children : [new Paragraph('')],
      columnSpan: c.span,
      rowSpan: c.rowSpan,
      width: { size: tw(w), type: WidthType.DXA },
      verticalAlign: c.v === 'center' ? VerticalAlignTable.CENTER : c.v === 'bottom' ? VerticalAlignTable.BOTTOM : VerticalAlignTable.TOP,
      textDirection: c.vertical ? TextDirection.BOTTOM_TO_TOP_LEFT_TO_RIGHT : undefined,
      margins: bordered ? { left: 70, right: 70, top: 15, bottom: 15 } : { left: 30, right: 30, top: 0, bottom: 0 },
      shading: c.shade ? { fill: 'F2F2F2' } : undefined,
      borders: bordered
        ? {
            top: off.has('top') ? NONE : LINE,
            bottom: off.has('bottom') ? NONE : LINE,
            left: off.has('left') ? NONE : LINE,
            right: off.has('right') ? NONE : LINE,
          }
        : { top: NONE, bottom: NONE, left: NONE, right: NONE },
    });
  };
  // ติดตามตำแหน่งคอลัมน์เมื่อมี rowSpan จากแถวก่อน
  const occupied: number[][] = t.rows.map(() => []);
  const rows = t.rows.map((row, ri) => {
    let col = 0;
    const cells = row.map((c) => {
      while (occupied[ri].includes(col)) col++;
      const tc = cell(c, col);
      if (c.rowSpan && c.rowSpan > 1) {
        for (let k = 1; k < c.rowSpan; k++) for (let j = 0; j < (c.span ?? 1); j++) occupied[ri + k]?.push(col + j);
      }
      col += c.span ?? 1;
      return tc;
    });
    const hcm = t.rowHeights?.[ri];
    return new TableRow({ children: cells, tableHeader: ri < (t.headerRows ?? 0), cantSplit: true, height: hcm ? { value: tw(hcm), rule: HeightRule.ATLEAST } : undefined });
  });
  const total = widths.reduce((a, b) => a + b, 0);
  return new Table({
    width: { size: tw(total), type: WidthType.DXA },
    columnWidths: widths.map(tw),
    layout: TableLayoutType.FIXED,
    indent: t.indent ? { size: tw(t.indent), type: WidthType.DXA } : undefined,
    alignment: t.alignRight ? AlignmentType.RIGHT : centerTable || t.alignCenter ? AlignmentType.CENTER : undefined,
    borders: bordered
      ? { top: LINE, bottom: LINE, left: LINE, right: LINE, insideHorizontal: LINE, insideVertical: LINE }
      : { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE },
    rows,
  });
}

// ---------------------------------------------------------------------------
// โหลดรูป
// ---------------------------------------------------------------------------

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

async function loadDataUrl(url: string): Promise<LoadedImage | null> {
  if (!url) return null;
  if (!url.startsWith('data:')) {
    const bytes = await fetchBytes(url);
    if (!bytes) return null;
    const isPng = /\.png(\?|$)/i.test(url);
    const { w, h } = await new Promise<{ w: number; h: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
      img.onerror = () => resolve({ w: 800, h: 600 });
      img.src = url;
    });
    return { data: bytes, type: isPng ? 'png' : 'jpg', w, h };
  }
  const commaIdx = url.indexOf(',');
  if (commaIdx < 0) return null;
  const type = url.startsWith('data:image/png') ? 'png' : 'jpg';
  const bin = atob(url.slice(commaIdx + 1));
  const data = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
  const { w, h } = await new Promise<{ w: number; h: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
    img.onerror = () => resolve({ w: 800, h: 600 });
    img.src = url;
  });
  return { data, type, w, h };
}

function collectImages(list: Block[], out: Set<string>) {
  for (const b of list) {
    if (b.kind === 'img' && b.src !== 'garuda' && b.src !== 'logo') out.add(b.src);
    if (b.kind === 'table') for (const row of b.rows) for (const c of row) if (typeof c.content !== 'string') collectImages(c.content, out);
  }
}

// ---------------------------------------------------------------------------

export async function pagesToDocx(pages: DocPage[], meta: { title: string; creator: string }): Promise<Blob> {
  const images = new Map<string, LoadedImage>();
  const base = import.meta.env.BASE_URL;
  const garudaData = await fetchBytes(`${base}images/garuda.png`);
  if (garudaData) images.set('garuda', { data: garudaData, type: 'png', w: 339, h: 363 });
  const logoData = await fetchBytes(`${base}images/school-logo.png`);
  if (logoData) images.set('logo', { data: logoData, type: 'png', w: 260, h: 260 });
  const srcs = new Set<string>();
  pages.forEach((pg) => collectImages(pg.blocks, srcs));
  for (const src of srcs) {
    const loaded = await loadDataUrl(src);
    if (loaded) images.set(src, loaded);
  }
  const env: Env = { images };

  const doc = new Document({
    creator: meta.creator,
    title: meta.title,
    styles: {
      default: {
        document: {
          run: { font: FONT, size: BASE_SIZE * 2, language: { value: 'th-TH', bidirectional: 'th-TH' } },
          paragraph: { spacing: { before: 0, after: 0 } },
        },
      },
    },
    sections: pages.map((pg) => {
      const m = pg.landscape ? PAGE.landscape : PAGE.portrait;
      return {
        properties: {
          page: {
            size: { width: tw(21), height: tw(29.7), orientation: pg.landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
            margin: { top: tw(m.top), bottom: tw(m.bottom), left: tw(m.left), right: tw(m.right), header: 0, footer: 0 },
          },
        },
        children: blocks(pg.blocks, env, pg.landscape ? LW : PW, BASE_SIZE),
      };
    }),
  });
  return Packer.toBlob(doc);
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

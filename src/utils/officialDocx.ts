// Official Thai Government School Document (.docx) Exporter
// Generates real OpenXML (.docx) using JSZip matching Thai official standards:
// - A4 Portrait (margins: left 3cm, right 2cm, top 2cm, bottom 2cm) & A4 Landscape
// - Supports mixed portrait/landscape sections within one .docx file
// - Font: TH Sarabun New (with altName TH SarabunPSK in fontTable.xml), 16pt body
// - Black-ruled tables with colspan/rowspan, repeat header rows (<w:tblHeader/>), grey .shade
// - Official signature blocks with flush-left aligned ลงชื่อ / ตำแหน่ง / วันที่
import JSZip from 'jszip';

function safeDocxFileName(value: string): string {
  return value.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '_').slice(0, 140);
}

export interface DocxMarginsTwips {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

// 1 cm = 567 twips, 1 mm = 56.6929 twips
export const A4_PORTRAIT = { w: 11906, h: 16838 };
export const A4_LANDSCAPE = { w: 16838, h: 11906 };

// Thai official margins: Left 3 cm (1701 twips), Right 2 cm (1134 twips), Top/Bottom 2 cm
export const PORTRAIT_MARGINS: DocxMarginsTwips = { top: 1134, right: 1134, bottom: 1134, left: 1701 };
// Landscape table margins: Left 1.5 cm, Right 1.2 cm, Top/Bottom 1 cm
export const LANDSCAPE_MARGINS: DocxMarginsTwips = { top: 567, right: 680, bottom: 567, left: 850 };

export type DocxAlign = 'left' | 'center' | 'right' | 'both';

export interface DocxTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  sizePt?: number;
  tab?: boolean;
}

export interface DocxParagraphBlock {
  type: 'paragraph';
  runs: DocxTextRun[];
  align?: DocxAlign;
  sizePt?: number;
  spaceBefore?: number; // twips
  spaceAfter?: number;  // twips
  indentFirstLine?: number; // twips
  indentLeft?: number; // twips
  keepNext?: boolean;
  borderBox?: boolean;
  borderTopDashed?: boolean;
  borderBottomSolid?: boolean;
  lineExact?: number; // twips (exact line height)
  rightTabPos?: number; // twips (-1 = section contentWidth)
}

export interface DocxLogoBlock {
  type: 'logo';
  widthCm?: number;
  heightCm?: number;
}

export interface DocxTableCellModel {
  text: string;
  bold?: boolean;
  align?: DocxAlign;
  colSpan?: number;
  rowSpan?: number;
  shade?: 'header' | 'shade' | 'none';
  widthPct?: number;
  sizePt?: number;
}

export interface DocxTableRowModel {
  isHeader?: boolean;
  cells: DocxTableCellModel[];
}

export interface DocxTableBlock {
  type: 'table';
  rows: DocxTableRowModel[];
  colWidthsPct?: number[];
  fontSizePt?: number;
}

export interface DocxSignerModel {
  approvalLine?: string;
  signLine: string;
  nameLine: string;
  positionLine?: string;
  dateLine?: string;
}

export interface DocxSignaturesBlock {
  type: 'signatures';
  signers: DocxSignerModel[];
  columns?: number;
  fontSizePt?: number;
}

export interface DocxLetterHeadBlock {
  type: 'letterHead';
  leftText: string;
  rightLines: string[];
  widthCm?: number;
  heightCm?: number;
}

export interface DocxPageBreakBlock {
  type: 'pageBreak';
}

export type DocxBlock =
  | DocxParagraphBlock
  | DocxLogoBlock
  | DocxLetterHeadBlock
  | DocxTableBlock
  | DocxSignaturesBlock
  | DocxPageBreakBlock;

export interface DocxSectionModel {
  landscape?: boolean;
  margins?: DocxMarginsTwips;
  blocks: DocxBlock[];
}

export interface DocxBuildOptions {
  sections: DocxSectionModel[];
  logoBytes?: Uint8Array | null;
}

export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Exact advance widths (in em) measured from THSarabun.ttf (TH SarabunPSK / TH Sarabun New).
const TH_SARABUN_EM: Record<string, number> = {
  '.': 0.162,
  ' ': 0.216,
  '\u00A0': 0.216,
  '(': 0.19,
  ')': 0.19,
  '-': 0.24,
  '/': 0.25,
  '☐': 0.65,
  'เ': 0.203,
  'โ': 0.237,
  'ใ': 0.242,
  'ไ': 0.244,
  'ง': 0.294,
  'า': 0.316,
  'ำ': 0.316,
  'ร': 0.322,
  'ว': 0.335,
  'ธ': 0.335,
  'ฐ': 0.343,
  'ะ': 0.357,
  'จ': 0.367,
  'ฮ': 0.372,
  'ย': 0.375,
  'ฉ': 0.377,
  'แ': 0.377,
  'ข': 0.378,
  'ถ': 0.378,
  'ช': 0.38,
  'ล': 0.381,
  'ผ': 0.381,
  'ฝ': 0.381,
  'ส': 0.381,
  'ซ': 0.384,
  'ก': 0.386,
  'อ': 0.387,
  'ด': 0.391,
  'ต': 0.391,
  'ค': 0.393,
  'ศ': 0.393,
  'ม': 0.4,
  'ฆ': 0.408,
  'น': 0.42,
  'ฎ': 0.425,
  'ฏ': 0.425,
  'ภ': 0.425,
  'ห': 0.427,
  'ป': 0.428,
  'บ': 0.428,
  'ท': 0.43,
  'พ': 0.447,
  'ฟ': 0.447,
  'ฬ': 0.454,
  'ฑ': 0.461,
  'ญ': 0.519,
  'ฌ': 0.519,
  'ฒ': 0.532,
  'ณ': 0.543,
};

/** Estimate exact Thai Sarabun text width in OOXML twips (1 pt = 20 twips). */
export function textWidthTwips(text: string, pt: number): number {
  let em = 0;
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    // Thai combining vowels & tone marks occupy zero advance width
    if (
      code === 0x0e31 ||
      (code >= 0x0e34 && code <= 0x0e3a) ||
      (code >= 0x0e47 && code <= 0x0e4e)
    ) {
      continue;
    }
    const exact = TH_SARABUN_EM[ch];
    if (exact !== undefined) {
      em += exact;
    } else if (code >= 0x0e01 && code <= 0x0e5b) {
      em += 0.39;
    } else if (code >= 0x30 && code <= 0x39) {
      em += 0.33;
    } else if (code >= 0x41 && code <= 0x5a) {
      em += 0.42;
    } else if (code >= 0x61 && code <= 0x7a) {
      em += 0.31;
    } else {
      em += 0.34;
    }
  }
  return Math.round(em * pt * 20);
}

function halfPoints(pt: number): number {
  return Math.max(12, Math.round(pt * 2));
}

function renderRunXml(run: DocxTextRun, fallbackSizePt: number): string {
  const sz = halfPoints(run.sizePt ?? fallbackSizePt);
  const rPr = [
    '<w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:cs="TH Sarabun New"/>',
    run.bold ? '<w:b/><w:bCs/>' : '',
    run.italic ? '<w:i/><w:iCs/>' : '',
    run.underline ? '<w:u w:val="single"/>' : '',
    '<w:color w:val="000000"/>',
    `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`,
  ].filter(Boolean).join('');

  if (run.tab) {
    return `<w:r><w:rPr>${rPr}</w:rPr><w:tab/></w:r>`;
  }

  const lines = run.text.split(/\r?\n/);
  const parts = lines.map((line, idx) => {
    const t = `<w:t xml:space="preserve">${xmlEscape(line)}</w:t>`;
    return idx === 0 ? t : `<w:br/>${t}`;
  });
  return `<w:r><w:rPr>${rPr}</w:rPr>${parts.join('')}</w:r>`;
}

function renderParagraphXml(block: DocxParagraphBlock, contentWidth = 9071): string {
  const defaultPt = block.sizePt ?? 16;
  const jc = block.align && block.align !== 'left' ? `<w:jc w:val="${block.align}"/>` : '';
  const spacing = block.lineExact
    ? `<w:spacing w:before="${block.spaceBefore ?? 0}" w:after="${block.spaceAfter ?? 40}" w:line="${block.lineExact}" w:lineRule="exact"/>`
    : `<w:spacing w:before="${block.spaceBefore ?? 0}" w:after="${block.spaceAfter ?? 40}" w:line="250" w:lineRule="auto"/>`;
  const indParts: string[] = [];
  if (block.indentLeft) indParts.push(`w:left="${block.indentLeft}"`);
  if (block.indentFirstLine) indParts.push(`w:firstLine="${block.indentFirstLine}"`);
  const ind = indParts.length ? `<w:ind ${indParts.join(' ')}/>` : '';
  const keepNext = block.keepNext ? '<w:keepNext/>' : '';
  let pBdr = '';
  if (block.borderBox) {
    pBdr = '<w:pBdr>'
      + '<w:top w:val="single" w:sz="6" w:space="4" w:color="000000"/>'
      + '<w:left w:val="single" w:sz="6" w:space="6" w:color="000000"/>'
      + '<w:bottom w:val="single" w:sz="6" w:space="4" w:color="000000"/>'
      + '<w:right w:val="single" w:sz="6" w:space="6" w:color="000000"/>'
      + '</w:pBdr>';
  } else if (block.borderTopDashed) {
    pBdr = '<w:pBdr><w:top w:val="dashed" w:sz="8" w:space="6" w:color="000000"/></w:pBdr>';
  } else if (block.borderBottomSolid) {
    pBdr = '<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="2" w:color="000000"/></w:pBdr>';
  }
  const tabPos = block.rightTabPos === -1 ? contentWidth : block.rightTabPos;
  const tabs = tabPos && tabPos > 0
    ? `<w:tabs><w:tab w:val="right" w:pos="${tabPos}"/></w:tabs>`
    : '';
  const sz = halfPoints(defaultPt);
  const pRpr = `<w:rPr><w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:cs="TH Sarabun New"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
  const runs = block.runs.length
    ? block.runs.map(r => renderRunXml(r, defaultPt)).join('')
    : '';
  return `<w:p><w:pPr>${keepNext}${pBdr}${tabs}${spacing}${ind}${jc}${pRpr}</w:pPr>${runs}</w:p>`;
}

function renderLogoXml(block: DocxLogoBlock, logoRelId: string, docPrId: number): string {
  // 1 cm = 360000 EMU
  const cx = Math.round((block.widthCm ?? 1.8) * 360000);
  const cy = Math.round((block.heightCm ?? 1.8) * 360000);
  return `<w:p>`
    + `<w:pPr><w:spacing w:before="0" w:after="40"/><w:jc w:val="center"/></w:pPr>`
    + `<w:r><w:drawing>`
    + `<wp:inline distT="0" distB="0" distL="0" distR="0">`
    + `<wp:extent cx="${cx}" cy="${cy}"/>`
    + `<wp:docPr id="${docPrId}" name="SchoolLogo_${docPrId}"/>`
    + `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>`
    + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
    + `<pic:pic>`
    + `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${logoRelId}"><a:grayscl/></a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`
    + `</pic:pic>`
    + `</a:graphicData></a:graphic>`
    + `</wp:inline>`
    + `</w:drawing></w:r></w:p>`;
}

interface ExpandedCell {
  kind: 'cell' | 'vmerge';
  colSpan: number;
  vMergeRestart?: boolean;
  model?: DocxTableCellModel;
}

function expandTableRows(rows: DocxTableRowModel[]): { grid: ExpandedCell[][]; colCount: number } {
  const occupied: Array<Array<{ colSpan: number; source: DocxTableCellModel } | null>> = [];
  let maxCols = 0;

  for (let r = 0; r < rows.length; r++) {
    if (!occupied[r]) occupied[r] = [];
    let col = 0;
    for (const cell of rows[r].cells) {
      while (occupied[r][col]) col++;
      const cs = Math.max(1, cell.colSpan ?? 1);
      const rs = Math.max(1, cell.rowSpan ?? 1);
      for (let dr = 0; dr < rs; dr++) {
        if (!occupied[r + dr]) occupied[r + dr] = [];
        for (let dc = 0; dc < cs; dc++) {
          occupied[r + dr][col + dc] = dr === 0 && dc === 0
            ? { colSpan: cs, source: cell }
            : (dc === 0 ? { colSpan: cs, source: cell } : { colSpan: 0, source: cell });
        }
      }
      col += cs;
      if (col > maxCols) maxCols = col;
    }
    if (occupied[r].length > maxCols) maxCols = occupied[r].length;
  }

  const grid: ExpandedCell[][] = [];
  for (let r = 0; r < rows.length; r++) {
    const outRow: ExpandedCell[] = [];
    const seenCols = new Set<number>();
    let c = 0;
    let srcIdx = 0;
    while (c < maxCols) {
      const occ = occupied[r]?.[c];
      if (!occ) {
        outRow.push({ kind: 'cell', colSpan: 1, model: { text: '' } });
        c++;
        continue;
      }
      if (occ.colSpan === 0) {
        c++;
        continue;
      }
      // Check if this exact cell starts at (r, c) or is carried down from r-1
      const startsHere = srcIdx < rows[r].cells.length && rows[r].cells[srcIdx] === occ.source && !seenCols.has(c);
      if (startsHere) {
        seenCols.add(c);
        srcIdx++;
        outRow.push({
          kind: 'cell',
          colSpan: occ.colSpan,
          vMergeRestart: (occ.source.rowSpan ?? 1) > 1,
          model: occ.source,
        });
      } else {
        outRow.push({
          kind: 'vmerge',
          colSpan: occ.colSpan,
          model: occ.source,
        });
      }
      c += occ.colSpan;
    }
    grid.push(outRow);
  }

  return { grid, colCount: Math.max(1, maxCols) };
}

function computeColWidthsTwips(colCount: number, contentWidth: number, colWidthsPct?: number[]): number[] {
  if (colWidthsPct && colWidthsPct.length === colCount) {
    const known = colWidthsPct.filter(v => v > 0);
    const knownSum = known.reduce((a, b) => a + b, 0);
    const unknownCount = colCount - known.length;
    if (knownSum > 0) {
      const remPct = unknownCount > 0 ? Math.max(5, 100 - knownSum) / unknownCount : 0;
      const pcts = colWidthsPct.map(v => (v > 0 ? v : remPct));
      const totalPct = pcts.reduce((a, b) => a + b, 0);
      const minW = colCount >= 22 ? 180 : 240;
      const widths = pcts.map(p => Math.max(minW, Math.round((p / totalPct) * contentWidth)));
      const diff = contentWidth - widths.reduce((a, b) => a + b, 0);
      widths[widths.length - 1] = Math.max(minW, widths[widths.length - 1] + diff);
      return widths;
    }
  }
  const base = Math.floor(contentWidth / colCount);
  const widths = Array.from({ length: colCount }, () => base);
  widths[widths.length - 1] += contentWidth - base * colCount;
  return widths;
}

function renderTableXml(block: DocxTableBlock, contentWidth: number): string {
  if (!block.rows.length) return '';
  const { grid, colCount } = expandTableRows(block.rows);

  // Derive accurate per-column percentage widths from expanded 2D grid (supports rowSpan + colSpan headers!)
  let resolvedWidthsPct = block.colWidthsPct;
  if (!resolvedWidthsPct || resolvedWidthsPct.length !== colCount || !resolvedWidthsPct.some(w => w > 0)) {
    const inferred = Array.from({ length: colCount }, () => 0);
    for (const rowCells of grid) {
      let c = 0;
      for (const ec of rowCells) {
        if (ec.kind === 'cell' && ec.colSpan === 1 && ec.model?.widthPct && ec.model.widthPct > 0 && inferred[c] === 0) {
          inferred[c] = ec.model.widthPct;
        }
        c += ec.colSpan;
      }
    }
    if (inferred.some(w => w > 0)) {
      resolvedWidthsPct = inferred;
    }
  }

  const colWidths = computeColWidthsTwips(colCount, contentWidth, resolvedWidthsPct);

  // Pick crisp Thai official table font size scaled by table density so pages match browser A4
  const autoPt = colCount >= 22 ? 10.5 : colCount >= 14 ? 11.5 : colCount >= 10 ? 12.5 : colCount >= 7 ? 13.5 : 15;
  const tablePt = block.fontSizePt ?? autoPt;
  const padLR = colCount >= 20 ? 18 : colCount >= 12 ? 32 : 65;
  const padTB = colCount >= 12 ? 18 : 30;

  const tblPr = '<w:tblPr>'
    + `<w:tblW w:w="${contentWidth}" w:type="dxa"/>`
    + '<w:tblLayout w:type="fixed"/>'
    + '<w:tblBorders>'
    + '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '<w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '<w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
    + '</w:tblBorders>'
    + `<w:tblCellMar><w:top w:w="${padTB}" w:type="dxa"/><w:left w:w="${padLR}" w:type="dxa"/><w:bottom w:w="${padTB}" w:type="dxa"/><w:right w:w="${padLR}" w:type="dxa"/></w:tblCellMar>`
    + '</w:tblPr>';

  const tblGrid = `<w:tblGrid>${colWidths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;

  const rowsXml = grid.map((rowCells, rIdx) => {
    const isHeader = !!block.rows[rIdx]?.isHeader;
    const trPr = `<w:trPr><w:cantSplit/>${isHeader ? '<w:tblHeader/>' : ''}</w:trPr>`;
    let colCursor = 0;
    const cellsXml = rowCells.map(ec => {
      const spanW = colWidths.slice(colCursor, colCursor + ec.colSpan).reduce((a, b) => a + b, 0);
      colCursor += ec.colSpan;

      const gridSpan = ec.colSpan > 1 ? `<w:gridSpan w:val="${ec.colSpan}"/>` : '';
      const vMerge = ec.kind === 'vmerge'
        ? '<w:vMerge/>'
        : ec.vMergeRestart
        ? '<w:vMerge w:val="restart"/>'
        : '';
      const shadeVal = ec.model?.shade === 'shade'
        ? 'D9D9D9'
        : ec.model?.shade === 'header'
        ? 'EFEFEF'
        : '';
      const shd = shadeVal ? `<w:shd w:val="clear" w:color="auto" w:fill="${shadeVal}"/>` : '';
      const tcPr = `<w:tcPr><w:tcW w:w="${spanW}" w:type="dxa"/>${gridSpan}${vMerge}${shd}<w:vAlign w:val="center"/></w:tcPr>`;

      if (ec.kind === 'vmerge') {
        return `<w:tc>${tcPr}<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p></w:tc>`;
      }

      const m = ec.model!;
      const cellPt = m.sizePt ?? tablePt;
      const align = m.align ?? (isHeader ? 'center' : 'left');
      const pXml = renderParagraphXml({
        type: 'paragraph',
        runs: m.text ? [{ text: m.text, bold: m.bold ?? isHeader, sizePt: cellPt }] : [],
        align,
        sizePt: cellPt,
        spaceBefore: 0,
        spaceAfter: 0,
      });
      return `<w:tc>${tcPr}${pXml}</w:tc>`;
    }).join('');
    return `<w:tr>${trPr}${cellsXml}</w:tr>`;
  }).join('');

  return `<w:tbl>${tblPr}${tblGrid}${rowsXml}</w:tbl>`;
}

const FULL_OFFICIAL_DATE_LINE = 'วันที่.........เดือน.........................พ.ศ.............';
const COMPACT_OFFICIAL_DATE_LINE = 'วันที่.......เดือน...................พ.ศ.........';

function normalizePortrait3Signer(s: DocxSignerModel): DocxSignerModel {
  const signLine = s.signLine.replace(/\.{49,}/, '.'.repeat(48));
  const dateLine = s.dateLine === FULL_OFFICIAL_DATE_LINE ? COMPACT_OFFICIAL_DATE_LINE : s.dateLine;
  return { ...s, signLine, dateLine };
}

function renderSignaturesXml(block: DocxSignaturesBlock, contentWidth: number, landscape = false): string {
  const cols = Math.max(1, Math.min(block.columns ?? (block.signers.length >= 3 && block.signers.length !== 4 ? 3 : Math.min(block.signers.length, 2)), 3));
  const portrait3 = !landscape && cols >= 3;
  const colW = Math.floor(contentWidth / cols);
  const cellPadLR = portrait3 ? 30 : 60;
  const usableColW = colW - cellPadLR * 2;
  const pt = portrait3 ? Math.min(block.fontSizePt ?? 13.5, 13.5) : (block.fontSizePt ?? 15.5);

  const signers = portrait3 ? block.signers.map(normalizePortrait3Signer) : block.signers;

  const tblPr = '<w:tblPr>'
    + `<w:tblW w:w="${contentWidth}" w:type="dxa"/>`
    + '<w:tblLayout w:type="fixed"/>'
    + '<w:tblBorders>'
    + '<w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/>'
    + '<w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>'
    + '</w:tblBorders>'
    + `<w:tblCellMar><w:top w:w="${portrait3 ? 80 : 120}" w:type="dxa"/><w:left w:w="${cellPadLR}" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="${cellPadLR}" w:type="dxa"/></w:tblCellMar>`
    + '</w:tblPr>';

  const tblGrid = `<w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${colW}"/>`).join('')}</w:tblGrid>`;

  const rowChunks: DocxSignerModel[][] = [];
  for (let i = 0; i < signers.length; i += cols) {
    rowChunks.push(signers.slice(i, i + cols));
  }

  // Compute one visually centered flush-left column indent per column so
  // approvalLine / signLine / positionLine / dateLine share the EXACT same left edge,
  // and multi-row grids (e.g. 2x2) stay aligned vertically down each column.
  const colLeftIndents = Array.from({ length: cols }, (_, ci) => {
    let maxBlockW = 0;
    for (const chunk of rowChunks) {
      const s = chunk[ci];
      if (!s) continue;
      const lineWidths = [
        textWidthTwips(s.signLine, pt),
        s.dateLine ? textWidthTwips(s.dateLine, pt) : 0,
        s.approvalLine ? textWidthTwips(s.approvalLine, pt) : 0,
        s.positionLine ? Math.min(textWidthTwips(s.positionLine, pt), usableColW) : 0,
      ];
      maxBlockW = Math.max(maxBlockW, ...lineWidths);
    }
    const buffered = Math.min(Math.round(maxBlockW * 1.04), usableColW);
    return Math.max(portrait3 ? 20 : 40, Math.round((usableColW - buffered) / 2));
  });

  const approvalLineExact = Math.round(pt * 24);

  const rowsXml = rowChunks.map(chunk => {
    const rowHasApproval = chunk.some(s => !!s.approvalLine);
    const tight = pt <= 13;
    const cellsXml = Array.from({ length: cols }, (_, ci) => {
      const s = chunk[ci];
      const tcPr = `<w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/><w:vAlign w:val="top"/></w:tcPr>`;
      if (!s) {
        return `<w:tc>${tcPr}<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p></w:tc>`;
      }
      const leftIndent = colLeftIndents[ci];
      // Center (ชื่อ-นามสกุล) mathematically under the dotted portion of ลงชื่อ...
      const dotMatch = s.signLine.match(/^([^.]*)(\.{3,})/);
      const prefixW = dotMatch ? textWidthTwips(dotMatch[1], pt) : textWidthTwips('ลงชื่อ', pt);
      const dotsW = dotMatch ? textWidthTwips(dotMatch[2], pt) : textWidthTwips('.'.repeat(48), pt);
      const nameW = textWidthTwips(s.nameLine, pt);
      const nameIndent = Math.max(leftIndent, leftIndent + prefixW + Math.round((dotsW - nameW) / 2));

      const lines: string[] = [];
      if (rowHasApproval) {
        lines.push(renderParagraphXml({
          type: 'paragraph',
          runs: [{ text: s.approvalLine || ' ', sizePt: pt }],
          align: 'left',
          sizePt: pt,
          indentLeft: leftIndent,
          spaceBefore: 0,
          spaceAfter: tight ? 10 : 40,
          lineExact: approvalLineExact,
          keepNext: true,
        }, usableColW));
      }
      // Line 1: ลงชื่อ..................................................
      lines.push(renderParagraphXml({
        type: 'paragraph',
        runs: [{ text: s.signLine, sizePt: pt }],
        align: 'left',
        sizePt: pt,
        indentLeft: leftIndent,
        spaceBefore: rowHasApproval ? (tight ? 20 : 60) : (tight ? 40 : 120),
        spaceAfter: tight ? 0 : 10,
        keepNext: true,
      }, usableColW));
      // Line 2: (ชื่อ-สกุล) — centered directly under the dotted part of ลงชื่อ...
      lines.push(renderParagraphXml({
        type: 'paragraph',
        runs: [{ text: s.nameLine, sizePt: pt }],
        align: 'left',
        sizePt: pt,
        indentLeft: nameIndent,
        spaceBefore: 0,
        spaceAfter: tight ? 0 : 10,
        keepNext: true,
      }, usableColW));
      // Line 3: ตำแหน่ง... (flush-left aligned with ลงชื่อ)
      if (s.positionLine) {
        lines.push(renderParagraphXml({
          type: 'paragraph',
          runs: [{ text: s.positionLine, sizePt: pt }],
          align: 'left',
          sizePt: pt,
          indentLeft: leftIndent,
          spaceBefore: 0,
          spaceAfter: tight ? 0 : 10,
          keepNext: true,
        }, usableColW));
      }
      // Line 4: วันที่.........เดือน.........................พ.ศ............. (flush-left aligned with ลงชื่อ!)
      if (s.dateLine) {
        lines.push(renderParagraphXml({
          type: 'paragraph',
          runs: [{ text: s.dateLine, sizePt: pt }],
          align: 'left',
          sizePt: pt,
          indentLeft: leftIndent,
          spaceBefore: 0,
          spaceAfter: tight ? 0 : 20,
        }, usableColW));
      }
      return `<w:tc>${tcPr}${lines.join('')}</w:tc>`;
    }).join('');
    return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cellsXml}</w:tr>`;
  }).join('');

  return `${pt <= 13 ? '' : '<w:p><w:pPr><w:spacing w:before="80" w:after="0"/></w:pPr></w:p>'}<w:tbl>${tblPr}${tblGrid}${rowsXml}</w:tbl>`;
}

function renderLetterHeadXml(
  block: DocxLetterHeadBlock,
  contentWidth: number,
  logoRelId: string | null,
  docPrId: number,
): string {
  const colLeft = Math.round(contentWidth * 0.35);
  const colMid = Math.round(contentWidth * 0.30);
  const colRight = contentWidth - colLeft - colMid;
  const cx = Math.round((block.widthCm ?? 2.8) * 360000);
  const cy = Math.round((block.heightCm ?? 3.0) * 360000);

  const tblPr = `<w:tblPr>`
    + `<w:tblW w:w="${contentWidth}" w:type="dxa"/>`
    + `<w:tblLayout w:type="fixed"/>`
    + `<w:tblBorders>`
    + `<w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/>`
    + `<w:insideH w:val="none"/><w:insideV w:val="none"/>`
    + `</w:tblBorders>`
    + `<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>`
    + `</w:tblPr>`;

  const tblGrid = `<w:tblGrid><w:gridCol w:w="${colLeft}"/><w:gridCol w:w="${colMid}"/><w:gridCol w:w="${colRight}"/></w:tblGrid>`;

  const leftCell = `<w:tc><w:tcPr><w:tcW w:w="${colLeft}" w:type="dxa"/><w:vAlign w:val="bottom"/></w:tcPr>`
    + renderParagraphXml({
      type: 'paragraph',
      runs: [{ text: block.leftText, sizePt: 15.5 }],
      align: 'left',
      sizePt: 15.5,
      spaceBefore: 0,
      spaceAfter: 0,
    }, colLeft)
    + `</w:tc>`;

  const midInner = logoRelId
    ? `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:jc w:val="center"/></w:pPr>`
      + `<w:r><w:drawing>`
      + `<wp:inline distT="0" distB="0" distL="0" distR="0">`
      + `<wp:extent cx="${cx}" cy="${cy}"/>`
      + `<wp:docPr id="${docPrId}" name="Garuda_${docPrId}"/>`
      + `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>`
      + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
      + `<pic:pic>`
      + `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="garuda.png"/><pic:cNvPicPr/></pic:nvPicPr>`
      + `<pic:blipFill><a:blip r:embed="${logoRelId}"><a:grayscl/></a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>`
      + `</pic:pic>`
      + `</a:graphicData></a:graphic>`
      + `</wp:inline>`
      + `</w:drawing></w:r></w:p>`
    : `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p>`;

  const midCell = `<w:tc><w:tcPr><w:tcW w:w="${colMid}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>${midInner}</w:tc>`;

  const rightParas = (block.rightLines.length > 0 ? block.rightLines : ['']).map((line) =>
    renderParagraphXml({
      type: 'paragraph',
      runs: [{ text: line, sizePt: 15 }],
      align: 'left',
      sizePt: 15,
      spaceBefore: 0,
      spaceAfter: 0,
    }, colRight),
  ).join('');

  const rightCell = `<w:tc><w:tcPr><w:tcW w:w="${colRight}" w:type="dxa"/><w:vAlign w:val="bottom"/></w:tcPr>${rightParas}</w:tc>`;

  return `<w:tbl>${tblPr}${tblGrid}<w:tr><w:trPr><w:cantSplit/></w:trPr>${leftCell}${midCell}${rightCell}</w:tr></w:tbl>`;
}

function sectionPrXml(sec: DocxSectionModel): string {
  const landscape = !!sec.landscape;
  const page = landscape ? A4_LANDSCAPE : A4_PORTRAIT;
  const m = sec.margins ?? (landscape ? LANDSCAPE_MARGINS : PORTRAIT_MARGINS);
  const orient = landscape ? ' w:orient="landscape"' : '';
  return `<w:sectPr>`
    + `<w:pgSz w:w="${page.w}" w:h="${page.h}"${orient}/>`
    + `<w:pgMar w:top="${m.top}" w:right="${m.right}" w:bottom="${m.bottom}" w:left="${m.left}" w:header="450" w:footer="450" w:gutter="0"/>`
    + `</w:sectPr>`;
}

/** Build a real OOXML .docx archive (JSZip) from structured document sections. */
export async function buildOfficialDocxZip(opts: DocxBuildOptions): Promise<JSZip> {
  const sections = opts.sections.length > 0 ? opts.sections : [{ landscape: false, blocks: [] }];
  const hasLogo = !!(opts.logoBytes && opts.logoBytes.byteLength > 0);
  const logoRelId = 'rIdImgLogo';
  let docPrCounter = 1;

  const bodyParts: string[] = [];

  sections.forEach((sec, secIdx) => {
    const landscape = !!sec.landscape;
    const page = landscape ? A4_LANDSCAPE : A4_PORTRAIT;
    const m = sec.margins ?? (landscape ? LANDSCAPE_MARGINS : PORTRAIT_MARGINS);
    const contentWidth = page.w - m.left - m.right;

    let prevWasTable = false;
    for (const block of sec.blocks) {
      if (block.type === 'paragraph') {
        bodyParts.push(renderParagraphXml(block, contentWidth));
        prevWasTable = false;
      } else if (block.type === 'logo') {
        if (hasLogo) {
          bodyParts.push(renderLogoXml(block, logoRelId, docPrCounter++));
        }
        prevWasTable = false;
      } else if (block.type === 'letterHead') {
        bodyParts.push(renderLetterHeadXml(block, contentWidth, hasLogo ? logoRelId : null, docPrCounter++));
        prevWasTable = true;
      } else if (block.type === 'table') {
        // Prevent Microsoft Word from auto-merging two adjacent <w:tbl> blocks
        if (prevWasTable) {
          bodyParts.push('<w:p><w:pPr><w:spacing w:before="60" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>');
        }
        bodyParts.push(renderTableXml(block, contentWidth));
        prevWasTable = true;
      } else if (block.type === 'signatures') {
        if (prevWasTable) {
          bodyParts.push('<w:p><w:pPr><w:spacing w:before="40" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>');
        }
        bodyParts.push(renderSignaturesXml(block, contentWidth, landscape));
        prevWasTable = true;
      } else if (block.type === 'pageBreak') {
        bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        prevWasTable = false;
      }
    }

    // If not the last section, emit section break carrying THIS section's orientation & margins
    if (secIdx < sections.length - 1) {
      bodyParts.push(`<w:p><w:pPr>${sectionPrXml(sec)}</w:pPr></w:p>`);
    }
  });

  // Final section properties
  bodyParts.push(sectionPrXml(sections[sections.length - 1]));

  const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<w:document '
    + 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
    + 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    + 'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + `<w:body>${bodyParts.join('')}</w:body></w:document>`;

  const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:docDefaults>'
    + '<w:rPrDefault><w:rPr>'
    + '<w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:cs="TH Sarabun New"/>'
    + '<w:color w:val="000000"/>'
    + '<w:sz w:val="32"/><w:szCs w:val="32"/>'
    + '<w:lang w:val="en-US" w:bidi="th-TH"/>'
    + '</w:rPr></w:rPrDefault>'
    + '<w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="40" w:line="250" w:lineRule="auto"/></w:pPr></w:pPrDefault>'
    + '</w:docDefaults>'
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">'
    + '<w:name w:val="Normal"/>'
    + '<w:qFormat/>'
    + '<w:rPr><w:rFonts w:ascii="TH Sarabun New" w:hAnsi="TH Sarabun New" w:cs="TH Sarabun New"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr>'
    + '</w:style>'
    + '</w:styles>';

  const fontTableXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:font w:name="TH Sarabun New">'
    + '<w:altName w:val="TH SarabunPSK"/>'
    + '<w:charset w:val="DE"/>'
    + '<w:family w:val="swiss"/>'
    + '<w:pitch w:val="variable"/>'
    + '</w:font>'
    + '<w:font w:name="TH SarabunPSK">'
    + '<w:charset w:val="DE"/>'
    + '<w:family w:val="swiss"/>'
    + '<w:pitch w:val="variable"/>'
    + '</w:font>'
    + '</w:fonts>';

  const contentTypesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + (hasLogo ? '<Default Extension="png" ContentType="image/png"/>' : '')
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/>'
    + '</Types>';

  const rootRelsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '</Relationships>';

  const docRelsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + '<Relationship Id="rIdFonts" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/>'
    + (hasLogo
      ? `<Relationship Id="${logoRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>`
      : '')
    + '</Relationships>';

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/fontTable.xml', fontTableXml);
  if (hasLogo && opts.logoBytes) {
    zip.file('word/media/logo.png', opts.logoBytes);
  }
  return zip;
}

// ═══════════════════════════════════════════════════════════════════════════
// DOM → DocxSectionModel extractor (reads any .official-doc / .print-area)
// ═══════════════════════════════════════════════════════════════════════════

function cleanText(s: string): string {
  return s.replace(/\u00A0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').trim();
}

function isHiddenNoPrint(el: Element): boolean {
  if (el.classList.contains('no-print') || el.classList.contains('tt-no-print')) return true;
  const tag = el.tagName.toLowerCase();
  if (tag === 'style' || tag === 'script' || tag === 'button') return true;
  return false;
}

function inferAlign(el: HTMLElement, fallback: DocxAlign = 'left'): DocxAlign {
  const inline = (el.style.textAlign || '').toLowerCase();
  if (inline === 'center' || inline === 'right' || inline === 'left') return inline;
  if (el.classList.contains('left')) return 'left';
  if (typeof window !== 'undefined' && window.getComputedStyle) {
    const cs = window.getComputedStyle(el).textAlign;
    if (cs === 'center') return 'center';
    if (cs === 'right' || cs === 'end') return 'right';
    if (cs === 'left' || cs === 'start') return 'left';
  }
  return fallback;
}

function parseWidthPct(el: Element): number {
  const styleAttr = el.getAttribute('style') || '';
  const m = styleAttr.match(/width\s*:\s*([0-9.]+)%/i);
  if (m) return Number(m[1]) || 0;
  const wAttr = el.getAttribute('width') || '';
  if (wAttr.endsWith('%')) return Number(wAttr.slice(0, -1)) || 0;
  return 0;
}

function extractInlineRuns(node: Node, inherited: { bold?: boolean; italic?: boolean; underline?: boolean } = {}): DocxTextRun[] {
  const out: DocxTextRun[] = [];
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = (node.textContent || '').replace(/\r?\n/g, ' ');
    if (raw) out.push({ text: raw, ...inherited });
    return out;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return out;
  const el = node as HTMLElement;
  if (isHiddenNoPrint(el)) return out;
  const tag = el.tagName.toLowerCase();
  if (tag === 'br') {
    out.push({ text: '\n', ...inherited });
    return out;
  }
  const fw = el.style.fontWeight;
  const isBold = inherited.bold || tag === 'b' || tag === 'strong' || fw === 'bold' || Number(fw) >= 700;
  const isItalic = inherited.italic || tag === 'i' || tag === 'em';
  const isUnderline = inherited.underline || tag === 'u' || (el.style.textDecoration || '').includes('underline');
  el.childNodes.forEach(child => {
    out.push(...extractInlineRuns(child, { bold: isBold, italic: isItalic, underline: isUnderline }));
  });
  return out;
}

function normalizeRuns(runs: DocxTextRun[]): DocxTextRun[] {
  const merged: DocxTextRun[] = [];
  for (const r of runs) {
    const text = r.text.replace(/\u00A0/g, ' ').replace(/[ \t]{2,}/g, ' ');
    if (!text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.bold === r.bold && prev.italic === r.italic && prev.underline === r.underline && prev.sizePt === r.sizePt) {
      prev.text += text;
    } else {
      merged.push({ ...r, text });
    }
  }
  if (merged.length) {
    merged[0].text = merged[0].text.replace(/^[ \t]+/, '');
    merged[merged.length - 1].text = merged[merged.length - 1].text.replace(/[ \t]+$/, '');
  }
  return merged.filter(r => r.text.length > 0);
}

function extractTableBlock(table: HTMLTableElement): DocxTableBlock {
  const rows: DocxTableRowModel[] = [];
  const colEls = Array.from(table.querySelectorAll(':scope > colgroup > col'));
  const colWidthsFromColgroup = colEls.map(parseWidthPct);

  const trList = Array.from(table.querySelectorAll('tr')).filter(tr => tr.closest('table') === table);
  let headerWidths: number[] = [];

  for (const tr of trList) {
    const inThead = !!tr.closest('thead');
    const rowShaded = tr.classList.contains('shade');
    const cells: DocxTableCellModel[] = [];
    const tdList = Array.from(tr.children).filter(c => c.tagName === 'TH' || c.tagName === 'TD') as HTMLTableCellElement[];
    for (const td of tdList) {
      const isTh = td.tagName === 'TH';
      const shaded = rowShaded || td.classList.contains('shade');
      const text = cleanText(td.innerText || td.textContent || '');
      const colSpan = td.colSpan > 1 ? td.colSpan : undefined;
      const rowSpan = td.rowSpan > 1 ? td.rowSpan : undefined;
      const align = inferAlign(td, isTh ? 'center' : 'left');
      const bold = isTh || rowShaded || td.style.fontWeight === 'bold' || Number(td.style.fontWeight) >= 700;
      cells.push({
        text,
        bold,
        align,
        colSpan,
        rowSpan,
        shade: shaded ? 'shade' : isTh ? 'header' : 'none',
        widthPct: parseWidthPct(td) || undefined,
      });
    }
    if (cells.length) {
      if (headerWidths.length === 0 && cells.every(c => !c.colSpan)) {
        headerWidths = cells.map(c => c.widthPct || 0);
      }
      rows.push({ isHeader: inThead, cells });
    }
  }

  const colWidthsPct = colWidthsFromColgroup.length > 0
    ? colWidthsFromColgroup
    : headerWidths.some(w => w > 0)
    ? headerWidths
    : undefined;

  return { type: 'table', rows, colWidthsPct };
}

function inferSignatureColumns(el: HTMLElement, count: number): number {
  if (el.classList.contains('official-signatures-3')) return 3;
  const gtc = (el.style.gridTemplateColumns || '').trim();
  const rep = gtc.match(/repeat\(\s*(\d+)/i);
  if (rep) {
    const n = Number(rep[1]);
    if (n >= 1 && n <= 3) return n;
  }
  if (gtc) {
    const parts = gtc.split(/\s+/).filter(Boolean);
    if (parts.length >= 1 && parts.length <= 3) return parts.length;
  }
  return count === 4 ? 2 : Math.min(Math.max(1, count), 3);
}

function extractSignaturesBlock(el: HTMLElement): DocxSignaturesBlock {
  const signerEls = Array.from(el.querySelectorAll<HTMLElement>(':scope > .official-signer'));
  const nodes: HTMLElement[] = signerEls.length ? signerEls : Array.from(el.children) as HTMLElement[];
  const signers: DocxSignerModel[] = nodes.map(node => {
    const headEl = node.querySelector<HTMLElement>('.official-signer-head');
    const legacyLineEl = node.querySelector<HTMLElement>('.official-signer-line');
    if (headEl || legacyLineEl) {
      const approvalText = cleanText(node.querySelector<HTMLElement>('.official-signer-approval')?.textContent || '');
      const approvalLine = approvalText || undefined;
      let signLine = 'ลงชื่อ..................................................';
      let nameLine = '(...............................................)';

      if (headEl) {
        const prefix = cleanText(headEl.querySelector<HTMLElement>('.official-signer-prefix')?.textContent || 'ลงชื่อ');
        const dots = cleanText(headEl.querySelector<HTMLElement>('.official-signer-dots')?.textContent || '');
        if (dots) signLine = `${prefix}${dots}`;
        const nText = cleanText(headEl.querySelector<HTMLElement>('.official-signer-name')?.textContent || '');
        if (nText) nameLine = nText;
      } else if (legacyLineEl) {
        const lText = cleanText(legacyLineEl.textContent || '');
        if (lText) signLine = lText;
        const nText = cleanText(node.querySelector<HTMLElement>('.official-signer-name')?.textContent || '');
        if (nText) nameLine = nText;
      }

      const posText = cleanText(node.querySelector<HTMLElement>('.official-signer-pos')?.textContent || '');
      const dateText = cleanText(node.querySelector<HTMLElement>('.official-signer-date')?.textContent || '');
      return {
        approvalLine,
        signLine,
        nameLine,
        positionLine: posText || undefined,
        dateLine: dateText || undefined,
      };
    }

    // Legacy fallback for custom signature blocks without .official-signer-head / .official-signer-line
    const lines = (node.innerText || node.textContent || '')
      .split(/\r?\n/)
      .map((s: string) => cleanText(s))
      .filter(Boolean);
    let approvalLine: string | undefined;
    let signLine = 'ลงชื่อ..................................................';
    let nameLine = '(...............................................)';
    let positionLine: string | undefined;
    let dateLine: string | undefined;

    for (const line of lines) {
      if (line.includes('☐') || line.includes('ทราบ')) {
        approvalLine = line;
      } else if (line.startsWith('ลงชื่อ')) {
        signLine = line;
      } else if (line.startsWith('(') && line.endsWith(')')) {
        nameLine = line;
      } else if (line.startsWith('วันที่')) {
        dateLine = line;
      } else {
        positionLine = positionLine ? `${positionLine} ${line}` : line;
      }
    }
    return { approvalLine, signLine, nameLine, positionLine, dateLine };
  }).filter(s => s.signLine || s.nameLine);

  const cols = inferSignatureColumns(el, signers.length);
  return { type: 'signatures', signers, columns: cols };
}

function parseCssLengthCm(raw?: string): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  const cm = s.match(/^([0-9.]+)\s*cm$/);
  if (cm) return Number(cm[1]);
  const mm = s.match(/^([0-9.]+)\s*mm$/);
  if (mm) return Number(mm[1]) / 10;
  const px = s.match(/^([0-9.]+)\s*px$/);
  if (px) return Number(px[1]) / 37.795;
  const pt = s.match(/^([0-9.]+)\s*pt$/);
  if (pt) return Number(pt[1]) / 28.346;
  return null;
}

function parseCssFontPt(el: HTMLElement): number | null {
  const raw = (el.style.fontSize || '').trim().toLowerCase();
  if (!raw) return null;
  const pt = raw.match(/^([0-9.]+)\s*pt$/);
  if (pt) return Number(pt[1]);
  const px = raw.match(/^([0-9.]+)\s*px$/);
  if (px) return Math.round((Number(px[1]) * 0.75) * 2) / 2;
  return null;
}

function extractBlocksFromContainer(container: Element, blocks: DocxBlock[], logoSrcs: Set<string>): void {
  for (const child of Array.from(container.children)) {
    if (isHiddenNoPrint(child)) continue;
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    // Thai official external letter 3-column header (ที่ ... | Garuda 3cm | school address)
    if (el.classList.contains('official-letter-head') && el.children.length >= 3) {
      const leftText = cleanText(el.children[0].textContent || '');
      const img = el.querySelector('img');
      if (img?.src) {
        logoSrcs.add(img.src);
      }
      const rightEl = el.children[2] as HTMLElement;
      const rightChildLines = Array.from(rightEl.children)
        .map((c) => cleanText(c.textContent || ''))
        .filter(Boolean);
      const rightLines = rightChildLines.length > 0
        ? rightChildLines
        : cleanText(rightEl.textContent || '').split(/\r?\n/).map(cleanText).filter(Boolean);
      blocks.push({
        type: 'letterHead',
        leftText,
        rightLines,
        widthCm: 2.8,
        heightCm: 3.0,
      });
      continue;
    }

    // Header block (OfficialHeader)
    if (el.classList.contains('official-header')) {
      const img = el.querySelector('img');
      if (img?.src) {
        logoSrcs.add(img.src);
        blocks.push({ type: 'logo', widthCm: 1.9, heightCm: 1.9 });
      }
      const titleEl = el.querySelector('.official-title') as HTMLElement | null;
      const subEl = el.querySelector('.official-subtitle') as HTMLElement | null;
      const lineEls = Array.from(el.querySelectorAll('.official-line')) as HTMLElement[];
      if (titleEl) {
        const t = cleanText(titleEl.innerText || titleEl.textContent || '');
        if (t) blocks.push({ type: 'paragraph', runs: [{ text: t, bold: true, sizePt: 18 }], align: 'center', sizePt: 18, spaceAfter: 20 });
      }
      if (subEl) {
        const t = cleanText(subEl.innerText || subEl.textContent || '');
        if (t) blocks.push({ type: 'paragraph', runs: [{ text: t, bold: true, sizePt: 16 }], align: 'center', sizePt: 16, spaceAfter: 20 });
      }
      for (const le of lineEls) {
        const t = cleanText(le.innerText || le.textContent || '');
        if (t) blocks.push({ type: 'paragraph', runs: [{ text: t, sizePt: 16 }], align: 'center', sizePt: 16, spaceAfter: 40 });
      }
      continue;
    }

    // Signature grid block
    if (el.classList.contains('official-signatures') || el.classList.contains('tt-sub-signatures')) {
      blocks.push(extractSignaturesBlock(el));
      continue;
    }

    // Table directly
    if (tag === 'table') {
      blocks.push(extractTableBlock(el as HTMLTableElement));
      continue;
    }

    // Horizontal rule (<hr>)
    if (tag === 'hr') {
      blocks.push({
        type: 'paragraph',
        runs: [{ text: '' }],
        borderBottomSolid: true,
        spaceBefore: 40,
        spaceAfter: 80,
      });
      continue;
    }

    // Image directly (e.g. Garuda emblem or school logo inside custom header)
    if (tag === 'img') {
      const img = el as HTMLImageElement;
      if (img.src) {
        logoSrcs.add(img.src);
        const isGaruda = /garuda|ครุฑ/i.test(`${img.src} ${img.alt || ''}`);
        const hCm = parseCssLengthCm(img.style.height) ?? (isGaruda ? 1.5 : 1.8);
        const wCm = parseCssLengthCm(img.style.width) ?? (isGaruda ? Number((hCm * 0.909).toFixed(2)) : hCm);
        blocks.push({ type: 'logo', widthCm: wCm, heightCm: hCm });
      }
      continue;
    }

    // Unordered / ordered lists
    if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(el.querySelectorAll(':scope > li'));
      items.forEach((li, idx) => {
        const text = cleanText(li.textContent || '');
        if (text) {
          blocks.push({
            type: 'paragraph',
            runs: [{ text: `${tag === 'ol' ? `${idx + 1}. ` : '• '}${text}`, sizePt: 16 }],
            indentLeft: 360,
            spaceAfter: 20,
          });
        }
      });
      continue;
    }

    // Headings (preserve explicit official font sizes such as 29pt บันทึกข้อความ / 20pt / 18pt)
    if (/^h[1-6]$/.test(tag)) {
      const text = cleanText(el.innerText || el.textContent || '');
      if (text) {
        const explicitPt = parseCssFontPt(el);
        const pt = explicitPt && explicitPt >= 14 ? explicitPt : (tag === 'h1' || tag === 'h2' ? 18 : 16);
        blocks.push({
          type: 'paragraph',
          runs: [{ text, bold: true, sizePt: pt }],
          align: inferAlign(el, 'left'),
          sizePt: pt,
          spaceBefore: 120,
          spaceAfter: 40,
          keepNext: true,
        });
      }
      continue;
    }

    // Container containing block children (tables, nested divs, signatures, headers, images, hr)
    const hasBlockChild = Array.from(el.children).some(c => {
      const ct = c.tagName.toLowerCase();
      return ['div', 'table', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'section', 'article', 'img', 'hr'].includes(ct);
    });
    if (hasBlockChild) {
      // Handle dashed tear-off divider
      if ((el.style.borderTop || '').includes('dashed')) {
        blocks.push({
          type: 'paragraph',
          runs: [{ text: '' }],
          borderTopDashed: true,
          spaceBefore: 180,
          spaceAfter: 60,
        });
      }
      extractBlocksFromContainer(el, blocks, logoSrcs);
      continue;
    }

    // Two-column flex space-between row (e.g. MemoGarudaHead "ที่ ... | วันที่ ...")
    const isFlexBetween =
      (el.classList.contains('official-memo-ref-row') ||
        (el.style.display === 'flex' && el.style.justifyContent === 'space-between')) &&
      el.children.length === 2;
    if (isFlexBetween) {
      const leftRuns = normalizeRuns(extractInlineRuns(el.children[0]));
      const rightRuns = normalizeRuns(extractInlineRuns(el.children[1]));
      if (leftRuns.length > 0 || rightRuns.length > 0) {
        blocks.push({
          type: 'paragraph',
          runs: [...leftRuns, { text: '', tab: true }, ...rightRuns],
          align: 'left',
          sizePt: 16,
          rightTabPos: -1,
          spaceAfter: 40,
        });
      }
      continue;
    }

    // Leaf text block (p, div, span)
    const runs = normalizeRuns(extractInlineRuns(el));
    if (runs.length > 0) {
      const align = inferAlign(el, 'left');
      const indentCm = parseCssLengthCm(el.style.textIndent);
      const leftCm = parseCssLengthCm(el.style.marginLeft) ?? parseCssLengthCm(el.style.paddingLeft);
      const hasBox = !!(el.style.border && el.style.border.includes('solid'));
      const boldBlock = el.style.fontWeight === 'bold' || Number(el.style.fontWeight) >= 700;
      const explicitPt = parseCssFontPt(el);
      const isTitleLike = el.classList.contains('sgs-section-title') || el.classList.contains('official-title');
      const blockPt = explicitPt && explicitPt >= 12 ? explicitPt : (isTitleLike ? 18 : 16);
      const finalRuns = runs.map(r => ({
        ...r,
        bold: boldBlock ? true : r.bold,
        sizePt: r.sizePt ?? blockPt,
      }));
      blocks.push({
        type: 'paragraph',
        runs: finalRuns,
        align: isTitleLike ? 'center' : align,
        sizePt: blockPt,
        indentFirstLine: indentCm && indentCm > 0 ? Math.round(indentCm * 567) : undefined,
        indentLeft: leftCm && leftCm > 0 ? Math.round(leftCm * 567) : undefined,
        borderBox: hasBox,
        spaceBefore: isTitleLike ? 80 : 0,
        spaceAfter: 40,
      });
    }
  }
}

async function fetchImageBytes(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

export interface ExportDomDocxOptions {
  fileName: string;
  landscape?: boolean;
}

/**
 * Convert a printed official HTML root (.official-doc / .print-area) into a real .docx Blob
 * preserving per-sheet portrait/landscape orientation, Thai official margins, TH Sarabun New font,
 * black-ruled tables with repeating headers, and flush-left aligned signature blocks.
 */
export async function buildDocxFromDomElement(root: HTMLElement, opts: { landscape?: boolean } = {}): Promise<Blob> {
  const logoSrcs = new Set<string>();
  const sections: DocxSectionModel[] = [];

  // Detect multi-sheet books (.sgs-sheet, .porpor6-sheet, .official-sheet) for per-section orientation!
  const sheets = Array.from(root.querySelectorAll<HTMLElement>('.sgs-sheet, .porpor6-sheet, .official-sheet'))
    .filter(el => !isHiddenNoPrint(el));

  if (sheets.length > 0) {
    for (const sheet of sheets) {
      const sheetLandscape =
        opts.landscape
        || sheet.classList.contains('sgs-landscape')
        || sheet.classList.contains('sss-pp6-sheet-landscape')
        || sheet.classList.contains('official-landscape');
      const isCompactBook = sheet.classList.contains('sgs-sheet') || sheet.classList.contains('porpor6-sheet');
      const margins: DocxMarginsTwips | undefined = isCompactBook
        ? { top: 567, right: 567, bottom: 567, left: 567 } // 10mm matches SGS/SSS @page margin
        : undefined;
      const blocks: DocxBlock[] = [];
      extractBlocksFromContainer(sheet, blocks, logoSrcs);
      if (isCompactBook) {
        // Match SGS/SSS compact book typography so Word page counts match Browser A4 exactly
        const multiTableSheet = blocks.filter(b => b.type === 'table').length >= 2;
        for (const b of blocks) {
          if (b.type === 'logo') {
            b.widthCm = 1.4;
            b.heightCm = 1.4;
          } else if (b.type === 'paragraph') {
            b.sizePt = Math.min(b.sizePt ?? 14, 14);
            b.spaceBefore = Math.min(b.spaceBefore ?? 0, 40);
            b.spaceAfter = Math.min(b.spaceAfter ?? 20, 20);
            b.runs = b.runs.map(r => ({ ...r, sizePt: Math.min(r.sizePt ?? 13.5, 14) }));
          } else if (b.type === 'table') {
            b.fontSizePt = multiTableSheet ? 10.5 : 12;
          } else if (b.type === 'signatures') {
            b.fontSizePt = 12;
          }
        }
      }
      if (blocks.length > 0) {
        sections.push({ landscape: sheetLandscape, margins, blocks });
      }
    }
  } else {
    const isLandscape =
      opts.landscape
      ?? (root.classList.contains('official-landscape')
        || root.classList.contains('sgs-landscape')
        || root.classList.contains('sss-pp6-sheet-landscape'));
    const blocks: DocxBlock[] = [];
    extractBlocksFromContainer(root, blocks, logoSrcs);
    sections.push({ landscape: isLandscape, blocks });
  }

  let logoBytes: Uint8Array | null = null;
  const firstLogo = Array.from(logoSrcs)[0];
  if (firstLogo) {
    logoBytes = await fetchImageBytes(firstLogo);
  }

  const zip = await buildOfficialDocxZip({ sections, logoBytes });
  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

/** Trigger browser download of a real .docx Word file from a DOM print element. */
export async function exportElementToOfficialDocx(
  target: HTMLElement | string | null,
  opts: ExportDomDocxOptions,
): Promise<boolean> {
  const el = typeof target === 'string'
    ? (document.querySelector(target) as HTMLElement | null)
    : target;
  if (!el) return false;

  const blob = await buildDocxFromDomElement(el, { landscape: opts.landscape });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeDocxFileName(opts.fileName.replace(/\.docx$/i, ''))}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

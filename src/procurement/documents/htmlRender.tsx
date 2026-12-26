// ============================================================================
// แปลงโมเดลเอกสาร → HTML สำหรับหน้าพิมพ์ A4
// ============================================================================

import type { CSSProperties, ReactNode } from 'react';
import {
  type Block,
  type CellDef,
  type DocPage,
  GARUDA_RATIO,
  type Inline,
  LINE_FACTOR,
  LW,
  PW,
  type TableBlock,
  resolveWidths,
} from './model.ts';

const TEXT_ALIGN = { left: 'left', center: 'center', right: 'right', justify: 'justify' } as const;

function runs(list: Inline[]): ReactNode[] {
  return list.map((run, i) => {
    if (typeof run === 'string') return <span key={i}>{run}</span>;
    const style: CSSProperties = {};
    if (run.b) style.fontWeight = 700;
    if (run.size) style.fontSize = `${run.size}pt`;
    if (run.u) {
      style.textDecorationLine = 'underline';
      style.textDecorationStyle = run.u === 'dotted' ? 'dotted' : 'solid';
      style.textUnderlineOffset = '3px';
    }
    if (run.sym) {
      style.fontFamily = "'Segoe UI Symbol', 'DejaVu Sans', sans-serif";
      style.fontSize = '0.85em';
    }
    return (
      <span key={i} style={style}>
        {run.text}
      </span>
    );
  });
}

function blockEl(block: Block, key: number, pageWidth: number, inheritedSize?: number): ReactNode {
  switch (block.kind) {
    case 'p': {
      const size = block.size ?? inheritedSize;
      const style: CSSProperties = {
        margin: 0,
        textAlign: TEXT_ALIGN[block.align ?? 'left'],
        textIndent: block.first ? `${block.first}cm` : undefined,
        marginLeft: block.left ? `${block.left}cm` : undefined,
        marginTop: block.before ? `${block.before}pt` : undefined,
        marginBottom: block.after ? `${block.after}pt` : undefined,
        fontSize: size ? `${size}pt` : undefined,
        fontWeight: block.b ? 700 : undefined,
        lineHeight: LINE_FACTOR,
        minHeight: `${LINE_FACTOR}em`,
        breakAfter: block.keepNext ? 'avoid' : undefined,
      };
      if (block.align === 'justify') style.textJustify = 'inter-character';
      return (
        <p key={key} style={style}>
          {runs(block.runs)}
        </p>
      );
    }
    case 'space':
      return <div key={key} style={{ height: `${block.pt}pt` }} />;
    case 'rule':
      return <hr key={key} style={{ border: 0, borderTop: `1px ${block.style} #000`, margin: '2pt 0 3pt' }} />;
    case 'img': {
      const base = import.meta.env.BASE_URL;
      const src = block.src === 'garuda' ? `${base}images/garuda.png` : block.src === 'logo' ? `${base}images/school-logo.png` : block.src;
      const style: CSSProperties = { display: 'block' };
      if (block.heightCm) style.height = `${block.heightCm}cm`;
      if (block.widthCm) style.width = `${block.widthCm}cm`;
      if (block.src === 'garuda' && block.heightCm) style.width = `${block.heightCm * GARUDA_RATIO}cm`;
      if (block.src === 'logo' && block.heightCm) style.width = `${block.heightCm}cm`;
      if (block.widthCm && block.heightCm && block.src !== 'garuda') style.objectFit = 'contain';
      const wrap: CSSProperties = {
        display: 'flex',
        justifyContent: block.align === 'center' ? 'center' : block.align === 'right' ? 'flex-end' : 'flex-start',
      };
      return (
        <div key={key} style={wrap}>
          <img src={src} alt="" style={style} />
        </div>
      );
    }
    case 'placeholder':
      return (
        <div key={key} style={{ display: 'flex', justifyContent: block.align === 'center' ? 'center' : 'flex-start' }}>
          <div
            style={{
              width: `${block.widthCm}cm`,
              height: `${block.heightCm}cm`,
              border: '1.5px dashed #888',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#666',
            }}
          >
            {block.text}
          </div>
        </div>
      );
    case 'table':
      return tableEl(block, key, pageWidth, inheritedSize);
  }
}

function tableEl(t: TableBlock, key: number, pageWidth: number, inheritedSize?: number): ReactNode {
  const widths = resolveWidths(t, pageWidth);
  const total = widths.reduce((a, b) => a + b, 0);
  const size = t.size ?? inheritedSize;
  const bordered = t.borders !== 'none';
  const cellStyle = (c: CellDef): CSSProperties => {
    const line = '1px solid #000';
    const off = new Set(c.noBorder ?? []);
    return {
      borderTop: bordered && !off.has('top') ? line : 'none',
      borderBottom: bordered && !off.has('bottom') ? line : 'none',
      borderLeft: bordered && !off.has('left') ? line : 'none',
      borderRight: bordered && !off.has('right') ? line : 'none',
      padding: bordered ? '1pt 4pt' : '0 2pt',
      verticalAlign: c.v === 'center' ? 'middle' : c.v ?? 'top',
      textAlign: TEXT_ALIGN[c.align ?? 'left'],
      fontWeight: c.b ? 700 : undefined,
      fontSize: c.size ? `${c.size}pt` : undefined,
      background: c.shade ? '#f2f2f2' : undefined,
    };
  };
  return (
    <table
      key={key}
      style={{
        width: `${total}cm`,
        tableLayout: 'fixed',
        borderCollapse: 'collapse',
        marginLeft: t.alignRight || t.alignCenter ? 'auto' : t.indent ? `${t.indent}cm` : undefined,
        marginRight: t.alignCenter ? 'auto' : undefined,
        fontSize: size ? `${size}pt` : undefined,
        lineHeight: LINE_FACTOR,
      }}
    >
      <colgroup>
        {widths.map((w, i) => (
          <col key={i} style={{ width: `${w}cm` }} />
        ))}
      </colgroup>
      {t.headerRows ? (
        <thead>
          {t.rows.slice(0, t.headerRows).map((row, ri) => (
            <tr key={ri} style={{ breakInside: 'avoid', height: t.rowHeights?.[ri] ? `${t.rowHeights[ri]}cm` : undefined }}>
              {row.map((c, ci) => cellEl(c, ci, cellStyle(c), size, total, true))}
            </tr>
          ))}
        </thead>
      ) : null}
      <tbody>
        {t.rows.slice(t.headerRows ?? 0).map((row, ri) => (
          <tr key={ri} style={{ breakInside: 'avoid', height: t.rowHeights?.[ri + (t.headerRows ?? 0)] ? `${t.rowHeights[ri + (t.headerRows ?? 0)]}cm` : undefined }}>
            {row.map((c, ci) => cellEl(c, ci, cellStyle(c), size, total, false))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function cellEl(c: CellDef, key: number, style: CSSProperties, size: number | undefined, width: number, head: boolean): ReactNode {
  const cellSize = c.size ?? size;
  let content: ReactNode;
  if (typeof c.content === 'string') {
    content = c.content.split('\n').map((line, i) => (
      <div key={i} style={{ lineHeight: LINE_FACTOR }}>
        {line || ' '}
      </div>
    ));
  } else {
    content = c.content.map((b, i) => blockEl(b, i, width, cellSize));
  }
  if (c.vertical) {
    content = (
      <div style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', margin: '0 auto', whiteSpace: 'nowrap' }}>{content}</div>
    );
  }
  const Tag = head ? 'th' : 'td';
  return (
    <Tag key={key} colSpan={c.span} rowSpan={c.rowSpan} style={{ ...style, fontWeight: c.b ? 700 : head ? style.fontWeight : undefined }}>
      {content}
    </Tag>
  );
}

export function renderPagesHtml(pages: DocPage[], keyPrefix: string): ReactNode[] {
  return pages.map((page, pi) => (
    <section key={`${keyPrefix}-${pi}`} className={`a4 ${page.landscape ? 'landscape' : ''}`}>
      {page.blocks.map((b, bi) => blockEl(b, bi, page.landscape ? LW : PW))}
    </section>
  ));
}

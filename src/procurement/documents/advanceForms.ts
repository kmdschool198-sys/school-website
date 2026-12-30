// ============================================================================
// ชุดจัดซื้อแบบสำรองจ่าย (ครูสำรองเงินซื้อจากหลายร้าน แล้วขอเบิกชดเชย)
// ตามแบบ "ชุดเบิก จัดซื้อ กิจกรรมดับเพลิง (หลายรายการ)" — การเงิน คมด 69
// ============================================================================

import { DOTS, type DocCtx, dt, memoNo, or } from '../utils/docContext.ts';
import { formatMoney as money, formatMoneyShort, lineTotal, summarizeItems, toThaiBahtText } from '../utils/thaiFormatters.ts';
import type { Person } from '../types/procurement.ts';
import { type Block, type CellDef, type DocPage, TABLE_SIZE, b, box, center, cols, garuda, p, para, rule, sig, space } from './model.ts';

const ms = formatMoneyShort;
const DATE = '...........................................';

export function payerOf(ctx: DocCtx): Person & { address: string } {
  const a = ctx.r.advancePayer;
  return { name: a?.name?.trim() || DOTS, position: a?.position?.trim() || 'ครู', address: a?.address?.trim() || '' };
}

function work(ctx: DocCtx): string {
  return `${ctx.p?.name ?? 'โครงการ'} ${ctx.r.activityName}`.trim();
}

function n(ctx: DocCtx): number {
  return ctx.r.items.length;
}

function inspector(ctx: DocCtx): string {
  return ctx.committee.length > 1 ? 'คณะกรรมการตรวจรับพัสดุ' : 'ผู้ตรวจรับพัสดุ';
}

function memoHead(ctx: DocCtx, no: string, subject: string, ruleStyle: 'solid' | 'dashed', dateText: string): Block[] {
  return [
    cols([3, 13], [[garuda(1.5)], [space(14), center([b('บันทึกข้อความ', { size: 20 })])]], { v: 'bottom' }),
    p([b('ส่วนราชการ'), `  ${ctx.c.schoolName} สังกัด ${ctx.c.affiliationShort}`]),
    cols([9.5, 7], [[p([b('ที่'), ` ${no}`])], [p([b('วันที่'), ` ${dateText}`])]]),
    p([b('เรื่อง'), `   ${subject}`]),
    rule(ruleStyle),
    p([b('เรียน'), `  ผู้อำนวยการ${ctx.c.schoolName}`]),
  ];
}

// ---------------------------------------------------------------------------
// (31) ใบตรวจรับพัสดุ — แสดงร้านค้าแต่ละรายการ
// ---------------------------------------------------------------------------

function doc31(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, s } = ctx;
  const payer = payerOf(ctx);
  const items = rec.items;
  const rows: CellDef[][] = [
    ['ลำดับ', 'รายการพัสดุ', 'จำนวนหน่วย', 'ราคาต่อหน่วย\n(บาท)', 'จำนวนเงิน\n(บาท)', 'ร้านค้า'].map((t) => ({ content: t, b: true, align: 'center' as const, v: 'center' as const })),
  ];
  items.forEach((it, i) => {
    const row: CellDef[] = [
      { content: String(i + 1), align: 'center', v: 'center' },
      { content: it.description, v: 'center' },
      { content: `${it.quantity.toLocaleString('en-US')} ${it.unit}`, align: 'center', v: 'center' },
      { content: ms(it.unitPrice), align: 'center', v: 'center' },
      { content: ms(lineTotal(it)), align: 'center', v: 'center' },
    ];
    // ผสานช่องร้านค้าเมื่อรายการติดกันซื้อร้านเดียวกัน
    const shop = (it.shop ?? '').trim();
    const prev = i > 0 ? (items[i - 1].shop ?? '').trim() : null;
    if (i === 0 || shop !== prev || !shop) {
      let span = 1;
      while (shop && i + span < items.length && (items[i + span].shop ?? '').trim() === shop) span++;
      row.push({ content: shop, align: 'center', v: 'center', rowSpan: span > 1 ? span : undefined });
    }
    rows.push(row);
  });
  if (rec.vatMode !== 'NONE') {
    rows.push([
      { content: rec.vatMode === 'INCLUDED' ? 'ราคาสินค้า' : 'รวมเป็นเงิน', span: 5, align: 'right' },
      { content: `${ms(s.subtotal)} บาท`, align: 'center' },
    ]);
    rows.push([
      { content: 'ภาษีมูลค่าเพิ่ม 7%', span: 5, align: 'right' },
      { content: `${ms(s.vat)} บาท`, align: 'center' },
    ]);
  }
  rows.push([
    { content: 'รวม', span: 2, align: 'center', b: true },
    { content: `${n(ctx)} รายการ`, span: 3, align: 'center', b: true },
    { content: `${ms(s.grandTotal)} บาท`, align: 'center', b: true },
  ]);
  const signers: Block[] = [];
  ctx.committee.forEach((m) => signers.push(space(24), ...sig({ name: or(m.name), suffix: ` ${m.role}`, left: 4, dots: 56 })));
  const inspDate = dt(rec.inspectionDate || rec.deliveryDate, DATE);
  const repDate = dt(rec.reportDate, DATE);
  return [
    {
      blocks: [
        {
          kind: 'table',
          widths: [5.2],
          total: 5.2,
          alignRight: true,
          size: 14,
          rows: [[{ content: [p([b(cf.schoolName)]), p([b('เลขที่รับ'), ` ร............../${rec.docYear || rec.academicYear}`]), p([b('วันที่'), ` ${dt(rec.inspectionDate || rec.deliveryDate, '.........................................')}`]), p([b('เวลา'), '...........................................'])] }]],
        },
        center([b('ใบตรวจรับพัสดุ', { size: 22 })]),
        p(`เขียนที่ ${cf.schoolName}`, { left: 10 }),
        p(`วันที่ ${inspDate}`, { left: 10 }),
        space(6),
        para(
          `ตามที่${cf.schoolName} ได้จัดซื้อพัสดุ เพื่อใช้ในการดำเนิน${work(ctx)} ตามรายงานขอซื้อพัสดุ ลงวันที่ ${repDate} ` +
            `รวม ${n(ctx)} รายการ เป็นเงินทั้งสิ้น ${ms(s.grandTotal)} บาท (${toThaiBahtText(s.grandTotal)}) นั้น`,
        ),
        para(
          `บัดนี้ ${inspector(ctx)} ได้ทำการตรวจรับพัสดุตามรายการที่จัดซื้อดังกล่าว ซึ่งได้จัดซื้อจากร้านค้าต่าง ๆ ` +
            'ตามหลักฐานใบเสร็จรับเงินแนบหางท้ายนี้ เรียบร้อยแล้ว ดังมีรายการต่อไปนี้',
          { after: 6 },
        ),
        { kind: 'table', widths: [1.4, 0, 2.6, 2.4, 2.4, 4.0], total: 16.5, size: rec.items.length > 14 ? 13 : TABLE_SIZE, headerRows: 1, rows },
        space(8),
        para(
          `${inspector(ctx)} ได้ตรวจรับพัสดุ ณ ${cf.schoolName} เมื่อวันที่ ${dt(rec.inspectionDate, DATE)} แล้ว ` +
            'ปรากฏว่า พัสดุมีปริมาณและคุณภาพถูกต้องครบถ้วนตามรายงานขอซื้อวัสดุทุกประการ',
        ),
        para(
          `จึงได้ลงลายมือชื่อไว้เป็นหลักฐาน และขอเสนอรายงานต่อผู้อำนวยการ${cf.schoolName} ` +
            `เพื่อโปรดทราบและอนุมัติเบิกจ่ายเงินคืนให้แก่ ${payer.name} ต่อไป`,
        ),
        ...signers,
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (32) รายงานผลการตรวจรับและขออนุมัติเบิกจ่ายเงิน (.2)
// ---------------------------------------------------------------------------

function doc32(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, s } = ctx;
  const payer = payerOf(ctx);
  const dotSig = (name: string, position?: string): Block[] => sig({ name, position, dots: 38, date: '' });
  return [
    {
      blocks: [
        ...memoHead(ctx, memoNo(ctx, 2), 'รายงานผลการตรวจรับและขออนุมัติเบิกจ่ายเงิน', 'dashed', dt(rec.paymentDate || rec.inspectionDate, DATE)),
        para(
          `ตามที่ ${cf.schoolName} ได้อนุมัติรายงานขอซื้อพัสดุเพื่อใช้ในการจัด${ctx.r.activityName || work(ctx)} ` +
            `ตามบันทึกข้อความ ${memoNo(ctx, 1)} ลงวันที่ ${dt(rec.reportDate, DATE)} รวม ${n(ctx)} รายการ ในวงเงิน ${ms(s.grandTotal)} บาท ` +
            `(${toThaiBahtText(s.grandTotal)}) และได้แต่งตั้ง${inspector(ctx)} นั้น`,
        ),
        para(
          `บัดนี้ ${inspector(ctx)} ได้ทำการตรวจรับพัสดุดังกล่าว ทั้ง ${n(ctx)} รายการ เรียบร้อยแล้ว เมื่อวันที่ ${dt(rec.inspectionDate, DATE)} ` +
            'ปรากฏว่าพัสดุมีปริมาณและคุณภาพถูกต้อง ครบถ้วนตามรายงานขอซื้อวัสดุทุกประการ โดยเป็นการจัดซื้อจากร้านค้าต่าง ๆ ' +
            `ตามหลักฐานใบเสร็จรับเงินที่แนบมาพร้อมนี้ และ ${payer.name} ได้สำรองจ่ายเงินไปก่อนเรียบร้อยแล้ว`,
        ),
        para(`เพื่อให้การบริหารงานพัสดุและการเบิกจ่ายเงินของ${cf.schoolName} เป็นไปด้วยความถูกต้อง เรียบร้อย จึงขอเสนอดำเนินการ ดังนี้`),
        p(`1. โปรดทราบผลการตรวจรับพัสดุทั้ง ${n(ctx)} รายการ`, { left: 2.5 }),
        para(
          `2. โปรดอนุมัติเบิกจ่ายเงินงบประมาณ จำนวน ${ms(s.grandTotal)} บาท (${toThaiBahtText(s.grandTotal)}) ` +
            `เพื่อจ่ายชดเชยคืนให้แก่ ${payer.name} ${payer.position}ผู้สำรองจ่ายเงิน`,
        ),
        p('จึงเรียนมาเพื่อโปรดทราบและพิจารณาอนุมัติ', { left: 2.5 }),
        space(20),
        center(`(ลงชื่อ)........................................................ เจ้าหน้าที่`),
        center(`(${cf.officer.name})`),
        center(`ตำแหน่ง ${cf.officer.position}`),
        space(10),
        p([b('ความเห็นของเจ้าหน้าที่การเงิน')]),
        p('ได้ตรวจสอบเอกสารการเบิกจ่ายเงินเรียบร้อยแล้ว มีหลักฐานถูกต้อง ครบถ้วน เห็นควรอนุมัติจ่ายเงินได้'),
        space(14),
        ...dotSig(cf.financeOfficer.name, cf.financeOfficer.position),
        p([b('คำสั่ง / การอนุมัติ')]),
        center([box(false), ' ทราบ']),
        center([box(false), ' อนุมัติ']),
        space(14),
        ...dotSig(cf.director.name, cf.director.position),
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (33) ใบสำคัญรับเงิน (จ่ายชดเชยเงินสำรองจ่าย) + สำเนาบัตรประชาชนผู้สำรองจ่าย
// ---------------------------------------------------------------------------

function doc33(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, s } = ctx;
  const payer = payerOf(ctx);
  const rows: CellDef[][] = [
    [
      { content: 'ลำดับ', b: true, align: 'center', v: 'center' },
      { content: 'รายการ', b: true, align: 'center', v: 'center' },
      { content: 'จำนวนเงิน\n(บาท)', b: true, align: 'center', v: 'center' },
    ],
    [
      { content: '1', b: true, align: 'center' },
      {
        content: [
          p([b('จ่ายชดเชยเงินสำรองจ่าย'), ` ค่าจัดซื้อวัสดุ จำนวน ${n(ctx)} รายการ`]),
          p(`เพื่อใช้ในการดำเนิน${work(ctx)}`),
          space(24),
          center(`(ตามรายงานขอซื้อ ${memoNo(ctx, 1)}`),
          center(`ลงวันที่ ${dt(rec.reportDate, DATE)} )`),
        ],
      },
      { content: money(s.grandTotal), align: 'center' },
    ],
    [{ content: '' }, { content: 'รวมเป็นเงินทั้งสิ้น', b: true, align: 'center' }, { content: money(s.grandTotal), b: true, align: 'center' }],
  ];
  return [
    {
      blocks: [
        center([b('ใบสำคัญรับเงิน')]),
        center(`เขียนที่ ${cf.schoolName}`),
        center(`วันที่ ${dt(rec.paymentDate, DATE)}`),
        center(`ข้าพเจ้า ${payer.name}${payer.address ? ` อยู่บ้านเลขที่ ${payer.address}` : ' อยู่บ้านเลขที่..................................................'}`),
        center(`ได้รับเงินจาก ${cf.schoolName} ดังรายการต่อไปนี้`),
        { kind: 'table', widths: [2.0, 0, 3.0], total: 16.5, size: 15, rows },
        space(12),
        center(['จำนวนเงิน (ตัวอักษร): ', b(`(${toThaiBahtText(s.grandTotal)})`)]),
        space(16),
        ...sig({ name: payer.name, suffix: 'ผู้รับเงิน', dots: 50 }),
        space(14),
        ...sig({ name: cf.financeOfficer.name, position: cf.financeOfficer.position, suffix: 'ผู้จ่ายเงิน', dots: 50 }),
      ],
    },
    {
      blocks: [
        space(20),
        rec.idCardImage
          ? { kind: 'img', src: rec.idCardImage, widthCm: 9.5, heightCm: 7, align: 'center' }
          : { kind: 'placeholder', text: 'สำเนาบัตรประจำตัวประชาชน/บัตรข้าราชการ ผู้สำรองจ่าย พร้อมรับรองสำเนา', widthCm: 9, heightCm: 5.7, align: 'center' },
        center('สำเนาถูกต้อง', { before: 10 }),
        center(`(${payer.name})`),
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (35) ใบรับรองแทนใบเสร็จรับเงิน (แบบ บก.111)
// ---------------------------------------------------------------------------

function doc35(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf } = ctx;
  const payer = payerOf(ctx);
  const flagged = rec.items.filter((i) => i.noReceipt);
  const list = flagged.length ? flagged : rec.items;
  const summary = summarizeItems(list, rec.vatMode);
  const total = summary.grandTotal;
  const hasVatRow = rec.vatMode === 'EXCLUDED' && summary.vat > 0;
  const spanRows = list.length + 1 + (hasVatRow ? 1 : 0);
  const certDate = dt(rec.deliveryDate || rec.paymentDate || rec.inspectionDate, '');
  const rows: CellDef[][] = [
    ['วัน  เดือน  ปี', 'รายละเอียดรายจ่าย', 'จำนวนเงิน', 'หมายเหตุ'].map((t) => ({ content: t, b: true, align: 'center' as const, v: 'center' as const })),
    [
      { content: certDate, rowSpan: spanRows, align: 'center', v: 'top' },
      { content: `ค่าจัดซื้อวัสดุ จำนวน ${list.length} รายการ`, b: true },
      { content: ms(rec.vatMode === 'INCLUDED' ? summary.itemsTotal : summary.subtotal), b: true, align: 'center' },
      { content: '', rowSpan: spanRows },
    ],
    ...list.map((it) => [
      { content: it.description, noBorder: ['top', 'bottom'] as Array<'top' | 'bottom'> },
      { content: ms(lineTotal(it)), align: 'center' as const, noBorder: ['top', 'bottom'] as Array<'top' | 'bottom'> },
    ]),
    ...(hasVatRow
      ? [
          [
            { content: 'ภาษีมูลค่าเพิ่ม 7%', noBorder: ['top', 'bottom'] as Array<'top' | 'bottom'> },
            { content: ms(summary.vat), align: 'center' as const, noBorder: ['top', 'bottom'] as Array<'top' | 'bottom'> },
          ],
        ]
      : []),
    [{ content: 'รวมเป็นเงิน', span: 2, align: 'right', b: true }, { content: ms(total), b: true, align: 'center' }, { content: '' }],
  ];
  return [
    {
      blocks: [
        p([b('แบบ  บก  111')], { align: 'right' }),
        center([b('ใบรับรองแทนใบเสร็จรับเงิน')]),
        space(6),
        center([b(`ส่วนราชการ ${cf.schoolName}`)]),
        space(8),
        { kind: 'table', widths: [3.0, 0, 2.6, 2.4], total: 17, indent: -0.3, size: 15, headerRows: 1, rows },
        space(14),
        p(`รวมทั้งสิ้น  (ตัวอักษร) ${toThaiBahtText(total)}`, { left: 2.5 }),
        space(8),
        para(
          `ข้าพเจ้า ${payer.name} ตำแหน่ง ${payer.position} ${cf.schoolName} ขอรับรองว่ารายจ่ายข้างต้นนี้ ` +
            'ไม่อาจเรียกใบเสร็จรับเงินจากผู้รับได้ และข้าพเจ้าได้จ่ายไปในงานของราชการโดยแท้',
        ),
        space(30),
        ...sig({ name: payer.name, dots: 50, date: dt(rec.paymentDate || rec.inspectionDate, '...............................................................'), left: 6 }),
      ],
    },
  ];
}

export const ADVANCE_BUILDERS = { doc31, doc32, doc33, doc35 };

// ============================================================================
// แบบฟอร์มชุดเบิกจัดซื้อจัดจ้าง — ตามแบบฟอร์มจริงของโรงเรียนบ้านคลองมดแดง ปี 2569
// (ชุดเบิกจัดซื้อวัสดุ / ชุดเบิกจ้างเหมา / บันทึกขออนุญาตดำเนินกิจกรรม)
// ใช้ร่วมกันทั้งหน้าพิมพ์และไฟล์ Word
// ============================================================================

import { type BudgetSource, type Person, type ProcurementTerms, docYearOf, isBuyType } from '../types/procurement.ts';
import { DOTS, type DocCtx, baht, committeeTitle, dt, memoNo, money, or, qtyPhrase, vendorSigner, workName } from '../utils/docContext.ts';
import {
  formatDocNumber,
  formatMoneyShort,
  formatThaiDateWithEra,
  lineTotal,
  splitBahtSatang,
  toThaiBahtText,
  toThaiDigits,
} from '../utils/thaiFormatters.ts';
import {
  type Block,
  type CellDef,
  type DocPage,
  TABLE_SIZE,
  type TableBlock,
  b,
  box,
  center,
  cols,
  garuda,
  grid,
  p,
  para,
  r,
  rule,
  sig,
  space,
} from './model.ts';
import { REPORT_BUILDERS } from './reportForms.ts';
import { ADVANCE_BUILDERS } from './advanceForms.ts';

// ---------------------------------------------------------------------------
// ตัวช่วย
// ---------------------------------------------------------------------------

const ms = formatMoneyShort;

/** ช่อง บาท | สต. */
function mc(n: number, o: Partial<CellDef> = {}): CellDef[] {
  const [bt, st] = splitBahtSatang(n);
  return [
    { content: bt, align: 'right', v: 'center', ...o },
    { content: st, align: 'center', v: 'center', ...o },
  ];
}

const h = (content: string, o: Partial<CellDef> = {}): CellDef => ({ content, align: 'center', v: 'center', b: true, ...o });
const c = (content: string, o: Partial<CellDef> = {}): CellDef => ({ content, v: 'center', ...o });

function signer(ctx: DocCtx): Person {
  return vendorSigner(ctx.v);
}

function vendorName(ctx: DocCtx): string {
  return ctx.v?.name ?? DOTS;
}

function orderNo(ctx: DocCtx): string {
  return or(ctx.r.orderNo, `........../${docYearOf(ctx.r)}`);
}

/** เลขที่หนังสือแบบไม่มีปี (ใช้ในหัวแนบท้าย) */
function memoNoShort(ctx: DocCtx, run: number): string {
  const base = ctx.r.procurementMemoNo.trim();
  return `${ctx.c.docPrefix}/${base ? `${base}.${run}` : '..........'}`;
}

function inspectorWord(t: ProcurementTerms): string {
  return `ผู้ตรวจรับ${t.goods}`;
}

/** หัวบันทึกข้อความ (ครุฑมุมซ้าย ชื่อเอกสารบรรทัดถัดไป) */
function memoHeader(
  ctx: DocCtx,
  o: { no: string; date: string; subject: string; subjectBold?: boolean; to: string; rule?: 'solid' | 'dashed' },
): Block[] {
  const blocks: Block[] = [
    garuda(1.5),
    center([b('บันทึกข้อความ', { size: 20 })]),
    p([b('ส่วนราชการ'), `  ${ctx.c.schoolName} สังกัด ${ctx.c.affiliationShort}`]),
    cols([8.6, 7.4], [[p([b('ที่'), `  ${o.no}`])], [p([b('วันที่'), `  ${o.date}`])]]),
    p([b('เรื่อง'), o.subjectBold ? b(`  ${o.subject}`) : `  ${o.subject}`]),
  ];
  if (o.rule) blocks.push(rule(o.rule));
  blocks.push(p([b('เรียน'), `  ${o.to}`]));
  return blocks;
}

function stampBox(ctx: DocCtx, withDept = false): TableBlock {
  return {
    kind: 'table',
    widths: [5.2],
    total: 5.2,
    alignRight: true,
    size: 14,
    rows: [
      [
        {
          content: [
            p([b(ctx.c.schoolName)]),
            p(`เลขที่รับ ร............../${docYearOf(ctx.r)}`),
            p('วันที่ ..............................................'),
            p(withDept ? 'เวลา ............... ฝ่าย ...................' : 'เวลา ................................................'),
          ],
        },
      ],
    ],
  };
}

/** ตารางรายละเอียดพัสดุ (แนบท้ายรายงานขอซื้อ / แนบท้ายใบสั่ง) */
function marketTable(ctx: DocCtx): TableBlock {
  const { r: rec, t, s } = ctx;
  const rows: CellDef[][] = [
    [
      h('ลำ\nดับ\nที่', { rowSpan: 2 }),
      h(`รายละเอียดของพัสดุที่จะ${t.shortVerb}`, { rowSpan: 2 }),
      h('จำนวน\nหน่วย', { rowSpan: 2 }),
      { content: '[   ]ราคามาตรฐาน\n[ / ]ราคาที่ได้มาจากการ\nสืบจากท้องตลาด (หน่วยละ )', span: 2, rowSpan: 2, v: 'center' },
      h(`จำนวนและวงเงินที่ขอ${t.shortVerb}ครั้งนี้`, { span: 4 }),
    ],
    [h('หน่วยละ', { span: 2, b: false }), h('จำนวนเงิน', { span: 2, b: false })],
  ];
  rec.items.forEach((it, i) => {
    rows.push([
      c(String(i + 1), { align: 'center' }),
      c(it.description),
      c(`${it.quantity.toLocaleString('en-US')} ${it.unit}`, { align: 'center' }),
      ...mc(it.marketPrice ?? it.unitPrice),
      ...mc(it.unitPrice),
      ...mc(lineTotal(it)),
    ]);
  });
  if (rec.vatMode !== 'NONE') {
    rows.push([c(rec.vatMode === 'INCLUDED' ? 'ราคาสินค้า' : 'รวมเป็นเงิน', { span: 7, align: 'right' }), ...mc(s.subtotal)]);
    rows.push([c('ภาษีมูลค่าเพิ่ม 7%', { span: 7, align: 'right' }), ...mc(s.vat)]);
  }
  rows.push([c(`รวมเป็นเงินทั้งสิ้น (${toThaiBahtText(s.grandTotal)})`, { span: 7, align: 'right', b: true }), ...mc(s.grandTotal, { b: true })]);
  return { kind: 'table', widths: [0.9, 0, 1.6, 2.2, 0.8, 1.8, 0.8, 1.8, 0.8], total: 18, indent: -1, size: TABLE_SIZE, headerRows: 2, rows };
}

const posWithSchool = (pos: string, schoolName: string): string =>
  pos.includes('โรงเรียน') ? pos : `${pos}${schoolName}`;

function officerStack(ctx: DocCtx): Block[] {
  if (ctx.r.items.length <= 12) {
    // แบบฟอร์ม: เจ้าหน้าที่ อยู่บน หัวหน้าเจ้าหน้าที่ อยู่ล่าง
    return [
      space(40),
      ...sig({ name: ctx.c.officer.name, suffix: 'เจ้าหน้าที่', dots: 50, date: dt(ctx.r.reportDate, ''), left: 3 }),
      space(40),
      ...sig({ name: ctx.c.headOfficer.name, suffix: 'หัวหน้าเจ้าหน้าที่', dots: 50, date: dt(ctx.r.reportDate, ''), left: 3 }),
    ];
  }
  return [
    space(16),
    cols([8.25, 8.25], [
      sig({ name: ctx.c.officer.name, suffix: 'เจ้าหน้าที่', dots: 45 }),
      sig({ name: ctx.c.headOfficer.name, suffix: 'หัวหน้าเจ้าหน้าที่', dots: 45 }),
    ]),
  ];
}

const SOURCE_SHORT: Record<BudgetSource, string> = {
  SUBSIDY: 'เงินอุดหนุน ฯ',
  ACTIVITY: 'เงินกิจกรรมพัฒนาฯ',
  SUPPORT: 'เงินสนับสนุนฯ',
  INCOME: 'เงินรายได้',
  OTHER: 'เงินอื่น ๆ',
};

// ---------------------------------------------------------------------------
// (1) บันทึกข้อความขออนุญาตดำเนินกิจกรรม — 3 หน้า
// ---------------------------------------------------------------------------

function doc1(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, p: pj, s, b: bal } = ctx;
  const year = rec.academicYear;
  const attachments: Array<[boolean, string]> = [
    [rec.attachCommand, `คำสั่ง${cf.schoolName} ที่ ${or(rec.attachCommandNo?.trim() || rec.commandNo, '........../' + docYearOf(rec))}`],
    [rec.attachProjectCopy, `สำเนาโครงการ/กิจกรรมฯ ปีการศึกษา พ.ศ. .....${year}......`],
    [rec.attachEstimate, 'รายละเอียดประมาณการขอเบิก'],
    [rec.attachQuotation, 'ใบเสนอราคา'],
    [rec.attachOther, 'เอกสารหลักฐานอื่น ๆ'],
  ];
  const approvalCol = (person: Person): Block[] => [
    p([b('เรียน'), ' ผู้อำนวยการโรงเรียน']),
    p('..........- เห็นชอบดำเนินการและอนุญาต...............'),
    p('.'.repeat(68)),
    space(20),
    ...sig({ prefix: '', dots: 44, name: or(person.name), position: person.position, date: dt(rec.requestDate, '') }),
  ];
  const owner: Person = { name: pj?.owner || rec.requester.name, position: 'ผู้รับผิดชอบโครงการ' };

  const page1: Block[] = [
    cols([10.8, 5.2], [[space(10), garuda(1.5)], [stampBox(ctx, true)]]),
    center([b('บันทึกข้อความ', { size: 20 })]),
    p([b('ส่วนราชการ'), `  ${cf.schoolName} ${cf.affiliationFull}`]),
    cols([9.6, 6.4], [
      [p([b('ที่'), '  ', r(formatDocNumber(cf.docPrefix, rec.requestMemoNo, null, docYearOf(rec)), { u: 'dotted' })])],
      [p([b('วันที่'), '  ', r(dt(rec.requestDate), { u: 'dotted' })])],
    ]),
    p([b('เรื่อง'), `   ขออนุญาตดำเนินกิจกรรมตามแผนปฏิบัติการ ประจำปีการศึกษา พ.ศ. ${year} ${pj?.name ?? DOTS} ${rec.activityName}`]),
    rule('dotted'),
    p([b('เรียน'), `  ผู้อำนวยการ${cf.schoolName}`]),
    {
      kind: 'table',
      widths: [3.0, 9.4, 3.6],
      borders: 'none',
      rows: attachments.map(([checked, label], i) => [
        { content: [p(i === 0 ? [b('สิ่งที่ส่งมาด้วย')] : [''])] },
        { content: [p(`${i + 1}. ${label}`)] },
        { content: [p([box(checked), ' มี    ', box(!checked), ' ไม่มี'])] },
      ]),
    },
    para(
      `ด้วย ข้าพเจ้า${or(rec.requester.name)}  ขออนุญาตดำเนินการ${pj?.name ?? DOTS} ${rec.activityName} ` +
        `และได้รับการจัดสรรงบประมาณ ประเภท..${pj ? SOURCE_SHORT[pj.budgetSource] : DOTS} จำนวนเงิน ......${pj ? ms(pj.allocated) : '..........'}..... บาท ` +
        `(${pj ? toThaiBahtText(pj.allocated) : '..........'}) โดยจะขอใช้ครั้งนี้ จำนวน ${ms(s.grandTotal)} บาท (${toThaiBahtText(s.grandTotal)}) ` +
        `ซึ่งจะดำเนินการภายในวันที่ ${dt(rec.activityDate)} สถานที่จัดกิจกรรม/โครงการ${(pj?.name ?? '').replace(/^โครงการ\s*/, '')} ${rec.activityName} ณ ${or(rec.location)}`,
    ),
    p(`โดยขออนุญาตเสนอแต่งตั้ง${ctx.committee.length > 1 ? 'คณะกรรมการตรวจรับ' : 'ผู้ตรวจรับ'} ดังนี้`),
    grid(
      [1.2, 5.4, 9.4],
      ctx.committee.map((m, i) => ['', `${i + 1}. ${or(m.name)}`, `ตำแหน่ง ${posWithSchool(m.position, cf.schoolName)}`]),
    ),
    space(10),
    p('จึงเรียนมาเพื่อโปรดพิจารณา เห็นชอบดำเนินการและอนุญาต', { left: 2.5 }),
    space(12),
    ...sig({ name: or(rec.requester.name), suffix: ' ผู้รับผิดชอบกิจกรรม', date: dt(rec.requestDate), left: 5.5, dots: 50 }),
    space(12),
    cols([8, 8], [approvalCol(owner), approvalCol(rec.groupHead)]),
    p('/เรียน...', { align: 'right' }),
  ];

  const amount = (label: string, v: number | undefined) =>
    p([label, r(v === undefined ? '..............................' : `....${money(v)}....`), 'บาท']);
  const planCol: Block[] = [
    p([b('ความเห็นหัวหน้างานแผนงาน')]),
    p('- ตรวจสอบแล้ว'),
    amount('มีงบประมาณ', bal?.allocated),
    // ยังไม่มียอดใช้ไป → เว้นให้หัวหน้างานแผนงานเขียนเอง (ตามที่แก้ในชุดจริง)
    amount('ใช้ไป', bal?.used ? bal.used : undefined),
    amount('คงเหลือ', bal?.used ? bal.available : undefined),
    amount('ขอใช้ครั้งนี้', bal?.requested),
    amount('คงเหลือ', bal?.remaining),
    space(24),
    ...sig({ prefix: '', dots: 40, name: cf.planHead.name, position: cf.planHead.position, date: dt(rec.requestDate, '') }),
  ];
  const officerCol: Block[] = [
    p([b('ความเห็นเจ้าหน้าที่พัสดุ')]),
    p('- ตรวจสอบรายการขอเบิก เพื่อจัดซื้อจัดจ้างแล้ว'),
    p([box(false), ' เห็นสมควรให้จัดซื้อ/จัดจ้าง'], { left: 0.8 }),
    p([box(false), ' ไม่สมควรให้จัดซื้อ/จัดจ้างเพราะ'], { left: 0.8 }),
    p('.'.repeat(58)),
    p(''),
    space(24),
    ...sig({ prefix: '', dots: 40, name: cf.officer.name, position: cf.officer.position, date: dt(rec.requestDate, '') }),
  ];
  const sources = Object.keys(SOURCE_SHORT) as BudgetSource[];
  const page2: Block[] = [
    center('-2-'),
    p([b('เรียน'), '  ผู้อำนวยการโรงเรียน']),
    p('- เพื่อโปรดพิจารณา'),
    space(10),
    cols([3.0, 13.5], [
      [p([b('ได้ตรวจสอบแล้ว')])],
      [
        p(`1. โครงการ/กิจกรรม แผนปฏิบัติการปีการศึกษา พ.ศ. .....${year}......`),
        cols([6.7, 6.7], [[p([box(!!pj), ' มีโครงการ/กิจกรรม'])], [p([box(!pj), ' ไม่มีโครงการ/กิจกรรม'])]]),
        p([box(false), ' อื่น ๆ']),
        p('2. งบประมาณ ประเภทเงิน'),
        p(sources.flatMap((src) => [box(pj?.budgetSource === src), ` ${SOURCE_SHORT[src]} `])),
      ],
    ]),
    space(8),
    cols([8.25, 8.25], [planCol, officerCol]),
  ];
  if (cf.showDeputy && cf.deputyDirector?.name?.trim()) {
    page2.push(
      space(16),
      p([b('ความเห็นรองผู้อำนวยการโรงเรียน')]),
      p('.'.repeat(118)),
      p('.'.repeat(118)),
      space(20),
      center('.'.repeat(44), { left: 6 }),
      center(`(${cf.deputyDirector.name})`, { left: 6 }),
      center(`ตำแหน่ง ${cf.deputyDirector.position}`, { left: 6 }),
    );
  }
  page2.push(
    space(10),
    p([b('ความเห็นผู้อำนวยการโรงเรียน')]),
    p([box(false), '  เห็นชอบดำเนินการ']),
    p([box(false), '  อนุญาต']),
    p([box(false), `  ไม่อนุญาตเพราะ${'.'.repeat(96)}`]),
    space(20),
    center('.'.repeat(44), { left: 6 }),
    center(`(${cf.director.name})`, { left: 6 }),
    center(`ตำแหน่ง ${cf.director.position}`, { left: 6 }),
  );

  // หน้า 3 — ตารางรายการขอเบิก (แนวนอน) ใช้เครื่องหมาย ✓
  const cats = ['MATERIAL', 'SERVICE', 'COMPENSATION', 'UTILITY'] as const;
  const catLabel: Record<(typeof cats)[number], string> = {
    MATERIAL: 'ค่าวัสดุ',
    SERVICE: 'ค่าใช้สอย',
    COMPENSATION: 'ค่าตอบแทน',
    UTILITY: 'ค่าสาธารณูปโภค',
  };
  const srcLabel: Record<BudgetSource, string> = {
    SUBSIDY: 'เงินอุดหนุนรายหัว',
    ACTIVITY: 'เงินกิจกรรมพัฒนาฯ',
    SUPPORT: 'เงินสนับสนุน ฯ',
    INCOME: 'เงินรายได้',
    OTHER: 'เงินอื่น ๆ',
  };
  const source = pj?.budgetSource ?? 'SUBSIDY';
  const tick = (on: boolean): CellDef => ({ content: on ? [p([r('✓', { sym: true })], { align: 'center' })] : '', align: 'center', v: 'center' });
  const rows: CellDef[][] = [
    [
      h('ที่', { rowSpan: 3 }),
      h('รายการ', { rowSpan: 3 }),
      h('จำนวน\n(ระบุหน่วย)', { rowSpan: 3 }),
      h('หน่วยละ\n(บาท)', { rowSpan: 3 }),
      h('หมวดรายจ่าย', { span: 5 }),
      h('แหล่งงบประมาณ', { span: 5, rowSpan: 2 }),
      h('รวมเงิน\n(บาท)', { rowSpan: 3 }),
    ],
    [h('งบดำเนินงาน', { span: 4 }), h('อื่นๆ', { rowSpan: 2, vertical: true, b: false })],
    [
      ...cats.map((k) => h(catLabel[k], { vertical: true, b: false })),
      ...sources.map((k) => h(srcLabel[k], { vertical: true, b: false })),
    ],
  ];
  rec.items.forEach((it, i) => {
    rows.push([
      c(String(i + 1), { align: 'center' }),
      c(it.description),
      c(`${it.quantity.toLocaleString('en-US')} ${it.unit}`, { align: 'center' }),
      c(ms(it.unitPrice), { align: 'center' }),
      ...cats.map((k) => tick(it.category === k)),
      tick(it.category === 'OTHER'),
      ...sources.map((k) => tick(k === source)),
      c(ms(lineTotal(it)), { align: 'right' }),
    ]);
  });
  if (rec.vatMode === 'EXCLUDED' && s.vat > 0) {
    rows.push([
      c(''),
      c('ภาษีมูลค่าเพิ่ม 7%'),
      c(''),
      c(''),
      ...cats.map((k) => tick(k === (rec.items[0]?.category ?? 'MATERIAL'))),
      tick((rec.items[0]?.category ?? 'MATERIAL') === 'OTHER'),
      ...sources.map((k) => tick(k === source)),
      c(ms(s.vat), { align: 'right' }),
    ]);
  }
  for (let i = rows.length - 3; i < 4; i++) rows.push(Array.from({ length: 15 }, () => c('')));
  rows.push([c(`รวม (${toThaiBahtText(s.grandTotal)})`, { span: 14, align: 'right', b: true }), c(ms(s.grandTotal), { align: 'right' })]);
  const page3: Block[] = [
    space(rec.items.length > 12 ? 0 : 10),
    center([b(`รายการขอเบิก โครงการ/กิจกรรม ในแผนปฏิบัติการประจำปีการศึกษา ......${year}......`)]),
    space(rec.items.length > 12 ? 2 : 8),
    {
      kind: 'table',
      widths: [1.0, 0, 2.4, 2.0, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15, 2.4],
      total: 25.5,
      indent: 0.6,
      size: rec.items.length > 12 ? 12.5 : TABLE_SIZE,
      headerRows: 3,
      rowHeights: { 2: rec.items.length > 12 ? 2.9 : 3.3 },
      rows,
    },
    space(rec.items.length > 12 ? 4 : 20),
    ...sig({ name: or(rec.requester.name), suffix: ' ผู้รับผิดชอบกิจกรรม', date: dt(rec.requestDate), left: 15, dots: 50 }),
  ];
  return [{ blocks: page1 }, { blocks: page2 }, { landscape: true, blocks: page3 }];
}

// ---------------------------------------------------------------------------
// (2) รายงานขอซื้อ/ขอจ้าง (.1)
// ---------------------------------------------------------------------------

function doc2(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, p: pj, t, s } = ctx;
  const sv = t.shortVerb;
  const L = 2.5;
  const isBuy = isBuyType(rec.type);
  const isAdv = rec.type === 'ADVANCE_BUY';
  const blocks: Block[] = [
    ...memoHeader(ctx, { no: memoNo(ctx, 1), date: dt(rec.reportDate, ''), subject: isAdv ? 'รายงานขอซื้อพัสดุ' : `รายงานขอ${sv}`, subjectBold: !isAdv, to: `ผู้อำนวยการ${cf.schoolName}` }),
    isAdv
      ? para(
          `ด้วย ${cf.schoolName} มีความประสงค์จะขอสั่งซื้อพัสดุ เพื่อดำเนิน${or(rec.activityName)} ` +
            `ซึ่งได้รับอนุมัติเงินจากแผนปฏิบัติการประจำปี ${rec.academicYear} ${pj?.name ?? DOTS} จำนวน ${pj ? ms(pj.allocated) : DOTS} บาท รายละเอียดดังแนบ`,
        )
      : para(
      `ด้วย ${cf.schoolName} มีความประสงค์จะขอ${workName(ctx)} ${qtyPhrase(ctx)} เพื่อดำเนิน${or(rec.activityName)} ` +
        `ซึ่งได้รับอนุมัติเงินจากแผนปฏิบัติการประจำปีการศึกษา ${rec.academicYear} ${pj?.name ?? DOTS} จำนวน ${pj ? ms(pj.allocated) : DOTS} บาท รายละเอียดดังแนบ`,
    ),
    para(
      `งานพัสดุได้ตรวจสอบแล้วเห็นควร${t.action}ตามเสนอ และเพื่อให้เป็นไปตามพระราชบัญญัติการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 ` +
        'มาตรา 56 วรรคหนึ่ง (2) (ข) และระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 ข้อ 22 ข้อ 79 ข้อ 25 (5) ' +
        'และกฎกระทรวงกำหนดวงเงินการจัดซื้อจัดจ้างพัสดุโดยวิธีเฉพาะเจาะจง วงเงินการจัดซื้อจัดจ้างที่ไม่ทำข้อตกลงเป็นหนังสือ ' +
        `และวงเงินการจัดซื้อจัดจ้างในการแต่งตั้งผู้ตรวจรับพัสดุ พ.ศ. 2560 ข้อ 1 และข้อ 5 จึงขอรายงานขอ${sv} ดังนี้`,
    ),
    p(`1. เหตุผลและความจำเป็นที่ต้อง${sv} คือ ${or(rec.reason)}`, { left: L }),
    ...(isBuy
      ? [
          ...(isAdv
            ? [p('2. รายละเอียดและงานที่จะขอซื้อคือ ตามรายละเอียดดังแนบ', { left: L })]
            : [p(`2. รายละเอียดและงานที่จะ${sv}คือ`, { left: L }), p(`${workName(ctx)} ${qtyPhrase(ctx)}`, { left: L })]),
          p(`3. ราคากลางของทางราชการเป็นเงิน ${ms(s.grandTotal)} บาท`, { left: L }),
          p(`4. วงเงินที่จะขอ${sv}ครั้งนี้ ${ms(s.grandTotal)} บาท (${toThaiBahtText(s.grandTotal)})`, { left: L }),
          p(`5. กำหนดเวลาทำงานแล้วเสร็จภายในวันที่${rec.dueDate ? ` ${dt(rec.dueDate)}` : '....................................................'}`, { left: L }),
        ]
      : [
          para(`2. รายละเอียดของที่จะจ้างคือ ${workName(ctx)} ${qtyPhrase(ctx)}`),
          p(`3. ราคากลางของพัสดุที่จะจ้างเป็นเงิน ${ms(s.grandTotal)} บาท`, { left: L }),
          p(`4. วงเงินที่จะขอจ้างครั้งนี้ จำนวน ${ms(s.grandTotal)} บาท (${toThaiBahtText(s.grandTotal)})`, { left: L }),
          p(`5. กำหนดเวลาที่ต้องการส่งมอบภายใน ......${rec.deliveryDays}...... วัน นับถัดจากวันลงนามในสัญญา`, { left: L }),
        ]),
    para(
      `6. ${sv}โดยวิธีเฉพาะเจาะจง เนื่องจาก การ${isBuyType(rec.type) ? 'จัดซื้อ' : 'จัดจ้าง'}พัสดุที่มีการผลิต จำหน่าย ก่อสร้าง หรือให้บริการทั่วไป ` +
        'และมีวงเงินในการจัดซื้อจัดจ้างครั้งหนึ่งไม่เกิน 500,000 บาท ที่กำหนดในกฎกระทรวง',
    ),
    p('7. หลักเกณฑ์การพิจารณาคัดเลือกข้อเสนอ โดยใช้เกณฑ์ราคา', { left: L }),
    p('8. ข้อเสนออื่น ๆ เห็นควรแต่งตั้งผู้ตรวจรับพัสดุ ตามเสนอ', { left: L }),
    p('จึงเรียนมาเพื่อโปรดพิจารณา', { left: L }),
    p(`1. เห็นชอบในรายงานขอ${sv}ดังกล่าวข้างต้น`, { left: L }),
    p(`2. อนุมัติแต่งตั้งบุคคลดังต่อไปนี้เป็น${committeeTitle(ctx)}`, { left: L }),
    grid(
      [1.0, 4.4, 3.8, 3.3],
      ctx.committee.map((m, i) => [`2.${i + 1}`, or(m.name), `ตำแหน่ง ${m.position}`, m.role]),
      { indent: 3.5 },
    ),
    space(10),
    cols([8, 8], [
      sig({ name: cf.officer.name, suffix: 'เจ้าหน้าที่', date: dt(rec.reportDate, ''), dots: 48 }),
      sig({ name: cf.headOfficer.name, suffix: 'หัวหน้าเจ้าหน้าที่', date: dt(rec.reportDate, ''), dots: 48 }),
    ]),
    space(8),
    p('เห็นชอบ', { left: 5.5 }),
    p('อนุมัติ', { left: 5.5 }),
    ...sig({ name: cf.director.name, position: cf.director.position, date: dt(rec.reportDate, ''), left: 3, dots: 40 }),
  ];
  return [{ blocks }];
}

// ---------------------------------------------------------------------------
// (3) รายละเอียดแนบท้ายรายงานขอซื้อ/ขอจ้าง
// ---------------------------------------------------------------------------

function doc3(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, p: pj, t } = ctx;
  return [
    {
      blocks: [
        space(10),
        center(`รายละเอียดแนบท้ายบันทึกข้อความ ที่ ${memoNoShort(ctx, 1)}  ลงวันที่ ${dt(rec.reportDate, '')}`),
        center(`งาน${t.action} ${qtyPhrase(ctx)} ${pj?.name ?? ''}`),
        center(rec.activityName),
        center(cf.schoolName),
        marketTable(ctx),
        ...officerStack(ctx),
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (4) คำสั่งแต่งตั้งคณะกรรมการตรวจรับ
// ---------------------------------------------------------------------------

function doc4(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, p: pj, t } = ctx;
  const isBuy = isBuyType(rec.type);
  const title = `${ctx.committee.length > 1 ? 'คณะกรรมการ' : ''}ตรวจรับ${isBuy ? 'พัสดุ' : 'งานจ้าง'}`.replace(/^ตรวจ/, 'ผู้ตรวจ');
  const what = isBuy ? 'การจัดซื้อ' : `${rec.type === 'CONTRACT_HIRE' ? 'การจ้างเหมา' : 'การจัดจ้าง'}${rec.title}  ของ${pj?.name ?? 'โครงการ'} ${rec.activityName}`;
  return [
    {
      blocks: [
        space(10),
        garuda(2.8, 'center'),
        center([b(`คำสั่ง ${cf.schoolName}`)]),
        center([b(`ที่ ${or(rec.commandNo, '........../' + docYearOf(rec))}`)]),
        center([b(`เรื่อง  แต่งตั้ง${title}`)]),
        para(
          `ด้วย ${cf.schoolName} มี${what} เพื่อให้เป็นไปตามระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 ` +
            `จึงขอแต่งตั้ง${isBuy ? title : title.replace('งานจ้าง', 'งานจัดจ้าง')} ดังนี้`,
          { first: 1.5 },
        ),
        p([b(`${title} ${pj?.name ?? ''}${isBuy ? '' : ` ${rec.activityName}`}`)], { left: 2.5 }),
        grid(
          [0.8, 4.4, 5.4, 3.4],
          ctx.committee.map((m, i) => [
            `${toThaiDigits(i + 1)}.`,
            or(m.name),
            posWithSchool(m.position, cf.schoolName),
            ctx.committee.length > 1 && i === 0 ? 'ประธานกรรมการฯ' : m.role,
          ]),
          { indent: 2 },
        ),
        p([b('อำนาจและหน้าที่')], { left: 2.5 }),
        p(`ทำการตรวจรับ${t.goods === 'พัสดุ' ? 'พัสดุ' : 'งานจ้าง'}ให้เป็นไปตามเงื่อนไขของสัญญาหรือข้อตกลงนั้น`, { left: 4 }),
        space(14),
        center(`สั่ง ณ วันที่ ${formatThaiDateWithEra(rec.commandDate) || `.................... พ.ศ. ${docYearOf(rec)}`}`),
        space(56),
        center(`(${cf.director.name})`, { left: 2 }),
        center(`ตำแหน่ง ${cf.director.position}`, { left: 2 }),
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (5) ใบเสนอราคา
// ---------------------------------------------------------------------------

function quoteTable(ctx: DocCtx): TableBlock {
  const { r: rec, s } = ctx;
  const rows: CellDef[][] = [
    [
      h('ลำดับ\nที่', { rowSpan: 2, shade: true }),
      h('จำนวน\nหน่วย', { rowSpan: 2, shade: true }),
      h('รายการ', { rowSpan: 2, shade: true }),
      h('ราคาต่อหน่วย', { rowSpan: 2, shade: true }),
      h('จำนวนเงิน', { span: 2, shade: true }),
    ],
    [h('บาท', { shade: true }), h('ส.ต.', { shade: true })],
  ];
  rec.items.forEach((it, i) => {
    rows.push([
      c(String(i + 1), { align: 'center' }),
      c(`${it.quantity.toLocaleString('en-US')} ${it.unit}`, { align: 'center' }),
      c(it.description),
      c(money(it.unitPrice), { align: 'center' }),
      ...mc(lineTotal(it)),
    ]);
  });
  if (rec.vatMode !== 'NONE') {
    rows.push([c(rec.vatMode === 'INCLUDED' ? 'ราคาสินค้า' : 'รวมเป็นเงิน', { span: 4, align: 'right' }), ...mc(s.subtotal)]);
    rows.push([c('ภาษีมูลค่าเพิ่ม 7%', { span: 4, align: 'right' }), ...mc(s.vat)]);
    rows.push([c(`รวมเป็นเงินทั้งสิ้น (${toThaiBahtText(s.grandTotal)})`, { span: 4, align: 'right', b: true }), ...mc(s.grandTotal, { b: true })]);
  } else {
    rows.push([c('รวม', { span: 4, align: 'center', shade: true }), ...mc(s.grandTotal, { shade: true })]);
  }
  return { kind: 'table', widths: [1.3, 1.9, 0, 2.4, 1.9, 1.0], total: 17.5, indent: -0.5, size: rec.items.length > 15 ? 13 : TABLE_SIZE, headerRows: 2, rows };
}

function doc5(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, v, s } = ctx;
  const sg = signer(ctx);
  const isPerson = v?.kind === 'PERSON';
  const tail: Block[] = [
    space(6),
    p(`รวมเป็นเงินทั้งสิ้น        ${ms(s.grandTotal)}  บาท ( - ${toThaiBahtText(s.grandTotal)} - )`, { left: 1.5 }),
    p(['กำหนดส่งของ / กำหนดแล้วเสร็จ ภายใน', r(`    ${rec.deliveryDays}    `, { u: 'dotted' }), 'วัน  กำหนดยืนราคาภายใน', r(`   ${rec.priceValidDays}   `, { u: 'dotted' }), 'วัน']),
  ];

  if (rec.quotationForm === 'STANDARD') {
    // แบบเสนอราคา (ข้อ 1–4) ตามชุดเบิกจัดจ้างของโรงเรียน
    const qRows: CellDef[][] = [
      [h('ลำดับที่'), h('รายการ'), h('จำนวน'), h('หน่วยละ'), h('จำนวนเงิน'), h('หมายเหตุ')],
      ...rec.items.map((it, i) => [
        c(String(i + 1), { align: 'center', v: 'top' }),
        c(it.description, { v: 'top' }),
        c(`${it.quantity.toLocaleString('en-US')} ${it.unit}`, { align: 'center', v: 'top' }),
        c(ms(it.unitPrice), { align: 'right', v: 'top' }),
        c(ms(lineTotal(it)), { align: 'right', v: 'top' }),
        c(''),
      ]),
      [
        { content: `(${toThaiBahtText(s.grandTotal)})`, span: 3, rowSpan: 3, align: 'center', v: 'bottom', b: true },
        c('รวมเป็นเงิน', { align: 'center', b: true }),
        c(ms(s.subtotal), { align: 'right' }),
        c(''),
      ],
      [c('ภาษีมูลค่าเพิ่ม', { align: 'center', b: true }), c(s.vat ? ms(s.vat) : '-', { align: 'right' }), c('')],
      [c('จำนวนเงินทั้งสิ้น', { align: 'center', b: true }), c(ms(s.grandTotal), { align: 'right' }), c('')],
    ];
    const contact = [v?.phone, v?.mobile].filter(Boolean).join(', ');
    return [
      {
        blocks: [
          space(10),
          center([b('ใบเสนอราคา', { size: 18 })]),
          space(10),
          p(`เรียน  ผู้อำนวยการ${cf.schoolName}`),
          space(8),
          p(
            `1. ข้าพเจ้า ${vendorName(ctx)} (ชื่อ${ctx.t.party}) ${isPerson ? 'อยู่บ้านเลขที่' : 'ตั้งอยู่เลขที่'} ${or(v?.address)} ` +
              `โทรศัพท์ ${or(contact, '-')}   เลขประจำตัวผู้เสียภาษี ${or(v?.taxId, '-')} ` +
              'ข้าพเจ้าเป็นผู้มีคุณสมบัติครบถ้วนตามที่กำหนด และไม่เป็นผู้ทิ้งงานของทางราชการ',
            { left: 1.8, align: 'justify' },
          ),
          p('2. ข้าพเจ้าขอเสนอพัสดุ รวมทั้งบริการและกำหนดเวลาส่งมอบ ดังต่อไปนี้', { left: 1.8 }),
          { kind: 'table', widths: [1.6, 0, 2.3, 2.3, 2.5, 2.0], total: 16.5, size: 15, headerRows: 1, rows: qRows },
          space(8),
          p('ซึ่งเป็นราคาที่รวมภาษีมูลค่าเพิ่ม รวมทั้งภาษีอากรอื่น และค่าใช้จ่ายทั้งปวงไว้ด้วยแล้ว'),
          p(`3. คำเสนอนี้จะยืนอยู่ในระยะเวลา ${rec.priceValidDays} วัน นับตั้งแต่วันที่ได้ยื่นใบเสนอราคา`, { left: 1.8 }),
          p(`4. กำหนดส่งมอบพัสดุตามรายละเอียดรายการข้างต้น ภายใน ${rec.deliveryDays} วัน นับจากวันลงนามสั่ง${ctx.t.shortVerb}`, { left: 1.8 }),
          space(14),
          p(`เสนอมา ณ วันที่ ${dt(rec.quotationDate)}`, { left: 1.8 }),
          space(30),
          cols([8.5, 8], [
            sig({ name: or(rec.priceNegotiator.name), position: rec.priceNegotiator.position, suffix: 'ผู้ต่อรองราคา/ผู้ตกลงราคา', dots: 40 }),
            sig({ name: sg.name, position: sg.position || undefined, suffix: 'ผู้เสนอราคา', dots: 40 }),
          ]),
        ],
      },
    ];
  }

  return [
    {
      blocks: [
        center([b('ใบเสนอราคา', { size: 20 })]),
        space(4),
        p([b('เขียนที่'), r(` ${cf.schoolName}`, { u: 'dotted' })], { left: 9.5 }),
        p([b('วันที่'), ` ${dt(rec.quotationDate, '')}`], { left: 9.5 }),
        space(8),
        isPerson
          ? p([b(`ข้าพเจ้า   ${v!.name}     อายุ   ${or(v!.age, '....')} ปี สัญชาติ   ${or(v!.nationality, '....')}   เชื้อชาติ  ${or(v!.nationality, '....')}`)], { left: 1.5 })
          : p([b(`ข้าพเจ้า   ${vendorName(ctx)}`)]),
        p([b('ชื่อร้าน / ห้าง / บริษัท / ห้างหุ้นส่วนจำกัด'), b(`   ${v && !isPerson ? v.name : '.......................................................................'}`)]),
        p([
          b(`ทะเบียนการค้าเลขที่   ${or(v?.tradeRegNo, '-')}     เลขประจำตัวผู้เสียภาษีอากร   ${or(v?.taxId, '-')}     ที่อยู่   ${or(v?.address)}`),
        ]),
        p([b(`โทรศัพท์   ${or(v?.phone, '................................')}        โทรศัพท์มือถือ   ${or(v?.mobile, '................................')}`)]),
        p([b(`ขอเสนอราคา   ${workName(ctx)} ${qtyPhrase(ctx)} งบประมาณ ${ms(s.grandTotal)} บาท       ดังต่อไปนี้`)]),
        space(8),
        quoteTable(ctx),
        ...tail,
        space(18),
        cols([8, 8], [
          sig({ name: or(rec.priceNegotiator.name), suffix: 'ผู้ตกลงราคา', dots: 48, align: 'center' }),
          sig({ name: sg.name, suffix: 'ผู้เสนอราคา', dots: 48 }),
        ]),
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (6) รายงานผลการพิจารณาและขออนุมัติซื้อ/จ้าง (.2)
// ---------------------------------------------------------------------------

function doc6(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, p: pj, t, s } = ctx;
  const sv = t.shortVerb;
  const toDirector = rec.reportRecipient === 'DIRECTOR';
  const approver = toDirector ? cf.director : cf.headOfficer;
  const blocks: Block[] = [
    ...memoHeader(ctx, {
      no: memoNo(ctx, 2),
      date: dt(rec.approvalDate, ''),
      subject: `รายงานผลการพิจารณาและขออนุมัติ${sv}`,
      subjectBold: true,
      to: toDirector ? `ผู้อำนวยการ${cf.schoolName}` : 'หัวหน้าเจ้าหน้าที่',
      rule: 'solid',
    }),
    space(6),
    para(
      `ตามที่ผู้อำนวยการ${cf.schoolName} เห็นชอบรายงานขอ${workName(ctx)} ${qtyPhrase(ctx)} ตามงบ${pj?.name ?? DOTS} ${rec.activityName} จำนวน ${baht(s.grandTotal)} ` +
        'ตามระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 ข้อ 24 รายละเอียดดังแนบ',
    ),
    space(6),
    para(
      `ในการนี้เจ้าหน้าที่ได้เจรจาตกลงราคากับ ${vendorName(ctx)} ซึ่งมีอาชีพ${isBuyType(rec.type) ? 'จำหน่ายสินค้า' : 'รับจ้าง'}แล้ว ` +
        `ปรากฏว่าเสนอราคาเป็นเงิน จำนวน ${baht(s.grandTotal)} ดังนั้นเพื่อให้เป็นไปตามระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้าง` +
        `และการบริหารพัสดุภาครัฐ พ.ศ. 2560 ข้อ 79 จึงเห็นควร${isBuyType(rec.type) ? 'จัดซื้อ' : 'จัดจ้าง'}จากผู้เสนอราคารายดังกล่าว`,
    ),
    space(6),
    p('จึงเรียนมาเพื่อโปรดทราบ และพิจารณา', { left: 2.5 }),
    para(
      `1. อนุมัติให้สั่ง${sv}จาก ${vendorName(ctx)} เป็น${t.party} ${isBuyType(rec.type) ? 'และส่งมอบพัสดุ' : 'ทำการส่งมอบงาน'} ตาม${pj?.name ?? 'โครงการ'} ${rec.activityName} จำนวน ${baht(s.grandTotal)} ` +
        `กำหนดเวลาการส่งมอบ วันที่ ${dt(rec.dueDate, '..................................')}`,
    ),
    p(`2. ลงนามใน${t.order} ดังแนบ`, { left: 2.5 }),
    space(40),
  ];
  // แบบฟอร์ม: เจ้าหน้าที่ลงนามเสนอ แล้วผู้อนุมัติ (ผอ. หรือ หัวหน้าเจ้าหน้าที่) ลงนาม "อนุมัติ ลงนามแล้ว"
  blocks.push(...sig({ name: cf.officer.name, suffix: 'เจ้าหน้าที่', left: 6, dots: 48, date: dt(rec.approvalDate, '') }));
  blocks.push(
    space(30),
    p('อนุมัติ', { left: 5.5 }),
    p('ลงนามแล้ว', { left: 5.5 }),
    space(20),
    ...sig({ name: approver.name, position: approver.position, left: 2.5, dots: 48, date: dt(rec.approvalDate, '') }),
  );
  return [{ blocks }];
}

// ---------------------------------------------------------------------------
// (7) ใบสั่งซื้อ/ใบสั่งจ้าง + รายละเอียดแนบท้าย
// ---------------------------------------------------------------------------

function doc7(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, v, t, s } = ctx;
  const sg = signer(ctx);
  const sv = t.shortVerb;
  const summarize = rec.items.length > 5;
  const addrParts = cf.address.split(/\s+(?=อำเภอ)/);
  const rows: CellDef[][] = [
    [h('ลำดับ'), h('รายการ'), h('จำนวน\n(หน่วย)'), h('ราคาต่อหน่วย\n(บาท)'), h('จำนวนเงิน\n(บาท)')],
  ];
  if (summarize) {
    rows.push([
      c('1', { align: 'center' }),
      c(`รายการสั่ง${sv}${isBuyType(rec.type) ? 'วัสดุ' : ''} ${qtyPhrase(ctx)}\nตามรายละเอียดแนบท้าย`),
      c('1', { align: 'center' }),
      c(ms(s.itemsTotal), { align: 'center' }),
      c(ms(s.itemsTotal), { align: 'center' }),
    ]);
  } else {
    rec.items.forEach((it, i) =>
      rows.push([
        c(String(i + 1), { align: 'center' }),
        c(it.description),
        c(`${it.quantity.toLocaleString('en-US')} ${it.unit}`, { align: 'center' }),
        c(ms(it.unitPrice), { align: 'center' }),
        c(ms(lineTotal(it)), { align: 'center' }),
      ]),
    );
  }
  const textCell = (span: number): CellDef => ({ content: `(${toThaiBahtText(s.grandTotal)})`, span: 2, rowSpan: span, align: 'center', v: 'center', b: true });
  rows.push([textCell(3), c('รวมเป็นเงิน', { span: 2, align: 'right', b: true }), c(money(s.subtotal), { align: 'center', b: true })]);
  rows.push([c('ภาษีมูลค่าเพิ่ม', { span: 2, align: 'right', b: true }), c(money(s.vat), { align: 'center', b: true })]);
  rows.push([c('รวมเป็นเงินทั้งสิ้น', { span: 2, align: 'right', b: true }), c(money(s.grandTotal), { align: 'center', b: true })]);
  const order: Block[] = [
    garuda(2.2, 'center'),
    center([b(t.order, { size: 20 })]),
    space(8),
    cols([9.0, 7.0], [
      [
        p(`${t.party} ${vendorName(ctx)}`),
        p(`ที่อยู่   ${or(v?.address)}`),
        p(`โทรศัพท์   ${or([v?.phone, v?.mobile].filter(Boolean).join(', '), '................................')}`),
        p(`เลขประจำตัวผู้เสียภาษี  ${or(v?.taxId, '-')}`),
        p(`เลขที่บัญชีเงินฝากธนาคาร    ${or(v?.bankAccountNo, '...............-...............')}`),
        p(`ชื่อบัญชี   ${or(v?.bankAccountName, '...........................-...................................')}`),
        p(`ธนาคาร   ${or(v?.bankName, '............-...................')} สาขา ${or(v?.bankBranch, '...........-.......')}`),
      ],
      [
        p(`${t.order} เลขที่ ${orderNo(ctx)}`),
        p(`วันที่ ${dt(rec.orderDate, '')}`),
        p(cf.schoolName),
        ...addrParts.map((line, i) => p(i === 0 ? `ที่อยู่ ${line}` : line)),
        p(`โทรศัพท์  ${or(cf.phone, '..................-......................')}`),
      ],
    ]),
    para(
      `ตามที่  ${vendorName(ctx)} ได้เสนอราคา ตามใบเสนอราคา เลขที่ ${or(rec.quotationNo, '..............................')} ` +
        `ลงวันที่ ${dt(rec.quotationDate, '')} ไว้ต่อ ${cf.schoolName}  ซึ่งได้รับราคาและตกลง${sv} ตามรายการดังต่อไปนี้`,
    ),
    space(10),
    { kind: 'table', widths: [1.7, 0, 2.6, 2.8, 2.6], size: TABLE_SIZE, headerRows: 1, rows },
    space(14),
    p(`การสั่ง${sv} อยู่ภายใต้เงื่อนไขต่อไปนี้`),
    p(`1. กำหนดส่งมอบภายใน.......${rec.deliveryDays}........  วัน นับถัดจากวันที่${t.party}ได้รับ${t.order}`),
    p(`2. ครบกำหนดส่งมอบ ${dt(rec.dueDate, '')}`),
    p(`3. สถานที่ส่งมอบ ณ ${cf.schoolName}`),
    p(`4. ระยะเวลารับประกัน .........${rec.warranty || '-'}............`),
    p(`5. สงวนสิทธิ์ค่าปรับกรณีส่งมอบเกินกำหนดโดยคิดค่าปรับเป็นรายวันในอัตราร้อยละ ${t.penaltyRate} ${t.penaltyBase}`),
    p(`6. โรงเรียนสงวนสิทธิ์ที่จะไม่รับมอบถ้าปรากฏว่า${isBuyType(rec.type) ? 'สินค้า' : 'งานจ้าง'}นั้นมีลักษณะไม่ตรงตามรายการที่ระบุไว้ใน${t.order}`),
    space(30),
    ...sig({ name: cf.headOfficer.name, position: `ตำแหน่ง ${cf.headOfficer.position}`, suffix: t.buyer, left: 7.5, dots: 56, date: dt(rec.orderDate, '') }),
    space(20),
    ...sig({ name: sg.name, position: sg.position || undefined, suffix: t.party, left: 7.5, dots: 56, date: dt(rec.orderDate, '') }),
  ];
  const attach: Block[] = [
    space(10),
    center(`รายละเอียดแนบท้าย${t.order} เลขที่  ${orderNo(ctx)}  ลงวันที่ ${dt(rec.orderDate, '')}`),
    center(`งาน${t.action} ${qtyPhrase(ctx)}  งบตาม${ctx.p?.name ?? 'โครงการ'}`),
    center(cf.schoolName),
    marketTable(ctx),
    ...officerStack(ctx),
  ];
  return [{ blocks: order }, { blocks: attach }];
}

// ---------------------------------------------------------------------------
// (8) ใบส่งมอบพัสดุ/งานจ้าง
// ---------------------------------------------------------------------------

function doc8(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, t, s } = ctx;
  const sg = signer(ctx);
  const isBuy = isBuyType(rec.type);
  return [
    {
      blocks: [
        space(14),
        center([b(`ใบส่งมอบ${t.goods}`, { size: 18 })]),
        p(`เขียนที่ ${cf.schoolName}`, { left: 10.5 }),
        p(`วันที่ ${dt(rec.deliveryDate, '')}`, { left: 10.5 }),
        space(20),
        p(`เรื่อง    ${t.deliverVerb} และแจ้งหนี้ขอเบิกเงิน`),
        p(`เรียน    ผู้อำนวยการ${cf.schoolName}`),
        space(14),
        para(
          `ตามที่${cf.schoolName}  ได้ตกลง${isBuy ? 'ซื้อพัสดุจาก' : 'ให้'}ข้าพเจ้า ${vendorName(ctx)} ตาม ( / ) ${t.order}   (   ) บันทึกตกลง${t.shortVerb} ` +
            `เลขที่  ${orderNo(ctx)} ลงวันที่ ${dt(rec.orderDate, '')}  ในราคา ${ms(s.grandTotal)} บาท (${toThaiBahtText(s.grandTotal)}) นั้น`,
          { first: 3 },
        ),
        para(
          `บัดนี้  ข้าพเจ้า  ได้${isBuy ? `ส่งมอบพัสดุ ${qtyPhrase(ctx)} ครบถ้วน` : 'ดำเนินการเสร็จเรียบร้อย'}แล้ว` +
            `${rec.deliveryNoteNo ? ` ตามใบส่งของเลขที่ ${rec.deliveryNoteNo}` : ''}  ขอให้ทำการตรวจรับ${t.goods}และขอเบิกเงิน${t.cost}ให้กับข้าพเจ้า ` +
            `เป็นเงิน ${ms(s.grandTotal)} บาท (${toThaiBahtText(s.grandTotal)})`,
          { first: 3 },
        ),
        space(40),
        p('ขอแสดงความนับถือ', { left: 9.5 }),
        space(30),
        center('.'.repeat(60), { left: 5 }),
        center(`(${sg.name})`, { left: 5 }),
        center(sg.position || t.party, { left: 5 }),
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (9) ใบตรวจรับพัสดุ/งานจ้าง (ข้อ 175 (4))
// ---------------------------------------------------------------------------

function doc9(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, t, s } = ctx;
  const isBuy = isBuyType(rec.type);
  const committee: Block[] = [];
  ctx.committee.forEach((m) => {
    committee.push(space(18), ...sig({ name: or(m.name), suffix: ` ${m.role}`, left: 4, dots: 56 }));
  });
  return [
    {
      blocks: [
        stampBox(ctx, true),
        center([b(`ใบตรวจรับ${t.goods}`, { size: 22 })]),
        space(6),
        p(`เขียนที่ ${cf.schoolName}`, { left: 9.5 }),
        p(`วันที่  ${dt(rec.inspectionDate)}`, { left: 9.5 }),
        space(12),
        para(
          `ตามที่${cf.schoolName} ได้${isBuy ? `จัดซื้อพัสดุ ${qtyPhrase(ctx)} จาก` : `สั่ง${t.verb} `}${vendorName(ctx)} ตาม${t.order}เลขที่ ${orderNo(ctx)}  ` +
            `ลงวันที่ ${dt(rec.orderDate)} ครบกำหนดส่งมอบวันที่ ${dt(rec.dueDate)}`,
        ),
        space(4),
        para(`บัดนี้${t.party}ได้${isBuy ? 'จัดส่งพัสดุ ตามหนังสือส่งมอบของผู้ขาย' : 'ส่งมอบงาน ตามใบส่งมอบงานของผู้รับจ้าง'} เลขที่ ${or(rec.deliveryNoteNo, '-')} ลงวันที่ ${dt(rec.deliveryDate)}`),
        space(4),
        para(`การ${t.shortVerb}รายนี้ได้สั่งแก้ไขเปลี่ยนแปลงคือ ..............................-..............................`),
        space(4),
        para(
          `${inspectorWord(t)}ได้ตรวจรับ${t.goods}เมื่อวันที่ ${dt(rec.inspectionDate)} แล้วปรากฏว่า${isBuy ? 'จัดส่งพัสดุ' : 'ส่งมอบ'}เรียบร้อยถูกต้องตาม${t.order}ทุกประการ ` +
            `เมื่อวันที่ ${dt(rec.deliveryDate)} โดยส่งมอบเกินกำหนดจำนวน ...-... วันคิดค่าปรับในอัตรา.........-.......... รวมเป็นเงินทั้งสิ้น ............-............. บาท ` +
            `จึงออกหนังสือสำคัญฉบับนี้ให้ไว้วันที่ ${dt(rec.inspectionDate)} ผู้ขาย/ผู้รับจ้างควรได้รับเงินเป็นจำนวนเงินทั้งสิ้น ${ms(s.grandTotal)} บาท ` +
            `(${toThaiBahtText(s.grandTotal)}) ตาม${t.order}`,
        ),
        space(4),
        para(
          `จึงขอเสนอรายงานต่อผู้อำนวยการ${cf.schoolName} เพื่อโปรดทราบ ตามนัยข้อ 175 (4) ` +
            'แห่งระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560',
        ),
        space(12),
        ...committee,
        space(36),
        p('* กรณีการจัดซื้อคิดค่าปรับเป็นรายวันในอัตราร้อยละ 0.20 ของราคาสิ่งของที่ยังไม่ได้รับมอบ', { size: 14 }),
        p('   กรณีการจัดจ้างคิดค่าปรับเป็นรายวันในอัตราร้อยละ 0.10 ของวงเงินทั้งหมด', { size: 14 }),
        p([b('หมายเหตุ', { u: 'single' }), '   ใช้กับการจัดซื้อหรือจัดจ้างพัสดุ (ที่มิใช่งานก่อสร้าง)'], { size: 14 }),
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (10) ขออนุมัติการจ่ายเงิน (.3)
// ---------------------------------------------------------------------------

function doc10(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, t, s, wht, net } = ctx;
  const isBuy = isBuyType(rec.type);
  const amountRows: Array<[Array<string | ReturnType<typeof b>>, string]> = [
    [['มูลค่าสินค้าหรือบริการ'], money(s.subtotal)],
    [[b('บวก', { u: 'single' }), ' ภาษีมูลค่าเพิ่ม'], s.vat ? money(s.vat) : '-'],
    [['จำนวนเงินที่ขอเบิกทั้งสิ้น'], money(s.grandTotal)],
    [[b('หัก', { u: 'single' }), ` ภาษีเงินได้${rec.withholdingTaxPercent ? ` ${rec.withholdingTaxPercent}%` : ''}`], wht ? money(wht) : '-'],
    [['ค่าปรับ'], '-'],
  ];
  if (wht) amountRows.push([['คงเหลือจ่าย'], money(net)]);
  const amounts: TableBlock = {
    kind: 'table',
    widths: [6.2, 3.0, 1.2],
    total: 10.4,
    indent: 2.5,
    borders: 'none',
    rows: amountRows.map(([label, value]) => [
      { content: [p(label)] },
      { content: value, align: 'right' },
      { content: 'บาท', align: 'right' },
    ]),
  };
  const blocks: Block[] = [
    ...memoHeader(ctx, { no: memoNo(ctx, 3), date: dt(rec.paymentDate, ''), subject: 'ขออนุมัติการจ่ายเงิน', to: `ผู้อำนวยการ${cf.schoolName}`, rule: 'dashed' }),
    para(
      `ตามที่${cf.schoolName} ได้${isBuy ? 'จัดซื้อพัสดุ' : `${t.action}${rec.title} ${qtyPhrase(ctx)}`} ตาม${t.order}เลขที่ ${orderNo(ctx)} ` +
        `ลงวันที่ ${dt(rec.orderDate)} ครบกำหนดส่งมอบวันที่ ${dt(rec.dueDate)} เป็นเงิน ${ms(s.grandTotal)} บาท (${toThaiBahtText(s.grandTotal)}) นั้น`,
    ),
    para(
      `บัดนี้ ${t.party}ได้${t.deliverVerb}ถูกต้องครบถ้วนแล้ว เมื่อวันที่ ${dt(rec.deliveryDate)} ตาม${isBuy ? 'ใบส่งของ' : 'ใบส่งมอบงานจ้าง'}เลขที่ ` +
        `${or(rec.deliveryNoteNo, '-')}  ลงวันที่ ${dt(rec.deliveryDate)} และ${ctx.committee.length > 1 ? 'คณะกรรมการตรวจรับ' : 'ผู้ตรวจรับ'}${t.goods}ได้ทำการตรวจรับไว้เป็นการถูกต้องครบถ้วนแล้ว ` +
        `ดังหลักฐานที่แนบ ปรากฏว่า${t.party}ได้ส่งมอบ${t.goods}เกินกำหนดการส่งมอบไป......-......วัน จะต้องถูกปรับเป็นเงินวันละ......-..........บาท ` +
        `คิดเป็นเงินค่าปรับทั้งสิ้น......-.......บาท (.......-.............) เห็นควรเบิกจ่ายเงินให้แก่${t.party}ตามสัญญา โดยมีรายละเอียด ดังนี้`,
    ),
    space(14),
    p('จึงเรียนมาเพื่อโปรด', { left: 2.5 }),
    para(`1. ทราบผลการตรวจรับ${t.goods}ตามนัยข้อ 175 (4)*/176 (6) แห่งระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและบริหารพัสดุภาครัฐ พ.ศ. 2560`),
    para(`2. อนุมัติจ่ายเงินให้แก่ ${vendorName(ctx)} เป็นเงิน จำนวน ${ms(net)} บาท (${toThaiBahtText(net)}) รายละเอียดดังนี้`),
    amounts,
    p(`${isBuy ? 'จึงขอจ่ายเงิน' : 'คงเหลือจ่ายเงิน'}  เป็นเงิน ${ms(net)} บาท (${toThaiBahtText(net)})`, { left: 2.5 }),
    space(10),
    cols([7, 9], [
      [space(44), ...sig({ name: cf.financeOfficer.name, position: cf.financeOfficer.position, dots: 34, date: dt(rec.paymentDate, '') })],
      [p('ทราบ', { left: 3 }), p('อนุมัติ', { left: 3 }), space(18), ...sig({ name: cf.director.name, position: cf.director.position, dots: 40, date: dt(rec.paymentDate, '') })],
    ]),
  ];
  return [{ blocks }];
}

// ---------------------------------------------------------------------------
// (11) ใบสำคัญรับเงิน + หน้าแนบสำเนาบัตร/ภาพถ่าย
// ---------------------------------------------------------------------------

function doc11(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, v, s } = ctx;
  const sg = signer(ctx);
  const rows: CellDef[][] = [
    [h('ที่', { rowSpan: 2 }), h('รายการ', { rowSpan: 2 }), h('จำนวนเงิน', { span: 2 })],
    [h('บาท'), h('ส.ต.')],
    [c('1', { align: 'center', v: 'top' }), c(`รับเงินค่า${workName(ctx)} ${qtyPhrase(ctx)}`, { v: 'top' }), ...mc(s.grandTotal, { v: 'top' })],
    [c(''), { content: [p([b('รวมเป็นเงิน'), ` (${toThaiBahtText(s.grandTotal)})`], { align: 'center' })] }, ...mc(s.grandTotal)],
  ];
  const receipt: Block[] = [
    space(14),
    center([b('ใบสำคัญรับเงิน', { size: 18 })]),
    space(14),
    p(`ที่ ${cf.schoolName}`, { left: 9.5 }),
    p(`วันที่ ${dt(rec.paymentDate, '..................................................')}`, { left: 9.5 }),
    space(4),
    para(
      `ข้าพเจ้า ${vendorName(ctx)} ${v?.kind === 'PERSON' ? 'อยู่บ้านเลขที่' : `เลขประจำตัวผู้เสียภาษีอากร ${or(v?.taxId, '-')} ที่อยู่`} ${or(v?.address)} ` +
        `ได้รับเงินจาก${cf.schoolName} สังกัด${cf.affiliationFull} กระทรวงศึกษาธิการ  ดังรายการต่อไปนี้`,
    ),
    { kind: 'table', widths: [1.1, 0, 2.0, 1.4], total: 16.5, size: 15, rows, rowHeights: { 2: 3.2 } },
    space(40),
    ...sig({ name: sg.name, suffix: 'ผู้รับเงิน', left: 3, dots: 50 }),
    space(20),
    ...sig({ name: cf.financeOfficer.name, suffix: 'ผู้จ่ายเงิน', left: 3, dots: 50 }),
  ];

  // หน้าแนบ: สำเนาบัตรประชาชน (การเงิน คมด 69: "สำเนาบัตรประจำตัวประชาชนของผู้รับจ้าง พร้อมรับรองสำเนา")
  const idPage: Block[] = [
    space(20),
    rec.idCardImage
      ? { kind: 'img', src: rec.idCardImage, widthCm: 9.5, heightCm: 7, align: 'center' }
      : space(1), // ไม่มีรูปบัตร → เว้นหน้าว่างไว้ติดสำเนาบัตร
  ];
  return [{ blocks: receipt }, { blocks: idPage }];
}

// ---------------------------------------------------------------------------
// (14) ประกาศผู้ชนะการเสนอราคา (แบบ การเงิน คมด 69)
// ---------------------------------------------------------------------------

function doc14(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, p: pj, s: sm } = ctx;
  const work = `การ${workName(ctx)}`;
  return [
    {
      blocks: [
        space(10),
        garuda(2.8, 'center'),
        center([b(`ประกาศ${cf.schoolName}`)]),
        center([b(`เรื่อง ประกาศผู้ชนะการเสนอราคา ${work}`)]),
        ...(rec.activityName.trim() ? [center([b(rec.activityName.trim())])] : []),
        center([b(pj?.name ?? '')]),
        space(14),
        para(
          `ตามที่${cf.schoolName} ${work} ${rec.activityName} ${pj?.name ?? ''} โดยวิธีเฉพาะเจาะจง นั้น ${qtyPhrase(ctx).replace('จำนวน', 'จำนวน')} ` +
            `ผู้ได้รับการคัดเลือก ได้แก่ ${vendorName(ctx)} โดยเสนอราคา เป็นเงินทั้งสิ้น ${ms(sm.grandTotal)} บาท (${toThaiBahtText(sm.grandTotal)}) ` +
            'ซึ่งเป็นราคารวมภาษีมูลค่าเพิ่ม และภาษีอื่น ค่าขนส่ง ค่าจดทะเบียน และค่าใช้จ่ายอื่น ๆ ทั้งปวง',
        ),
        space(14),
        center(`ประกาศ ณ วันที่ ${dt(rec.approvalDate, '................................................')}`),
        space(56),
        center(`(${cf.director.name})`, { left: 2 }),
        center(cf.director.position, { left: 2 }),
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (15) ภาพการตรวจรับ — 2 ภาพต่อหน้า
// ---------------------------------------------------------------------------

function doc15(ctx: DocCtx): DocPage[] {
  const { r: rec, t } = ctx;
  const title = center([b(`ภาพการตรวจรับ${t.goods}`)]);
  const photo = (src: string): Block => ({ kind: 'img', src, widthCm: 13, heightCm: 9.5, align: 'center' });
  const photos = rec.deliveryPhotos;
  if (!photos.length) {
    return [
      {
        blocks: [
          title,
          space(10),
          { kind: 'placeholder', text: 'ติดภาพการตรวจรับ', widthCm: 13, heightCm: 9.5, align: 'center' },
          space(14),
          { kind: 'placeholder', text: 'ติดภาพการตรวจรับ', widthCm: 13, heightCm: 9.5, align: 'center' },
        ],
      },
    ];
  }
  const pages: DocPage[] = [];
  for (let i = 0; i < photos.length; i += 2) {
    pages.push({ blocks: [title, space(10), photo(photos[i]), ...(photos[i + 1] ? [space(14), photo(photos[i + 1])] : [])] });
  }
  return pages;
}

// ---------------------------------------------------------------------------
// (12) ใบเบิกพัสดุ (เฉพาะจัดซื้อ)
// ---------------------------------------------------------------------------

function doc12(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, p: pj, s } = ctx;
  const rows: CellDef[][] = [
    [h('ที่', { rowSpan: 2 }), h('รายการ', { rowSpan: 2 }), h('จำนวนเงิน', { span: 2 })],
    [h('บาท'), h('ส.ต.')],
    ...rec.items.map((it, i) => [
      c(String(i + 1), { align: 'center' }),
      c(`${it.description}  ${it.quantity.toLocaleString('en-US')} ${it.unit}`),
      ...mc(lineTotal(it)),
    ]),
  ];
  if (rec.vatMode !== 'NONE') {
    rows.push([c(rec.vatMode === 'INCLUDED' ? 'ราคาสินค้า' : 'รวมเป็นเงิน', { span: 2, align: 'right' }), ...mc(s.subtotal)]);
    rows.push([c('ภาษีมูลค่าเพิ่ม 7%', { span: 2, align: 'right' }), ...mc(s.vat)]);
  }
  rows.push([c(`รวมเป็นเงินทั้งสิ้น (${toThaiBahtText(s.grandTotal)})`, { span: 2, align: 'right', b: true }), ...mc(s.grandTotal, { b: true })]);
  const requester = or(rec.requester.name);
  const reqPos = `ตำแหน่ง ${rec.requester.position}`;
  const docDate = dt(rec.deliveryDate || rec.dueDate, '...............................');
  const sigDate = dt(rec.deliveryDate || rec.paymentDate, '..........................................................');
  const boxCol = (a: Parameters<typeof sig>[0], z: Parameters<typeof sig>[0]): Block[] => [space(12), ...sig(a), space(14), ...sig(z), space(12)];
  return [
    {
      blocks: [
        space(20),
        center([b('ใบเบิกพัสดุ')]),
        cols([10.5, 5.5], [[p(`จากหน่วยงาน  ${cf.schoolName}`)], [p('ใบเบิกเลขที่...............')]]),
        p('ถึง หัวหน้าเจ้าหน้าที่พัสดุ'),
        para(
          `ข้าพเจ้า.......${requester}........ขอเบิกพัสดุเพื่อใช้งาน${pj?.name ?? ''} ${rec.activityName} ` +
            `และต้องการใช้สิ่งของตามใบเบิกนี้ ภายในวันที่ ${docDate} และขอมอบให้..................................................` +
            'ตำแหน่ง................................................เป็นผู้รับแทนข้าพเจ้า',
          { first: 1 },
        ),
        space(14),
        { kind: 'table', widths: [1.1, 0, 2.2, 1.6], total: 16.5, size: TABLE_SIZE, headerRows: 2, rows },
        space(24),
        {
          kind: 'table',
          widths: [8.5, 8.5],
          total: 17,
          indent: -0.5,
          size: 15,
          rows: [
            [
              {
                content: boxCol(
                  { name: requester, suffix: 'ผู้เบิก', position: reqPos, date: sigDate, size: 15 },
                  { name: cf.headOfficer.name, suffix: 'ผู้สั่งจ่าย', position: `ตำแหน่ง ${cf.headOfficer.position}`, date: sigDate, size: 15 },
                ),
              },
              {
                content: boxCol(
                  { name: cf.officer.name, suffix: 'ผู้จ่ายพัสดุ', position: `ตำแหน่ง ${cf.officer.position}`, date: sigDate, size: 15 },
                  { name: requester, suffix: 'ผู้เบิก', position: reqPos, date: sigDate, size: 15 },
                ),
              },
            ],
          ],
        },
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (13) ทะเบียนคุมวัสดุ (เฉพาะจัดซื้อ, แนวนอน)
// ---------------------------------------------------------------------------

function doc13(ctx: DocCtx): DocPage[] {
  const { r: rec, s: sm } = ctx;
  const hasExcludedVat = rec.vatMode === 'EXCLUDED' && sm.vat > 0;
  const n = rec.items.length + (hasExcludedVat ? 1 : 0);
  const rows: CellDef[][] = [
    [
      h('วัน/เดือน/ปี\n(ที่รับ)'),
      h('รายการวัสดุการศึกษา'),
      h('จำนวน'),
      h('ราคา\nรวม'),
      h('วันที่\nขอเบิก'),
      h('จำนวน\nที่\nขอเบิก'),
      h('คงเหลือ'),
      h('ผู้เบิก\nโครงการ/กิจกรรม'),
      h('หมายเหตุ'),
    ],
    ...rec.items.map((it, i) => {
      const qty = `${it.quantity.toLocaleString('en-US')} ${it.unit}`;
      // คอลัมน์ที่ผสานในแบบฟอร์ม: แสดงค่าแถวแรก แล้วซ่อนเส้นคั่นแถว (ให้ตารางตัดข้ามหน้าได้)
      const merged = (text: string, o: Partial<CellDef> = {}): CellDef =>
        c(i === 0 ? text : '', {
          align: 'center',
          noBorder: [...(i > 0 ? (['top'] as const) : []), ...(i < n - 1 ? (['bottom'] as const) : [])],
          ...o,
        });
      return [
        merged(dt(rec.deliveryDate, '')),
        c(it.description),
        c(qty, { align: 'center' }),
        c(ms(lineTotal(it)), { align: 'center' }),
        merged(dt(rec.deliveryDate, '')),
        c(qty, { align: 'center' }),
        c('0', { align: 'center' }),
        merged(`${or(rec.requester.name, '')}
${rec.activityName}`, { size: 12 }),
        c(''),
      ];
    }),
    ...(hasExcludedVat
      ? [
          [
            c('', { align: 'center', noBorder: ['top'] as const }),
            c('ภาษีมูลค่าเพิ่ม 7%'),
            c('-', { align: 'center' }),
            c(ms(sm.vat), { align: 'center' }),
            c('', { align: 'center', noBorder: ['top'] as const }),
            c('-', { align: 'center' }),
            c('0', { align: 'center' }),
            c('', { align: 'center', noBorder: ['top'] as const }),
            c(''),
          ],
        ]
      : []),
  ];
  return [
    {
      landscape: true,
      blocks: [
        space(10),
        center([b(`ทะเบียนคุมวัสดุการศึกษาปีงบประมาณ.......${docYearOf(rec)}................`)]),
        space(10),
        { kind: 'table', widths: [2.6, 0, 2.3, 1.8, 2.2, 2.0, 1.8, 3.8, 2.2], total: 26, indent: 0.3, size: 14, headerRows: 1, rows },
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// รายการเอกสาร
// ---------------------------------------------------------------------------

export type FormStage = 'before' | 'procure' | 'after';

export const STAGE_LABEL: Record<FormStage, string> = {
  before: 'ก่อนดำเนินกิจกรรม',
  procure: 'ชุดจัดซื้อจัดจ้าง',
  after: 'หลังดำเนินกิจกรรม (สรุปกิจกรรม)',
};

export interface FormDef {
  id: number;
  stage: FormStage;
  /** ไม่เลือกให้อัตโนมัติ (เช่น ปกรายงาน — ฟอร์มปี 2569 ไม่มี) */
  optional?: boolean;
  label: (t: ProcurementTerms) => string;
  /** ใช้กับประเภทงานนี้หรือไม่ */
  applies?: (ctx: DocCtx) => boolean;
  build: (ctx: DocCtx) => DocPage[];
}

export const FORMS: FormDef[] = [
  { id: 1, stage: 'before', label: () => 'บันทึกขออนุญาตดำเนินกิจกรรม (3 หน้า)', build: doc1 },
  { id: 2, stage: 'procure', label: (t) => `รายงานขอ${t.shortVerb} (.1)`, build: doc2 },
  { id: 3, stage: 'procure', label: (t) => `รายละเอียดแนบท้ายรายงานขอ${t.shortVerb}`, build: doc3 },
  { id: 4, stage: 'procure', label: () => 'คำสั่งแต่งตั้งกรรมการตรวจรับ', build: doc4 },
  { id: 5, stage: 'procure', applies: (ctx) => ctx.r.type !== 'ADVANCE_BUY', label: () => 'ใบเสนอราคา', build: doc5 },
  { id: 6, stage: 'procure', applies: (ctx) => ctx.r.type !== 'ADVANCE_BUY', label: (t) => `รายงานผลการพิจารณาและขออนุมัติ${t.shortVerb} (.2)`, build: doc6 },
  { id: 14, stage: 'procure', applies: (ctx) => ctx.r.type !== 'ADVANCE_BUY', label: () => 'ประกาศผู้ชนะการเสนอราคา', build: doc14 },
  { id: 7, stage: 'procure', applies: (ctx) => ctx.r.type !== 'ADVANCE_BUY', label: (t) => `${t.order} + รายละเอียดแนบท้าย`, build: doc7 },
  { id: 8, stage: 'procure', applies: (ctx) => ctx.r.type !== 'ADVANCE_BUY', label: (t) => `ใบส่งมอบ${t.goods}`, build: doc8 },
  { id: 9, stage: 'procure', applies: (ctx) => ctx.r.type !== 'ADVANCE_BUY', label: (t) => `ใบตรวจรับ${t.goods} (ข้อ 175 (4))`, build: doc9 },
  { id: 31, stage: 'procure', applies: (ctx) => ctx.r.type === 'ADVANCE_BUY', label: () => 'ใบตรวจรับพัสดุ (แยกร้านค้า)', build: ADVANCE_BUILDERS.doc31 },
  { id: 15, stage: 'procure', label: (t) => `ภาพการตรวจรับ${t.goods}`, build: doc15 },
  { id: 10, stage: 'procure', applies: (ctx) => ctx.r.type !== 'ADVANCE_BUY', label: () => 'ขออนุมัติการจ่ายเงิน (.3)', build: doc10 },
  { id: 11, stage: 'procure', applies: (ctx) => ctx.r.type !== 'ADVANCE_BUY', label: () => 'ใบสำคัญรับเงิน + สำเนาบัตรประชาชน', build: doc11 },
  { id: 32, stage: 'procure', applies: (ctx) => ctx.r.type === 'ADVANCE_BUY', label: () => 'รายงานผลการตรวจรับและขออนุมัติเบิกจ่าย (.2)', build: ADVANCE_BUILDERS.doc32 },
  { id: 33, stage: 'procure', applies: (ctx) => ctx.r.type === 'ADVANCE_BUY', label: () => 'ใบสำคัญรับเงิน (ชดเชยสำรองจ่าย) + สำเนาบัตร', build: ADVANCE_BUILDERS.doc33 },
  { id: 35, stage: 'procure', applies: (ctx) => ctx.r.type === 'ADVANCE_BUY', label: () => 'ใบรับรองแทนใบเสร็จ (บก.111)', build: ADVANCE_BUILDERS.doc35 },
  { id: 12, stage: 'procure', label: () => 'ใบเบิกพัสดุ', applies: (ctx) => ctx.r.type === 'BUY', build: doc12 },
  { id: 13, stage: 'procure', label: () => 'ทะเบียนคุมวัสดุ', applies: (ctx) => ctx.r.type === 'BUY', build: doc13 },
  { id: 20, stage: 'after', optional: true, label: () => 'ปกรายงาน (ไม่บังคับ)', build: REPORT_BUILDERS.doc20 },
  { id: 21, stage: 'after', label: () => 'บันทึกรายงานผลการดำเนินโครงการ', build: REPORT_BUILDERS.doc21 },
  { id: 22, stage: 'after', label: () => 'แบบรายงานผล (ส่วนที่ 1–3)', build: REPORT_BUILDERS.doc22 },
  { id: 23, stage: 'after', label: () => 'แบบสำรวจความพึงพอใจ', build: REPORT_BUILDERS.doc23 },
  { id: 24, stage: 'after', label: () => 'ภาคผนวก: สรุปผลประเมิน + ภาพกิจกรรม', build: REPORT_BUILDERS.doc24 },
];

export function formsFor(ctx: DocCtx): FormDef[] {
  return FORMS.filter((f) => !f.applies || f.applies(ctx));
}

export function buildPages(ctx: DocCtx, ids: number[]): DocPage[] {
  return formsFor(ctx)
    .filter((f) => ids.includes(f.id))
    .flatMap((f) => f.build(ctx));
}

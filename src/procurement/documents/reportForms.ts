// ============================================================================
// รายงานผลการดำเนินโครงการ/กิจกรรม (สรุปกิจกรรม — ส่งหลังดำเนินกิจกรรม)
// ตามแบบ "ฟอร์มรายงานโครงการ คมด. 69" ของงานแผนงาน โรงเรียนบ้านคลองมดแดง
// ============================================================================

import { ACTIVITY_STATUS_LABEL, type ActivityStatus, type BudgetSource, docYearOf, evalItemsOf } from '../types/procurement.ts';
import { DOTS, type DocCtx, or } from '../utils/docContext.ts';
import { THAI_MONTHS, formatMoney } from '../utils/thaiFormatters.ts';
import { type Block, type CellDef, type DocPage, type ParaBlock, b, box, center, cols, garuda, p, para, r, rule, space } from './model.ts';

// ---------------------------------------------------------------------------
// ตัวช่วย
// ---------------------------------------------------------------------------

function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim());
}

/** รายการข้อแบบมีเลขนำ: ถ้าบรรทัดยังไม่มีเลข จะเติม prefix(i) ให้ */
function numbered(text: string, prefix: (i: number) => string, o: { left?: number; first?: number } = {}): ParaBlock[] {
  return lines(text).map((l, i) => {
    const t = l.trim();
    const hasNo = /^(\d+(\.\d+)*[.)]?|[-•])\s/.test(t);
    return para(hasNo ? t : `${prefix(i + 1)} ${t}`, { first: o.first ?? 1.6, left: o.left });
  });
}

function dotLines(left: number): ParaBlock[] {
  return [p('.'.repeat(110), { left }), p('.'.repeat(110), { left })];
}

/** รายการข้อ หรือเส้นจุดให้เขียนเองถ้ายังไม่กรอก */
function listOrDots(text: string, prefix: (i: number) => string, o: { left?: number; first?: number } = {}): ParaBlock[] {
  const out = numbered(text, prefix, o);
  return out.length ? out : dotLines(o.left ?? 1.6);
}

/** ส่วนที่ 3: พิมพ์ตามที่กรอก ทีละบรรทัด (ไม่เติมเลข) ย่อหน้าเยื้องเข้า */
function freeText(text: string, left: number): ParaBlock[] {
  const ls = lines(text);
  return ls.length ? ls.map((l) => p(l.trim(), { left, align: 'justify' })) : dotLines(left);
}

/** สนองนโยบาย: เว้นวรรค 2 ช่อง = ย่อหน้าลงหนึ่งระดับ */
function alignmentBlocks(text: string): ParaBlock[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => {
      const level = Math.floor((l.length - l.trimStart().length) / 2);
      return p(l.trim(), { left: 1.6 + level * 1.0 });
    });
}

function dotted(v: string, len = 20): string {
  return v.trim() ? `....${v.trim()}....` : '.'.repeat(len);
}

const SOURCE_REPORT: Array<[BudgetSource[], string]> = [
  [['SUBSIDY'], 'เงินอุดหนุนรายหัว'],
  [['ACTIVITY'], 'เงินกิจกรรมพัฒนาผู้เรียน'],
  [['INCOME'], 'เงินรายได้สถานศึกษา'],
  [['SUPPORT', 'OTHER'], 'เงินอื่นๆ'],
];

/** ชื่อกิจกรรมเต็ม (ขึ้นต้นด้วย "กิจกรรม") */
function activityFull(ctx: DocCtx): string {
  const a = (ctx.r.activityName || ctx.r.title || DOTS).trim();
  return a.startsWith('กิจกรรม') ? a : `กิจกรรม${a}`;
}

function projectName(ctx: DocCtx): string {
  return ctx.p?.name ?? DOTS;
}

function reporter(ctx: DocCtx) {
  return ctx.r.requester;
}

/** "13 เดือน พฤษภาคม พ.ศ. 2569" */
function memoDate(iso: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(iso || '');
  if (!m) return '.......... เดือน ...................... พ.ศ. ................';
  const y = Number(m[1]);
  return `${Number(m[3])} เดือน ${THAI_MONTHS[Number(m[2]) - 1]} พ.ศ. ${y > 2400 ? y : y + 543}`;
}

/** ระดับความพึงพอใจจากค่าเฉลี่ย (เกณฑ์ 4.51–5.00 = มากที่สุด) */
export function satisfactionLevel(mean: number): string {
  if (mean >= 4.51) return 'มากที่สุด';
  if (mean >= 3.51) return 'มาก';
  if (mean >= 2.51) return 'ปานกลาง';
  if (mean >= 1.51) return 'น้อย';
  return 'น้อยที่สุด';
}

function satisfactionRange(mean: number): string {
  if (mean >= 4.51) return '4.51 - 5.00';
  if (mean >= 3.51) return '3.51 - 4.50';
  if (mean >= 2.51) return '2.51 - 3.50';
  if (mean >= 1.51) return '1.51 - 2.50';
  return '1.00 - 1.50';
}

/** ข้อประเมินที่ไม่ใช่หัวข้อ (บรรทัดขึ้นต้น # = หัวข้อด้าน) */
function evalRows(text: string): Array<{ header: boolean; text: string }> {
  return lines(text).map((l) => (l.trim().startsWith('#') ? { header: true, text: l.trim().replace(/^#\s*/, '') } : { header: false, text: l.trim() }));
}

/** ค่าเฉลี่ยรายข้อที่กรอกไว้ + ค่าเฉลี่ยรวม */
export function evalSummary(itemsText: string, means: string[]) {
  const items = evalRows(itemsText).filter((x) => !x.header);
  const rows = items.map((it, i) => ({ text: it.text, mean: Number.parseFloat(means[i] ?? '') }));
  const valid = rows.filter((x) => Number.isFinite(x.mean));
  const overall = valid.length ? valid.reduce((s, x) => s + x.mean, 0) / valid.length : NaN;
  return { rows, valid, overall };
}

// ---------------------------------------------------------------------------
// (20) ปกรายงาน (ไม่บังคับ — ฟอร์มปี 2569 ไม่มีปก)
// ---------------------------------------------------------------------------

function doc20(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, rp } = ctx;
  return [
    {
      blocks: [
        space(60),
        { kind: 'img', src: 'logo', heightCm: 5, align: 'center' },
        space(30),
        center([b('รายงานผลการดำเนินโครงการ/กิจกรรม', { size: 26 })]),
        space(10),
        center([b(projectName(ctx), { size: 20 })]),
        center([b(activityFull(ctx), { size: 20 })]),
        space(10),
        center([b(`ตามแผนปฏิบัติการประจำปีการศึกษา ${rec.academicYear}`, { size: 18 })]),
        space(110),
        center([b('ผู้รับผิดชอบโครงการ/กิจกรรม', { size: 18 })]),
        center(or(rp.responsibles, rec.requester.name), { size: 18 }),
        space(70),
        center([b(cf.schoolName, { size: 20 })]),
        center([b(cf.affiliationFull, { size: 18 })]),
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// (21) บันทึกข้อความรายงานผลการดำเนินโครงการ
// ---------------------------------------------------------------------------

function doc21(ctx: DocCtx): DocPage[] {
  const { r: rec, c: cf, rp } = ctx;
  const rep = reporter(ctx);
  const posShort = rep.position.replace(cf.schoolName, '').trim();
  const unit = rp.subjectGroup.trim()
    ? `${rp.classLevel.trim() ? `ระดับชั้น ${rp.classLevel.trim()} ` : ''}กลุ่มสาระการเรียนรู้${rp.subjectGroup.trim()}`
    : rp.adminGroup.trim();
  const memoNo = rp.memoNo.trim() ? `${cf.docPrefix} ${rp.memoNo.trim()}` : '..............................................';
  const signer = (name: string, position: string): Block[] => [space(40), center(`( ${name} )`, { left: 5 }), center(position, { left: 5 })];
  const blocks: Block[] = [
    cols([3, 13.5], [[garuda(1.5)], [space(16), center([b('บันทึกข้อความ', { size: 20 })], { left: 0 })]], { v: 'bottom' }),
    p([b('ส่วนราชการ'), `  ${cf.schoolName}${cf.address ? ` ${cf.address}` : ''}`]),
    cols([8.0, 8.5], [[p([b('ที่'), ` ${memoNo}`])], [p(`วันที่ ${memoDate(rp.reportDate)}`)]]),
    p([b('เรื่อง'), `   รายงานผลการดำเนิน${projectName(ctx)}`]),
    rule('solid'),
    space(4),
    p([b('เรียน'), `   ผู้อำนวยการ${cf.schoolName}`]),
    space(8),
    para(
      `ด้วยข้าพเจ้า ${or(rep.name)} ตำแหน่ง ${or(posShort, '..........')}  ${unit} ผู้รับผิดชอบดำเนินงาน ${projectName(ctx)} ` +
        `ตามแผนปฏิบัติการประจำปีงบประมาณ ${docYearOf(rec)} ${activityFull(ctx)}`,
    ),
    para(
      `ในการนี้ ข้าพเจ้าจึงขอรายงานผลการดำเนินงาน${projectName(ctx)} ` +
        `ตามแบบรายงานผลการดำเนินงาน${projectName(ctx)} ตามเอกสารดังแนบ`,
    ),
    space(8),
    p('จึงเรียนมาเพื่อโปรดทราบ', { left: 2.5 }),
    ...signer(or(rep.name), 'ผู้รายงาน'),
    ...signer(cf.planHead.name, cf.planHead.position),
  ];
  if (cf.showDeputy && cf.deputyDirector?.name?.trim()) blocks.push(...signer(cf.deputyDirector.name, cf.deputyDirector.position));
  blocks.push(...signer(cf.director.name, cf.director.position));
  return [{ blocks }];
}

// ---------------------------------------------------------------------------
// (22) แบบรายงานผลการดำเนินโครงการ/กิจกรรม (ส่วนที่ 1–3)
// ---------------------------------------------------------------------------

function doc22(ctx: DocCtx): DocPage[] {
  const { r: rec, p: pj, rp } = ctx;
  const L1 = 0.6;
  const L2 = 1.6;
  const approved = rp.approvedBudget ?? Math.max(ctx.s.grandTotal, ctx.activitySpent);
  const spent = ctx.activitySpent;
  const remaining = approved - spent;
  const statuses = Object.keys(ACTIVITY_STATUS_LABEL) as ActivityStatus[];
  const ev = evalSummary(evalItemsOf(rp), rp.evalMeans ?? []);
  const mean = rp.satisfactionMean.trim() || (Number.isFinite(ev.overall) ? ev.overall.toFixed(2) : '');
  const level = rp.satisfactionLevel.trim() || (Number.isFinite(ev.overall) ? satisfactionLevel(ev.overall) : '');

  const indicatorRows: CellDef[][] = [
    [
      { content: 'ตัวชี้วัดความสำเร็จ', rowSpan: 2, align: 'center', v: 'center' },
      { content: 'ร้อยละของผลสำเร็จ', span: 2, align: 'center' },
    ],
    [
      { content: 'เป้าหมาย', align: 'center' },
      { content: 'ผลการดำเนินงาน', align: 'center' },
    ],
    ...(rp.indicators.length ? rp.indicators : [{ text: '', target: '', result: '' }]).map((row, i) => [
      { content: `${i + 1}. ${row.text}` },
      { content: row.target },
      { content: row.result },
    ]),
  ];

  const blocks: Block[] = [
    { kind: 'img', src: 'logo', heightCm: 2.6, align: 'center' },
    space(4),
    center([b(`รายงานผลการดำเนิน${projectName(ctx)}`)]),
    center([b(activityFull(ctx))]),
    center([b(`ตามแผนปฏิบัติการประจำปีการศึกษา ${rec.academicYear} ประจำปีงบประมาณ พ.ศ.${docYearOf(rec)}`)]),
    space(14),
    p([b('ส่วนที่ 1 ข้อมูลเบื้องต้น')]),
    p([b(`1. ${projectName(ctx)}`)], { left: L1 }),
    p(activityFull(ctx), { left: 1.6 }),
    p([b('2. สนองนโยบาย/กลยุทธ์/จุดเน้น/มาตรฐาน')], { left: L1 }),
    ...alignmentBlocks(rp.alignment),
    p([b('3. ผู้รับผิดชอบโครงการ/กิจกรรม'), r(`   ${or(rp.responsibles, rec.requester.name)}   `, { u: 'dotted' })], { left: L1 }),
    p([b('4. กลุ่มบริหารงาน'), r(`   ${or(rp.adminGroup, '....................')}   `, { u: 'dotted' })], { left: L1 }),
    p([b('5. ระยะเวลาในการดำเนินโครงการ/กิจกรรม'), r(`   ${or(rp.period, '..............................')}   `, { u: 'dotted' })], { left: L1 }),
    space(10),
    p([b('ส่วนที่ 2 ข้อมูลเกี่ยวกับโครงการ/กิจกรรม')]),
    p([b('1. วัตถุประสงค์ของโครงการ/กิจกรรม')], { left: L1 }),
    ...listOrDots(rp.objectives, (i) => `1.${i}`, { left: L2, first: 0 }),
    space(6),
    p([b('2. ความสำเร็จการดำเนินโครงการ/กิจกรรม')], { left: L1 }),
    ...statuses.map((st) =>
      p(
        [
          box(rp.status === st),
          `  ${ACTIVITY_STATUS_LABEL[st]}`,
          ...(st === 'NOT_DONE' ? [`  เนื่องจาก${rp.status === 'NOT_DONE' && rp.notDoneReason ? ` ${rp.notDoneReason}` : '.'.repeat(60)}`] : []),
        ],
        { left: 2.0 },
      ),
    ),
    space(6),
    p([b('3. เป้าหมายการดำเนินโครงการ/กิจกรรม')], { left: L1 }),
    p('3.1 เป้าหมายเชิงปริมาณ', { left: L2 }),
    ...listOrDots(rp.quantTargets, (i) => `3.1.${i}`, { left: 2.6, first: 0 }),
    p('3.2 เป้าหมายเชิงคุณภาพ', { left: L2 }),
    ...listOrDots(rp.qualTargets, (i) => `3.2.${i}`, { left: 2.6, first: 0 }),
    p([b('4. ผลสำเร็จของโครงการ/กิจกรรม')], { left: L1 }),
    p('4.1 ผลสำเร็จตามตัวชี้วัดความสำเร็จ', { left: L2 }),
    { kind: 'table', widths: [0, 2.4, 2.8], total: 15, indent: 1.2, headerRows: 2, rows: indicatorRows },
    p('4.2 สรุปผลสำเร็จของโครงการ/กิจกรรม', { left: L2, before: 6 }),
    cols(
      [9.2, 5.4],
      [
        [p('ผลสำเร็จของโครงการ/กิจกรรม โดยรวม'), p('ระดับความพึงพอใจของการดำเนินโครงการ/กิจกรรมโดยรวม')],
        [
          p(['คิดเป็นร้อยละ', r(dotted(rp.overallPercent), { u: 'dotted' })]),
          p(['ค่าเฉลี่ย', r(dotted(mean), { u: 'dotted' })]),
          p(['อยู่ในระดับ', r(dotted(level), { u: 'dotted' })]),
        ],
      ],
      { indent: 2.4 },
    ),
    space(6),
    p([b('5. งบประมาณที่ได้รับจัดสรร')], { left: L1 }),
    p('5.1 ประเภทงบประมาณ', { left: L2 }),
    ...SOURCE_REPORT.map(([srcs, label]) =>
      p([box(!!pj && srcs.includes(pj.budgetSource)), ` ${label}${label === 'เงินอื่นๆ' ? ' ' + '.'.repeat(70) : ''}`], { left: 2.4 }),
    ),
    p('5.2 การใช้งบประมาณ', { left: L2 }),
    p(['1. งบประมาณที่ได้รับอนุมัติ', r(`.......${formatMoney(approved)}.......`), ' บาท'], { left: 2.4 }),
    p(['2. งบประมาณที่ใช้ไป', r(`.......${formatMoney(spent)}.......`), ' บาท'], { left: 2.4 }),
    p(['3. งบประมาณคงเหลือ', r(`.......${formatMoney(remaining)}.......`), ' บาท'], { left: 2.4 }),
    p([b('ส่วนที่ 3 สรุปผลในภาพรวม')]),
    p([b('1. จุดเด่น')], { left: L1 }),
    ...freeText(rp.strengths, 2.4),
    p([b('2. จุดที่ควรพัฒนา')], { left: L1, before: 4 }),
    ...freeText(rp.improvements, 2.4),
    p([b('3. ข้อเสนอแนะ')], { left: L1, before: 4 }),
    ...freeText(rp.suggestions, 2.4),
    space(30),
    p(['ลงชื่อ', ' '.repeat(40), 'ผู้รายงาน'], { left: 5.6 }),
    center(`( ${or(reporter(ctx).name)} )`, { left: 5 }),
    center(`ตำแหน่ง ${or(reporter(ctx).position, '....................')}`, { left: 5 }),
  ];
  return [{ blocks }];
}

// ---------------------------------------------------------------------------
// (23) แบบประเมินความพึงพอใจ + ภาคผนวก
// ---------------------------------------------------------------------------

function doc23(ctx: DocCtx): DocPage[] {
  const { r: rec, rp } = ctx;
  const items = evalRows(evalItemsOf(rp));
  const scoreCells = (): CellDef[] => [1, 2, 3, 4, 5].map(() => ({ content: '' }));
  const rows: CellDef[][] = [
    [
      { content: 'ข้อที่', rowSpan: 2, b: true, v: 'center', align: 'center' },
      { content: 'รายการประเมิน', rowSpan: 2, b: true, v: 'center' },
      { content: 'ระดับคะแนน', span: 5, b: true, align: 'center' },
    ],
    ['5', '4', '3', '2', '1'].map((n) => ({ content: n, b: true, align: 'center' as const })),
  ];
  let n = 0;
  for (const it of items) {
    if (it.header) rows.push([{ content: it.text, span: 7, b: true }]);
    else {
      n++;
      rows.push([{ content: String(n), align: 'center' }, { content: it.text }, ...scoreCells()]);
    }
  }
  rows.push([{ content: 'รวม', span: 2, b: true }, ...scoreCells()]);

  const groups = (rp.evalGroups ?? '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const levels: Array<[string, string]> = [
    ['4.51 - 5.00', 'มีความพึงพอใจในระดับมากที่สุด'],
    ['3.51 - 4.50', 'มีความพึงพอใจในระดับมาก'],
    ['2.51 - 3.50', 'มีความพึงพอใจในระดับปานกลาง'],
    ['1.51 - 2.50', 'มีความพึงพอใจในระดับน้อย'],
    ['1.00 - 1.50', 'มีความพึงพอใจในระดับน้อยที่สุด'],
  ];
  const evaluation: Block[] = [
    center([b(`แบบสำรวจความพึงพอใจ การจัด${activityFull(ctx)}`)]),
    center([b(`${ctx.c.schoolName} ${rp.evalSubtitle?.trim() || `ปีการศึกษา ${rec.academicYear}`}`)]),
    center('-'.repeat(90)),
    p([b('คำชี้แจง'), ' ขอความร่วมมือตอบแบบสำรวจตามความเป็นจริง เพื่อนำผลการประเมินไปใช้ในการปรับปรุงและพัฒนางานต่อไป']),
    p(['โปรดทำเครื่องหมาย ', r('✓', { sym: true }), ' ลงในช่องที่ตรงกับระดับความพึงพอใจของท่านมากที่สุด'], { left: 1.3 }),
    ...(groups.length
      ? [
          p([b('ส่วนที่ 1 ข้อมูลทั่วไป'), ' สถานะผู้ตอบแบบสำรวจ']),
          p(groups.flatMap((g) => [box(false), ` ${g}    `]), { left: 1.3 }),
        ]
      : []),
    p([b(`ส่วนที่ ${groups.length ? 2 : 1} ความพึงพอใจต่อการจัดกิจกรรม`)]),
    p('ระดับการประเมิน: 5 = มากที่สุด, 4 = มาก, 3 = ปานกลาง, 2 = น้อย, 1 = น้อยที่สุด', { left: 1.3 }),
    { kind: 'table', widths: [1.1, 0, 1.0, 1.0, 1.0, 1.0, 1.0], total: 16.5, size: n > 10 ? 13 : 14, headerRows: 2, rows },
    space(2),
    p([b(`ส่วนที่ ${groups.length ? 3 : 2} ข้อเสนอแนะเพิ่มเติม`)]),
    p(`สิ่งที่พึงพอใจ/จุดเด่นที่ควรจัดให้มีต่อไป${'.'.repeat(70)}`, { left: 1.3 }),
    p(`สิ่งที่ควรปรับปรุงและพัฒนา${'.'.repeat(88)}`, { left: 1.3 }),
    p(`ข้อเสนอแนะอื่นๆ${'.'.repeat(102)}`, { left: 1.3 }),
    space(2),
    p([b('สรุปผลการประเมินโดยเฉลี่ย'), ` ( ผลรวมทุกช่องหารด้วย ${n} ) = ${'.'.repeat(50)}`]),
    {
      kind: 'table',
      widths: [1.2, 5.6, 7.5],
      total: 14.3,
      indent: 1.2,
      borders: 'none',
      rows: levels.map(([range, text]) => [
        { content: '(     )', align: 'center' },
        { content: `คะแนนเฉลี่ยระหว่าง  ${range}` },
        { content: text },
      ]),
    },
    space(4),
    center([b('ภาคผนวก', { size: 18 })]),
    ...['1. โครงการที่ได้รับอนุมัติ', '2. คำสั่งคณะกรรมการดำเนินงานโครงการ', '3. เอกสารที่เกี่ยวข้องกับโครงการ/กิจกรรม เช่น'].map((t) => p(t, { left: 1.6, size: 14 })),
    ...[
      '- รายงานการประชุมวางแผนการดำเนินโครงการ',
      '- หนังสือติดต่อ/หนังสือขอความร่วมมือ',
      '- เอกสารประกอบการฝึกอบรม สัมมนา เอกสารที่แจกในโครงการ',
      '- รายชื่อผู้เข้าร่วมโครงการ/ใบลงทะเบียน',
      '- ฯลฯ',
    ].map((t) => p(t, { left: 3.2, size: 14 })),
    ...['4. แบบประเมินความพึงพอใจ / สรุปแบบประเมิน', '5. ภาพประกอบโครงการ ประมาณ 6 รูป'].map((t) => p(t, { left: 1.6, size: 14 })),
    p('- มีคำบรรยายใต้ภาพ (2 ภาพต่อ 1 หน้า)', { left: 3.2, size: 14 }),
    p('6. อื่นๆ ที่เกี่ยวข้อง', { left: 1.6, size: 14 }),
    space(2),
    p([b('สรุปโครงการ/กิจกรรมทำ 2 ชุด')], { size: 14 }),
    p('ชุดที่ 1 ให้เก็บไว้ที่งานแผนงาน    ชุดที่ 2 ผู้รับผิดชอบโครงการ/กิจกรรม', { left: 1.6, size: 14 }),
  ];
  return [{ blocks: evaluation }];
}

/** สรุปข้อมูลจากค่าเฉลี่ย (ข้อที่สูงสุด 2 อันดับ) */
function evalNarrative(ev: ReturnType<typeof evalSummary>, respondents?: number): Block[] {
  const sorted = [...ev.valid].sort((a, b) => b.mean - a.mean);
  const idx = (x: (typeof sorted)[number]) => ev.rows.indexOf(x) + 1;
  const top = sorted[0];
  const second = sorted.find((x) => x !== top && x.mean < top.mean) ?? sorted[1];
  const level = satisfactionLevel(ev.overall);
  const who = respondents ? `จากผู้ตอบแบบสำรวจ ${respondents} คน ` : '';
  const text =
    `${who}ผู้ตอบแบบสำรวจมีความพึงพอใจอยู่ในระดับ "${level}" โดยมีคะแนนเฉลี่ยภาพรวม ${ev.overall.toFixed(2)} ` +
    (top ? `หัวข้อที่ได้รับคะแนนความพึงพอใจสูงสุด คือ ${top.text} (ข้อ ${idx(top)}) ค่าเฉลี่ย ${top.mean.toFixed(2)}` : '') +
    (second ? ` รองลงมาคือ ${second.text} (ข้อ ${idx(second)}) ค่าเฉลี่ย ${second.mean.toFixed(2)}` : '');
  return [space(10), p('สรุปข้อมูลจากค่าเฉลี่ย:'), para(text)];
}

/** ตารางสรุปข้อมูลการเข้าร่วมกิจกรรมรายชั้น */
function attendanceBlocks(att: Array<{ level: string; total: number; attended: number }>): Block[] {
  const pct = (a: number, t: number) => (t ? ((a * 100) / t).toFixed(2) : '-');
  const total = att.reduce((s, a) => s + (a.total || 0), 0);
  const came = att.reduce((s, a) => s + (a.attended || 0), 0);
  const rows: CellDef[][] = [
    ['ระดับชั้น', 'จำนวนเป้าหมาย/รายชื่อ\n(คน)', 'จำนวนผู้เข้าร่วมที่มาลงชื่อ\n(คน)', 'คิดเป็นร้อยละ\n(%)'].map((t, i) => ({ content: t, b: true, align: i ? ('center' as const) : ('left' as const), v: 'center' as const })),
    ...att.map((a) => [
      { content: `ชั้น${a.level}` },
      { content: String(a.total), align: 'center' as const },
      { content: String(a.attended), align: 'center' as const },
      { content: pct(a.attended, a.total), align: 'center' as const },
    ]),
    [
      { content: 'รวมภาพรวมทั้งหมด', b: true },
      { content: String(total), b: true, align: 'center' },
      { content: String(came), b: true, align: 'center' },
      { content: pct(came, total), b: true, align: 'center' },
    ],
  ];
  const best = [...att].filter((a) => a.total).sort((a, b) => b.attended / b.total - a.attended / a.total);
  const full = best.filter((a) => a.attended === a.total);
  const note = full.length
    ? `ชั้น${full.map((a) => a.level).join(' และชั้น')} ${full.length > 1 ? 'เป็นระดับชั้นที่' : 'เป็นเพียงระดับชั้นเดียวที่'}มีผู้เข้าร่วมครบคิดเป็น 100% ในขณะที่ภาพรวมของทั้งโรงเรียนมีผู้เข้าร่วมกิจกรรมอยู่ที่ร้อยละ ${pct(came, total)}`
    : `ภาพรวมของทั้งโรงเรียนมีผู้เข้าร่วมกิจกรรมร้อยละ ${pct(came, total)} ระดับชั้นที่มีผู้เข้าร่วมสูงสุดคือชั้น${best[0]?.level ?? ''}`;
  return [
    space(20),
    p('ตารางสรุปข้อมูลผู้เข้าร่วมกิจกรรม'),
    { kind: 'table', widths: [0, 4.2, 4.6, 3.0], total: 16.5, size: 15, headerRows: 1, rows },
    space(6),
    p([b('หมายเหตุ:', { size: 14 }), r(` ${note}`, { size: 14 })], { align: 'justify' }),
  ];
}

/** หน้าแนบเอกสารสแกน หน้าละ 1 ภาพ */
function scanPages(scans: Array<{ src: string; caption: string }>): DocPage[] {
  return scans.map((sc) => ({
    blocks: [
      ...(sc.caption.trim() ? [center([b(sc.caption.trim())])] : []),
      space(4),
      { kind: 'img', src: sc.src, widthCm: 16.5, heightCm: sc.caption.trim() ? 24.5 : 25.5, align: 'center' } as Block,
    ],
  }));
}

// ---------------------------------------------------------------------------
// (24) ภาคผนวก: สรุปแบบประเมิน + ภาพกิจกรรม (2 ภาพ/หน้า "ภาพที่ N ...")
// ---------------------------------------------------------------------------

function doc24(ctx: DocCtx): DocPage[] {
  const { rp } = ctx;
  const pages: DocPage[] = [];
  const ev = evalSummary(evalItemsOf(rp), rp.evalMeans ?? []);
  const hasTable = ev.valid.length > 0;
  // แยกหน้าปกภาคผนวกออกจากหน้าตารางสรุปแบบประเมิน เพื่อไม่ให้ตารางล้นหน้าแรก
  pages.push({ blocks: [space(260), center([b('ภาคผนวก', { size: 36 })])] });
  if (hasTable) {
    const rows: CellDef[][] = [
      [
        { content: 'ข้อที่', align: 'center', v: 'center' },
        { content: 'รายการประเมิน', align: 'center', v: 'center' },
        { content: 'ค่าเฉลี่ย\n(เต็ม 5)', align: 'center', v: 'center' },
        { content: 'ระดับความ\nพึงพอใจ', align: 'center', v: 'center' },
      ],
      ...ev.rows.map((x, i) => [
        { content: String(i + 1), align: 'center' as const },
        { content: x.text },
        { content: Number.isFinite(x.mean) ? x.mean.toFixed(2) : '', align: 'center' as const },
        { content: Number.isFinite(x.mean) ? satisfactionLevel(x.mean) : '', align: 'center' as const },
      ]),
      [
        { content: 'ภาพรวมของค่าเฉลี่ยทุกหัวข้อ', span: 2, align: 'center', b: true },
        { content: ev.overall.toFixed(2), align: 'center', b: true },
        { content: satisfactionLevel(ev.overall), align: 'center', b: true },
      ],
    ];
    pages.push({
      blocks: [
        p('สรุปแบบประเมินความพึงพอใจ ดังตาราง'),
        { kind: 'table', widths: [1.1, 0, 2.4, 2.4], total: 16.5, size: 14, headerRows: 1, rows },
        p(`(หมายเหตุ: เกณฑ์การแปลผล ค่าเฉลี่ย ${satisfactionRange(ev.overall)} แปลผลว่าอยู่ในระดับ "${satisfactionLevel(ev.overall)}")`, { size: 14, align: 'center' }),
        ...evalNarrative(ev, rp.evalRespondents),
      ],
    });
  }
  const att = (rp.attendance ?? []).filter((a) => a.level.trim());
  if (att.length) pages.push({ blocks: attendanceBlocks(att) });

  const photos = rp.photos.length ? rp.photos : [];
  if (!photos.length) {
    pages.push({
      blocks: [
        space(20),
        { kind: 'placeholder', text: 'ติดภาพกิจกรรม', widthCm: 13.5, heightCm: 9.5, align: 'center' },
        center('ภาพที่ 1 ...................................................................', { before: 4 }),
        space(14),
        { kind: 'placeholder', text: 'ติดภาพกิจกรรม', widthCm: 13.5, heightCm: 9.5, align: 'center' },
        center('ภาพที่ 2 ...................................................................', { before: 4 }),
      ],
    });
    return [...pages, ...scanPages(rp.appendixScans ?? [])];
  }
  for (let i = 0; i < photos.length; i += 2) {
    const blocks: Block[] = [space(20)];
    photos.slice(i, i + 2).forEach((ph, k) => {
      if (k) blocks.push(space(6));
      blocks.push({ kind: 'img', src: ph.src, widthCm: 13.5, heightCm: 10, align: 'center' });
      blocks.push(center(`ภาพที่ ${i + k + 1} ${ph.caption}`.trim(), { before: 2 }));
    });
    pages.push({ blocks });
  }
  return [...pages, ...scanPages(rp.appendixScans ?? [])];
}

export const REPORT_BUILDERS = { doc20, doc21, doc22, doc23, doc24 };

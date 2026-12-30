// ============================================================================
// หน้าพิมพ์ชุดเอกสาร A4 — ตามแบบฟอร์มโรงเรียนบ้านคลองมดแดง
// แบบฟอร์มอยู่ที่ documents/forms.ts (ใช้ร่วมกับไฟล์ Word)
// ============================================================================

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckSquare, FileDown, Pencil, Printer, Square } from 'lucide-react';
import type { ProcurementRecord, Project, SchoolConfig, Vendor } from './types/procurement.ts';
import { type BudgetBalance, formatMoney } from './utils/thaiFormatters.ts';
import { buildDocCtx } from './utils/docContext.ts';
import { type FormStage, STAGE_LABEL, buildPages, formsFor } from './documents/forms.ts';
import { renderPagesHtml } from './documents/htmlRender.tsx';

/** ชื่อไฟล์แต่ละช่วง */
const STAGE_FILE: Record<FormStage, string> = { before: 'ขออนุญาต', procure: 'ชุดเบิก', after: 'สรุปกิจกรรม' };

export interface DocumentPrintViewProps {
  record: ProcurementRecord;
  config: SchoolConfig;
  vendor: Vendor | undefined;
  project: Project | undefined;
  budget: BudgetBalance | null;
  /** ยอดใช้จ่ายรวมของกิจกรรมนี้ */
  activitySpent?: number;
  /** เปิดหน้าพิมพ์โดยเลือกเอกสารเฉพาะช่วงนี้ */
  initialStage?: FormStage;
  canEdit?: boolean;
  /** ซ่อนสำเนาบัตรประชาชนผู้ขาย/ผู้สำรองจ่ายเมื่อไม่ใช่เจ้าหน้าที่พัสดุหรือผู้สร้างชุดนี้ */
  canViewIdCard?: boolean;
  onChange: (r: ProcurementRecord) => void;
  onBack: () => void;
  onEdit: () => void;
}

export default function DocumentPrintView({
  record,
  config,
  vendor,
  project,
  budget,
  activitySpent,
  initialStage,
  canEdit = true,
  canViewIdCard = true,
  onChange,
  onBack,
  onEdit,
}: DocumentPrintViewProps) {
  const safeRecord = useMemo(
    () => (canViewIdCard ? record : { ...record, idCardImage: '' }),
    [record, canViewIdCard],
  );
  const ctx = useMemo(
    () => buildDocCtx(safeRecord, config, vendor, project, budget, activitySpent),
    [safeRecord, config, vendor, project, budget, activitySpent],
  );
  const forms = useMemo(() => formsFor(ctx), [ctx]);
  const [selected, setSelected] = useState<Set<number>>(
    () => new Set(forms.filter((f) => (initialStage ? f.stage === initialStage : f.stage !== 'after') && !f.optional).map((f) => f.id)),
  );
  const [exporting, setExporting] = useState(false);

  // ประเภทงานเปลี่ยน → รายการเอกสารเปลี่ยน: ตัดตัวที่ไม่ใช้ เติมใบเบิก/ทะเบียนคุมที่เพิ่มเข้ามา
  const prevForms = useRef(forms.map((f) => f.id));
  useEffect(() => {
    const before = prevForms.current;
    prevForms.current = forms.map((f) => f.id);
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => forms.some((f) => f.id === id)));
      const procuring = forms.some((f) => f.stage === 'procure' && prev.has(f.id));
      if (procuring) for (const f of forms) if (!before.includes(f.id)) next.add(f.id);
      return next;
    });
  }, [forms]);

  const ids = forms.filter((f) => selected.has(f.id)).map((f) => f.id);
  const idKey = ids.join(',');
  const pages = useMemo(() => buildPages(ctx, idKey ? idKey.split(',').map(Number) : []), [ctx, idKey]);

  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allOn = forms.every((f) => selected.has(f.id));

  const exportWord = async () => {
    setExporting(true);
    try {
      const { pagesToDocx, downloadBlob } = await import('./documents/docxRender.ts');
      const safe = `${ctx.t.action}${record.title || 'ชุดเอกสาร'}`.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80).trim();
      // แยกไฟล์ตามช่วง: 1 ขออนุญาต / 2 ชุดเบิก / 3 สรุปกิจกรรม (ห้ามรวมเล่มเดียว)
      for (const [i, st] of (['before', 'procure', 'after'] as FormStage[]).entries()) {
        const stIds = forms.filter((f) => f.stage === st && selected.has(f.id)).map((f) => f.id);
        if (!stIds.length) continue;
        const blob = await pagesToDocx(buildPages(ctx, stIds), { title: `${STAGE_FILE[st]} ${safe}`, creator: config.schoolName });
        downloadBlob(blob, `${i + 1}-${STAGE_FILE[st]}-${safe}.docx`);
        await new Promise((r) => setTimeout(r, 400));
      }
    } catch (e) {
      console.error(e);
      window.alert('สร้างไฟล์ Word ไม่สำเร็จ: ' + (e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="proc-print-active min-h-screen rounded-2xl bg-stone-300 font-sans print:min-h-0 print:bg-white">
      <div className="no-print sticky top-0 z-20 rounded-t-2xl border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          <button type="button" onClick={onBack} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-slate-600 hover:bg-slate-100">
            <ArrowLeft size={16} /> กลับรายการ
          </button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold">
              {ctx.t.action}
              {record.title || 'ไม่มีชื่องาน'}
            </div>
            <div className="text-xs text-slate-500">
              {formatMoney(ctx.s.grandTotal)} บาท · {vendor?.name ?? (record.type === 'ADVANCE_BUY' ? (record.advancePayer?.name || 'สำรองจ่าย') : 'ยังไม่เลือกผู้ขาย')}
            </div>
          </div>
          {canEdit && (
            <>
              {record.type !== 'ADVANCE_BUY' && (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <span className="text-slate-500">ใบเสนอราคา</span>
                    <select
                      value={record.quotationForm}
                      onChange={(e) => onChange({ ...record, quotationForm: e.target.value as ProcurementRecord['quotationForm'] })}
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    >
                      <option value="SCHOOL_WRITTEN">ฟอร์มเขียนที่โรงเรียน</option>
                      <option value="STANDARD">แบบเสนอราคา (ข้อ 1–4)</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <span className="text-slate-500">รายงานผล (.2) เรียน</span>
                    <select
                      value={record.reportRecipient}
                      onChange={(e) => onChange({ ...record, reportRecipient: e.target.value as ProcurementRecord['reportRecipient'] })}
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    >
                      <option value="HEAD_OFFICER">หัวหน้าเจ้าหน้าที่</option>
                      <option value="DIRECTOR">ผู้อำนวยการโรงเรียน</option>
                    </select>
                  </label>
                </>
              )}
              <label className="flex items-center gap-2 text-sm" title="ปิด = เว้นช่องวันที่ให้เขียนด้วยมือ ตามแบบฟอร์มโรงเรียน">
                <input
                  type="checkbox"
                  checked={!!record.printDates}
                  onChange={(e) => onChange({ ...record, printDates: e.target.checked })}
                  className="size-4 accent-teal-700"
                />
                <span className="text-slate-600">พิมพ์วันที่</span>
              </label>
              <button type="button" onClick={onEdit} className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50">
                <Pencil size={15} /> แก้ไขข้อมูล
              </button>
            </>
          )}
          <button
            type="button"
            onClick={exportWord}
            disabled={ids.length === 0 || exporting}
            className="flex items-center gap-1.5 rounded-lg border border-teal-700 bg-white px-3 py-1.5 text-sm font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-50"
          >
            <FileDown size={15} /> {exporting ? 'กำลังสร้าง…' : 'ดาวน์โหลด Word (แยก 3 ไฟล์)'}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={ids.length === 0}
            className="flex items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-teal-800 disabled:opacity-50"
          >
            <Printer size={15} /> พิมพ์ ({ids.length} รายการ)
          </button>
        </div>
        <div className="mx-auto max-w-7xl space-y-2 px-4 pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500">เลือกชุด:</span>
            {(['before', 'procure', 'after'] as FormStage[]).map((st) => (
              <button
                type="button"
                key={st}
                onClick={() => setSelected(new Set(forms.filter((f) => f.stage === st && !f.optional).map((f) => f.id)))}
                className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200"
              >
                {STAGE_LABEL[st]}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSelected(allOn ? new Set() : new Set(forms.map((f) => f.id)))}
              className="rounded-full border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {allOn ? 'ไม่เลือกทั้งหมด' : 'ทั้งหมด'}
            </button>
          </div>
          {(['before', 'procure', 'after'] as FormStage[]).map((st) => (
            <div key={st} className="flex flex-wrap items-center gap-1.5">
              <span className="w-full text-[11px] font-semibold uppercase tracking-wide text-slate-400 sm:w-44">{STAGE_LABEL[st]}</span>
              {forms
                .filter((f) => f.stage === st)
                .map((f) => {
                  const on = selected.has(f.id);
                  return (
                    <button
                      type="button"
                      key={f.id}
                      onClick={() => toggle(f.id)}
                      className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition ${
                        on ? 'border-teal-700 bg-teal-50 text-teal-900' : 'border-slate-300 text-slate-500 hover:bg-slate-50'
                      }`}
                    >
                      {on ? <CheckSquare size={13} /> : <Square size={13} />}
                      {f.label(ctx.t)}
                    </button>
                  );
                })}
            </div>
          ))}
        </div>
      </div>

      <div className="doc-stage">
        {renderPagesHtml(pages, 'doc')}
        {ids.length === 0 && <p className="no-print py-20 text-center text-slate-600">เลือกเอกสารที่ต้องการพิมพ์จากแถบด้านบน</p>}
      </div>
    </div>
  );
}

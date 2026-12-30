// ============================================================================
// การตรวจสอบพัสดุประจำปี เสนอ ผอ. (Annual Stocktake Report)
// - ตรวจนับครุภัณฑ์ทุกรายการ (ใช้งานได้ / ชำรุด / เสื่อมสภาพ / ไม่พบ / ไม่จำเป็นต้องใช้)
// - ตรวจนับวัสดุคงคลังเทียบยอดบัญชี (ขาด/เกิน)
// - พิมพ์รายงานผลการตรวจสอบพัสดุประจำปี A4 + Word (.docx) + CSV เสนอ ผอ.
// ============================================================================

import { useMemo, useState } from 'react';
import {
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  Plus,
  Printer,
  Save,
  Trash2,
} from 'lucide-react';
import { SCHOOL_NAME } from '../../config/siteLinks';
import { WordExportButton } from '../../components/print/Official';
import { downloadCsvReport, makeSectionedReportRows } from '../../utils/csvReport';
import { usePersonnel } from '../../utils/usePersonnel';
import { type SchoolConfig, todayISO } from '../types/procurement.ts';
import { computeAuditProgress, computeMaterialFiscalSummary, summarizeAudit } from './inventoryUtils.ts';
import OfficialSuppliesDoc from './OfficialSuppliesDocs.tsx';
import { SUPPLIES_FORMS, type SuppliesFormId } from './suppliesFormsMeta.ts';
import {
  AUDIT_CONDITION_LABEL,
  type AnnualAudit,
  type AuditAssetCondition,
} from './types.ts';
import type { InventoryStore } from './useInventoryStore.ts';

interface AnnualAuditTabProps {
  store: InventoryStore;
  config: SchoolConfig;
  fiscalYear: string;
  onChangeFiscalYear: (fy: string) => void;
  canManage: boolean;
  currentUser: { name: string; email: string };
  onNotify: (msg: string) => void;
}

const AUDIT_STATUS_LABEL: Record<AnnualAudit['status'], string> = {
  in_progress: 'อยู่ระหว่างตรวจนับ',
  submitted: 'เสนอรายงานต่อ ผอ. แล้ว',
  acknowledged: 'ผอ. รับทราบ/อนุมัติแล้ว',
};

function makeDefaultAudit(fiscalYear: string, config: SchoolConfig): AnnualAudit {
  return {
    id: `audit_${fiscalYear}`,
    fiscalYear,
    auditDate: todayISO(),
    orderNo: '',
    orderDate: '',
    committee: [
      { name: config.generalAdminHead.name || '', position: config.generalAdminHead.position || 'ครู', role: 'ประธานกรรมการ' },
      { name: config.planHead.name || '', position: config.planHead.position || 'ครู', role: 'กรรมการ' },
      { name: '', position: 'ครู', role: 'กรรมการและเลขานุการ' },
    ],
    assetChecks: {},
    materialChecks: {},
    summaryNote: 'คณะกรรมการตรวจสอบพัสดุประจำปี ได้ดำเนินการตรวจสอบการรับ-จ่ายพัสดุ และตรวจนับพัสดุคงเหลือประจำปีงบประมาณเรียบร้อยแล้ว',
    status: 'in_progress',
    directorNote: '',
    updatedAt: new Date().toISOString(),
  };
}

export default function AnnualAuditTab({
  store,
  config,
  fiscalYear,
  onChangeFiscalYear,
  canManage,
  currentUser,
  onNotify,
}: AnnualAuditTabProps) {
  const personnel = usePersonnel();
  const { assets, materials, stockLogs, audits } = store;

  const activeAssets = useMemo(() => assets.filter((a) => a.status !== 'disposed'), [assets]);
  const activeMaterials = useMemo(() => materials.filter((m) => !m.archived), [materials]);
  const materialClosingQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of activeMaterials) {
      map.set(m.id, computeMaterialFiscalSummary(m, stockLogs, fiscalYear).closingQty);
    }
    return map;
  }, [activeMaterials, stockLogs, fiscalYear]);

  const existingAudit = useMemo(() => audits.find((a) => a.fiscalYear === fiscalYear || a.id === `audit_${fiscalYear}`), [audits, fiscalYear]);

  const [localDraft, setLocalDraft] = useState<AnnualAudit | null>(null);
  const [printDocId, setPrintDocId] = useState<SuppliesFormId | null>(null);

  const baseAudit = useMemo(
    () => existingAudit ?? makeDefaultAudit(fiscalYear, config),
    [existingAudit, fiscalYear, config],
  );
  const draft = localDraft?.fiscalYear === fiscalYear ? localDraft : baseAudit;

  const stats = useMemo(() => summarizeAudit(assets, materials, draft, stockLogs, fiscalYear), [assets, materials, draft, stockLogs, fiscalYear]);
  const progress = useMemo(() => computeAuditProgress(draft, assets, materials, stockLogs, fiscalYear), [draft, assets, materials, stockLogs, fiscalYear]);
  const annualDocs = useMemo(() => SUPPLIES_FORMS.filter((f) => f.group === 'annual'), []);

  const updateDraft = (updater: (prev: AnnualAudit) => AnnualAudit) => {
    setLocalDraft((prev) => {
      const current = prev?.fiscalYear === fiscalYear ? prev : structuredClone(baseAudit);
      return { ...updater(current), fiscalYear };
    });
  };

  const setAssetCondition = (assetId: string, condition: AuditAssetCondition | '') => {
    updateDraft((prev) => {
      const nextChecks = { ...prev.assetChecks };
      if (!condition) {
        delete nextChecks[assetId];
      } else {
        nextChecks[assetId] = {
          ...(nextChecks[assetId] ?? {}),
          condition,
          checkedAt: todayISO(),
        };
      }
      return { ...prev, assetChecks: nextChecks };
    });
  };

  const setAssetNote = (assetId: string, note: string) => {
    updateDraft((prev) => ({
      ...prev,
      assetChecks: {
        ...prev.assetChecks,
        [assetId]: {
          condition: prev.assetChecks[assetId]?.condition ?? 'good',
          note,
          checkedAt: todayISO(),
        },
      },
    }));
  };

  const setMaterialCount = (materialId: string, rawValue: string) => {
    updateDraft((prev) => {
      const nextChecks = { ...prev.materialChecks };
      if (rawValue.trim() === '') {
        delete nextChecks[materialId];
      } else {
        nextChecks[materialId] = {
          ...(nextChecks[materialId] ?? {}),
          countedQty: Math.max(0, Number(rawValue) || 0),
          checkedAt: todayISO(),
        };
      }
      return { ...prev, materialChecks: nextChecks };
    });
  };

  const setMaterialNote = (materialId: string, note: string) => {
    updateDraft((prev) => ({
      ...prev,
      materialChecks: {
        ...prev.materialChecks,
        [materialId]: {
          countedQty: prev.materialChecks[materialId]?.countedQty ?? 0,
          note,
          checkedAt: todayISO(),
        },
      },
    }));
  };

  const markAllAssetsGood = () => {
    const checks: AnnualAudit['assetChecks'] = { ...draft.assetChecks };
    const today = todayISO();
    for (const a of activeAssets) {
      checks[a.id] = {
        condition: a.status === 'damaged' ? 'damaged' : 'good',
        note: checks[a.id]?.note || (a.status === 'repairing' ? 'อยู่ระหว่างส่งซ่อม' : ''),
        checkedAt: today,
      };
    }
    updateDraft((prev) => ({ ...prev, assetChecks: checks }));
  };

  const markAllMaterialsMatch = () => {
    const checks: AnnualAudit['materialChecks'] = { ...draft.materialChecks };
    const today = todayISO();
    for (const m of activeMaterials) {
      checks[m.id] = {
        countedQty: materialClosingQtyMap.get(m.id) ?? m.quantityOnHand,
        note: checks[m.id]?.note || '',
        checkedAt: today,
      };
    }
    updateDraft((prev) => ({ ...prev, materialChecks: checks }));
  };

  const handleSave = async (nextStatus?: AnnualAudit['status']) => {
    const toSave: AnnualAudit = {
      ...draft,
      id: `audit_${fiscalYear}`,
      fiscalYear,
      status: nextStatus ?? draft.status,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser.name,
    };
    await store.saveAudit(toSave);
    setLocalDraft(null);
    onNotify(`บันทึกผลตรวจสอบพัสดุประจำปีงบประมาณ ${fiscalYear} เรียบร้อยแล้ว`);
  };

  const exportCsv = () => {
    const rows = makeSectionedReportRows({
      title: `รายงานผลการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. ${fiscalYear}`,
      subtitle: config.schoolName || SCHOOL_NAME,
      meta: [
        ['วันที่ตรวจสอบ', draft.auditDate, 'คำสั่งแต่งตั้งเลขที่', draft.orderNo || '-'],
        ['สถานะรายงาน', AUDIT_STATUS_LABEL[draft.status]],
      ],
      sections: [
        {
          title: 'ส่วนที่ 1: ผลการตรวจสอบครุภัณฑ์',
          headers: ['เลขทะเบียนครุภัณฑ์', 'ชื่อรายการ', 'สถานที่ตั้ง', 'ผู้ดูแล', 'มูลค่า (บาท)', 'ผลการตรวจนับ', 'หมายเหตุ'],
          rows: activeAssets.map((a) => {
            const chk = draft.assetChecks[a.id];
            return [
              a.assetCode,
              a.name,
              a.location,
              a.custodianName,
              a.quantity * a.unitPrice,
              chk ? AUDIT_CONDITION_LABEL[chk.condition] : 'ยังไม่ได้ตรวจนับ',
              chk?.note || '',
            ];
          }),
        },
        {
          title: 'ส่วนที่ 2: ผลการตรวจสอบวัสดุคงคลัง',
          headers: ['รหัสวัสดุ', 'ชื่อรายการ', 'หน่วย', 'คงเหลือตามบัญชี', 'นับได้จริง', 'ผลต่าง', 'หมายเหตุ'],
          rows: activeMaterials.map((m) => {
            const chk = draft.materialChecks[m.id];
            const diff = chk ? chk.countedQty - m.quantityOnHand : 0;
            return [
              m.code,
              m.name,
              m.unit,
              m.quantityOnHand,
              chk ? chk.countedQty : '',
              chk ? diff : '',
              chk?.note || '',
            ];
          }),
        },
      ],
    });
    downloadCsvReport(`ตรวจนับพัสดุประจำปี-${fiscalYear}`, rows);
    onNotify('ส่งออก CSV รายงานตรวจนับพัสดุประจำปีแล้ว');
  };

  if (printDocId) {
    const activeDocMeta = annualDocs.find((f) => f.id === printDocId) ?? annualDocs[5];
    return (
      <div>
        <div className="no-print" style={printToolbarStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setPrintDocId(null)} style={btnSecondary}>
              ← กลับหน้าตรวจนับประจำปี
            </button>
            <select
              value={printDocId}
              onChange={(e) => setPrintDocId(e.target.value as SuppliesFormId)}
              style={{ ...inputStyle, width: 'auto', fontWeight: 800 }}
            >
              {annualDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <WordExportButton
              fileName={activeDocMeta.fileName(fiscalYear)}
              selector="#annual-audit-official-doc"
              landscape={activeDocMeta.landscape}
              label="ดาวน์โหลด Word (.docx)"
            />
            <button type="button" onClick={() => window.print()} style={btnPrimary}>
              <Printer size={15} /> พิมพ์ / บันทึก PDF
            </button>
          </div>
        </div>

        <OfficialSuppliesDoc
          formId={printDocId}
          docElementId="annual-audit-official-doc"
          fiscalYear={fiscalYear}
          store={store}
          config={config}
          auditOverride={draft}
        />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Top Control & KPI Card */}
      <div style={cardStyle}>
        <div style={cardHeaderStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>
              <ClipboardCheck size={19} color="#0F766E" /> ตรวจนับพัสดุประจำปี (เสนอ ผอ.)
            </span>
            <select
              value={fiscalYear}
              onChange={(e) => {
                setLocalDraft(null);
                onChangeFiscalYear(e.target.value);
              }}
              style={{ ...inputStyle, width: 'auto', fontWeight: 800 }}
            >
              {['2568', '2569', '2570', '2571'].map((y) => (
                <option key={y} value={y}>
                  ปีงบประมาณ พ.ศ. {y}
                </option>
              ))}
            </select>
            <span
              style={{
                padding: '3px 10px',
                borderRadius: 999,
                fontSize: '0.75rem',
                fontWeight: 800,
                background: draft.status === 'acknowledged' ? '#ECFDF5' : draft.status === 'submitted' ? '#EFF6FF' : '#FFFBEB',
                color: draft.status === 'acknowledged' ? '#047857' : draft.status === 'submitted' ? '#1D4ED8' : '#B45309',
              }}
            >
              {AUDIT_STATUS_LABEL[draft.status]} · คืบหน้า {progress.percent}% ({progress.completedSteps}/{progress.totalSteps})
            </span>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" onClick={() => setPrintDocId('audit_6_report_memo')} style={btnSecondary}>
              <Printer size={15} /> พิมพ์/Word เสนอ ผอ. (8 เอกสาร)
            </button>
            <button type="button" onClick={exportCsv} style={btnSecondary}>
              <Download size={15} /> CSV
            </button>
            {canManage && (
              <>
                <button type="button" onClick={() => void handleSave()} style={btnPrimary}>
                  <Save size={15} /> บันทึกผลตรวจนับ
                </button>
                {draft.status === 'in_progress' && (
                  <button
                    type="button"
                    onClick={() => void handleSave('submitted')}
                    style={{ ...btnPrimary, background: '#1D4ED8' }}
                  >
                    เสนอ ผอ.
                  </button>
                )}
                {draft.status === 'submitted' && (
                  <button
                    type="button"
                    onClick={() => void handleSave('acknowledged')}
                    style={{ ...btnPrimary, background: '#047857' }}
                  >
                    ผอ. รับทราบแล้ว
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Summary Stats */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, padding: 16, background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
          <MiniStat label="ครุภัณฑ์ตรวจแล้ว" value={`${stats.assetsChecked} / ${stats.assetsTotal}`} color="#0F766E" />
          <MiniStat label="ใช้งานได้ปกติ" value={`${stats.goodCount} รายการ`} color="#047857" />
          <MiniStat label="ชำรุด / เสื่อมสภาพ / ไม่พบ" value={`${stats.damagedCount + stats.deterioratedCount + stats.notFoundCount} รายการ`} color="#B45309" />
          <MiniStat label="วัสดุตรวจแล้ว" value={`${stats.materialsChecked} / ${stats.materialsTotal}`} color="#1D4ED8" />
          <MiniStat label="วัสดุพบผลต่าง" value={`${stats.materialsDiscrepancy} รายการ`} color={stats.materialsDiscrepancy > 0 ? '#DC2626' : '#047857'} />
        </div>

        {/* 5-Step Progress Strip + 8 Annual Documents Quick Launcher */}
        <div style={{ padding: '12px 18px', borderBottom: '1px solid #E2E8F0', background: '#FFFFFF' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            {progress.steps.map((s) => (
              <span
                key={s.key}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '4px 10px',
                  borderRadius: 999,
                  fontSize: '0.74rem',
                  fontWeight: 800,
                  background: s.done ? '#ECFDF5' : '#F1F5F9',
                  color: s.done ? '#047857' : '#64748B',
                  border: `1px solid ${s.done ? '#A7F3D0' : '#E2E8F0'}`,
                }}
              >
                <CheckCircle2 size={13} color={s.done ? '#10B981' : '#94A3B8'} />
                {s.label}
              </span>
            ))}
          </div>
          <div style={{ fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: 6 }}>
            เอกสารตรวจสอบพัสดุประจำปีครบชุด 8 ฉบับ (กดเพื่อดูตัวอย่าง พิมพ์ หรือดาวน์โหลด Word .docx):
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))', gap: 6 }}>
            {annualDocs.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setPrintDocId(d.id)}
                style={{
                  textAlign: 'left',
                  padding: '7px 10px',
                  borderRadius: 9,
                  border: '1px solid #CBD5E1',
                  background: '#F8FAFC',
                  color: '#0F172A',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <FileText size={14} color="#BE123C" style={{ flexShrink: 0 }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.title}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Order & Committee Info */}
        <div style={{ padding: 18, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 12 }}>
          <label style={labelCol}>
            <span style={labelTxt}>เลขบันทึกเสนอแต่งตั้ง (ฉบับ 1)</span>
            <input
              disabled={!canManage}
              value={draft.proposalMemoNo || ''}
              onChange={(e) => updateDraft((p) => ({ ...p, proposalMemoNo: e.target.value }))}
              placeholder="เช่น พด.01/2570"
              style={inputStyle}
            />
          </label>
          <label style={labelCol}>
            <span style={labelTxt}>คำสั่งแต่งตั้งกรรมการเลขที่ (ฉบับ 2)</span>
            <input
              disabled={!canManage}
              value={draft.orderNo}
              onChange={(e) => updateDraft((p) => ({ ...p, orderNo: e.target.value }))}
              placeholder="เช่น 125/2570"
              style={inputStyle}
            />
          </label>
          <label style={labelCol}>
            <span style={labelTxt}>ลงวันที่คำสั่ง</span>
            <input
              disabled={!canManage}
              type="date"
              value={draft.orderDate}
              onChange={(e) => updateDraft((p) => ({ ...p, orderDate: e.target.value }))}
              style={inputStyle}
            />
          </label>
          <label style={labelCol}>
            <span style={labelTxt}>วันที่ตรวจนับพัสดุ</span>
            <input
              disabled={!canManage}
              type="date"
              value={draft.auditDate}
              onChange={(e) => updateDraft((p) => ({ ...p, auditDate: e.target.value }))}
              style={inputStyle}
            />
          </label>
          <label style={labelCol}>
            <span style={labelTxt}>เลขบันทึกรายงานผล (ฉบับ 6)</span>
            <input
              disabled={!canManage}
              value={draft.reportMemoNo || ''}
              onChange={(e) => updateDraft((p) => ({ ...p, reportMemoNo: e.target.value }))}
              placeholder="เช่น พด.02/2570"
              style={inputStyle}
            />
          </label>
          <label style={labelCol}>
            <span style={labelTxt}>เลขหนังสือนำส่ง สพป. (ฉบับ 7)</span>
            <input
              disabled={!canManage}
              value={draft.transmittalNo || ''}
              onChange={(e) => updateDraft((p) => ({ ...p, transmittalNo: e.target.value }))}
              placeholder="เช่น 188/2570"
              style={inputStyle}
            />
          </label>
          <label style={labelCol}>
            <span style={labelTxt}>เลขบันทึกสอบหาข้อเท็จจริง (ฉบับ 8)</span>
            <input
              disabled={!canManage}
              value={draft.investigationMemoNo || ''}
              onChange={(e) => updateDraft((p) => ({ ...p, investigationMemoNo: e.target.value }))}
              placeholder="เช่น พด.03/2570"
              style={inputStyle}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 20, cursor: canManage ? 'pointer' : 'default' }}>
            <input
              type="checkbox"
              disabled={!canManage}
              checked={!!draft.sentToAreaOffice}
              onChange={(e) => updateDraft((p) => ({ ...p, sentToAreaOffice: e.target.checked }))}
              style={{ width: 16, height: 16, accentColor: '#0F766E' }}
            />
            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0F172A' }}>
              ส่งรายงานต่อ สพป. แล้ว (ขั้นที่ 5)
            </span>
          </label>
        </div>

        {/* Audit Committee (Regulation Clause 213 — non-officer members) */}
        <div style={{ padding: '0 18px 18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#334155' }}>
              คณะกรรมการตรวจสอบพัสดุประจำปี ({draft.committee.length} ท่าน — ตามระเบียบฯ ข้อ 213 ต้องมิใช่เจ้าหน้าที่พัสดุ)
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() =>
                  updateDraft((p) => ({
                    ...p,
                    committee: [...p.committee, { name: '', position: 'ครู', role: 'กรรมการ' }],
                  }))
                }
                style={{ ...btnSecondary, padding: '4px 10px', fontSize: '0.76rem' }}
              >
                <Plus size={13} /> เพิ่มกรรมการ
              </button>
            )}
          </div>
          <datalist id="kmd-audit-people">
            {personnel.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
            {draft.committee.map((c, idx) => (
              <div key={idx} style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <input
                    disabled={!canManage}
                    value={c.role}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        committee: p.committee.map((m, i) => (i === idx ? { ...m, role: e.target.value } : m)),
                      }))
                    }
                    placeholder="บทบาทในคณะกรรมการ"
                    style={{ ...inputStyle, fontSize: '0.76rem', fontWeight: 800, color: '#0F766E', padding: '4px 8px' }}
                  />
                  {canManage && draft.committee.length > 1 && (
                    <button
                      type="button"
                      title="ลบกรรมการ"
                      onClick={() =>
                        updateDraft((p) => ({
                          ...p,
                          committee: p.committee.filter((_, i) => i !== idx),
                        }))
                      }
                      style={{
                        background: '#FEE2E2',
                        color: '#B91C1C',
                        border: 'none',
                        borderRadius: 6,
                        padding: '5px 7px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
                <input
                  disabled={!canManage}
                  list="kmd-audit-people"
                  value={c.name}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      committee: p.committee.map((m, i) => (i === idx ? { ...m, name: e.target.value } : m)),
                    }))
                  }
                  placeholder="ชื่อ-สกุลกรรมการ"
                  style={inputStyle}
                />
                <input
                  disabled={!canManage}
                  value={c.position}
                  onChange={(e) =>
                    updateDraft((p) => ({
                      ...p,
                      committee: p.committee.map((m, i) => (i === idx ? { ...m, position: e.target.value } : m)),
                    }))
                  }
                  placeholder="ตำแหน่ง (เช่น ครู, หัวหน้างาน...)"
                  style={{ ...inputStyle, fontSize: '0.78rem' }}
                />
              </div>
            ))}
          </div>
          <label style={{ ...labelCol, marginTop: 12 }}>
            <span style={labelTxt}>สรุปความเห็นคณะกรรมการ (พิมพ์ในรายงานเสนอ ผอ.)</span>
            <textarea
              disabled={!canManage}
              rows={2}
              value={draft.summaryNote}
              onChange={(e) => updateDraft((p) => ({ ...p, summaryNote: e.target.value }))}
              style={inputStyle}
            />
          </label>
        </div>
      </div>

      {/* Section 1: Assets Checklist */}
      <div style={cardStyle}>
        <div style={cardHeaderStyle}>
          <div style={{ fontWeight: 900, fontSize: '0.96rem', color: '#0F172A' }}>
            ส่วนที่ 1: ตรวจนับครุภัณฑ์ ({activeAssets.length} รายการ)
          </div>
          {canManage && activeAssets.length > 0 && (
            <button type="button" onClick={markAllAssetsGood} style={btnSecondary}>
              <CheckCheck size={15} /> ติ๊ก "ใช้งานได้ปกติ" ทั้งหมด
            </button>
          )}
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: 800, borderCollapse: 'collapse', fontSize: '0.83rem' }}>
            <thead>
              <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.76rem' }}>
                <th style={{ padding: '9px 14px' }}>เลขทะเบียน / รายการครุภัณฑ์</th>
                <th style={{ padding: '9px 12px' }}>สถานที่ / ผู้ดูแล</th>
                <th style={{ padding: '9px 12px', width: 220 }}>ผลการตรวจนับสภาพ</th>
                <th style={{ padding: '9px 14px', width: 240 }}>หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              {activeAssets.map((a) => {
                const chk = draft.assetChecks[a.id];
                return (
                  <tr key={a.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                    <td style={{ padding: '9px 14px' }}>
                      <div style={{ fontWeight: 800, color: '#0F172A' }}>{a.name}</div>
                      <div style={{ fontSize: '0.74rem', color: '#64748B', fontFamily: 'monospace' }}>{a.assetCode}</div>
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      <div>{a.location || '—'}</div>
                      <div style={{ fontSize: '0.73rem', color: '#64748B' }}>{a.custodianName || '—'}</div>
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      <select
                        disabled={!canManage}
                        value={chk?.condition || ''}
                        onChange={(e) => setAssetCondition(a.id, e.target.value as AuditAssetCondition | '')}
                        style={inputStyle}
                      >
                        <option value="">— ยังไม่ได้ตรวจ —</option>
                        {(Object.keys(AUDIT_CONDITION_LABEL) as AuditAssetCondition[]).map((k) => (
                          <option key={k} value={k}>
                            {AUDIT_CONDITION_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding: '9px 14px' }}>
                      <input
                        disabled={!canManage}
                        value={chk?.note || ''}
                        onChange={(e) => setAssetNote(a.id, e.target.value)}
                        placeholder="หมายเหตุการตรวจนับ"
                        style={inputStyle}
                      />
                    </td>
                  </tr>
                );
              })}
              {activeAssets.length === 0 && (
                <tr>
                  <td colSpan={4} style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>
                    ยังไม่มีรายการครุภัณฑ์ในทะเบียน
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 2: Materials Checklist */}
      <div style={cardStyle}>
        <div style={cardHeaderStyle}>
          <div style={{ fontWeight: 900, fontSize: '0.96rem', color: '#0F172A' }}>
            ส่วนที่ 2: ตรวจนับวัสดุคงคลังเทียบยอดบัญชี ({activeMaterials.length} รายการ)
          </div>
          {canManage && activeMaterials.length > 0 && (
            <button type="button" onClick={markAllMaterialsMatch} style={btnSecondary}>
              <CheckCheck size={15} /> ตั้งค่านับได้จริงตรงตามบัญชีทั้งหมด
            </button>
          )}
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: 780, borderCollapse: 'collapse', fontSize: '0.83rem' }}>
            <thead>
              <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.76rem' }}>
                <th style={{ padding: '9px 14px' }}>รหัส / ชื่อวัสดุ</th>
                <th style={{ padding: '9px 12px', textAlign: 'right' }}>ตามบัญชี</th>
                <th style={{ padding: '9px 12px', width: 150 }}>นับได้จริง</th>
                <th style={{ padding: '9px 12px', textAlign: 'center' }}>ผลต่าง</th>
                <th style={{ padding: '9px 14px', width: 240 }}>หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              {activeMaterials.map((m) => {
                const chk = draft.materialChecks[m.id];
                const bookQty = materialClosingQtyMap.get(m.id) ?? m.quantityOnHand;
                const diff = chk !== undefined ? Math.round((chk.countedQty - bookQty) * 100) / 100 : null;
                return (
                  <tr key={m.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                    <td style={{ padding: '9px 14px' }}>
                      <div style={{ fontWeight: 800, color: '#0F172A' }}>{m.name}</div>
                      <div style={{ fontSize: '0.73rem', color: '#64748B' }}>{m.code} · {m.category}</div>
                    </td>
                    <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                      {bookQty} {m.unit}
                    </td>
                    <td style={{ padding: '9px 12px' }}>
                      <input
                        disabled={!canManage}
                        type="number"
                        min={0}
                        step="any"
                        value={chk !== undefined ? chk.countedQty : ''}
                        placeholder={String(bookQty)}
                        onChange={(e) => setMaterialCount(m.id, e.target.value)}
                        style={{ ...inputStyle, textAlign: 'right' }}
                      />
                    </td>
                    <td style={{ padding: '9px 12px', textAlign: 'center', fontWeight: 800 }}>
                      {diff === null ? (
                        <span style={{ color: '#94A3B8' }}>—</span>
                      ) : diff === 0 ? (
                        <span style={{ color: '#047857' }}>ตรงกัน</span>
                      ) : (
                        <span style={{ color: '#DC2626' }}>{diff > 0 ? `+${diff}` : diff} {m.unit}</span>
                      )}
                    </td>
                    <td style={{ padding: '9px 14px' }}>
                      <input
                        disabled={!canManage}
                        value={chk?.note || ''}
                        onChange={(e) => setMaterialNote(m.id, e.target.value)}
                        placeholder="เหตุผลหากไม่ตรงบัญชี"
                        style={inputStyle}
                      />
                    </td>
                  </tr>
                );
              })}
              {activeMaterials.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>
                    ยังไม่มีรายการวัสดุคงคลัง
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function MiniStat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div style={{ background: '#FFFFFF', borderRadius: 10, padding: '10px 12px', border: '1px solid #E2E8F0' }}>
      <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748B' }}>{label}</div>
      <div style={{ fontSize: '1.1rem', fontWeight: 900, color, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    </div>
  );
}

const labelCol: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 };
const labelTxt: React.CSSProperties = { fontSize: '0.78rem', fontWeight: 700, color: '#334155' };

const cardStyle: React.CSSProperties = {
  background: '#FFFFFF',
  borderRadius: 16,
  border: '1px solid #E2E8F0',
  boxShadow: '0 2px 10px rgba(15,23,42,0.04)',
  overflow: 'hidden',
};

const cardHeaderStyle: React.CSSProperties = {
  padding: '14px 18px',
  borderBottom: '1px solid #E2E8F0',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: 10,
};

const printToolbarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: 10,
  marginBottom: 14,
  padding: '10px 14px',
  background: '#FFFFFF',
  borderRadius: 12,
  border: '1px solid #E2E8F0',
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '7px 10px',
  borderRadius: 8,
  border: '1px solid #CBD5E1',
  fontSize: '0.84rem',
  background: '#FFFFFF',
  color: '#0F172A',
};

const btnPrimary: React.CSSProperties = {
  background: '#0F766E',
  color: '#FFFFFF',
  border: 'none',
  borderRadius: 8,
  padding: '8px 14px',
  fontWeight: 800,
  fontSize: '0.82rem',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
};

const btnSecondary: React.CSSProperties = {
  background: '#FFFFFF',
  color: '#1E293B',
  border: '1px solid #CBD5E1',
  borderRadius: 8,
  padding: '7px 12px',
  fontWeight: 700,
  fontSize: '0.82rem',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
};

// ============================================================================
// ศูนย์พิมพ์เอกสารพัสดุครบวงจร (Document Print Center — 21 แบบฟอร์ม)
// - แบ่ง 3 หมวดชัดเจน: วัสดุ (6) · ครุภัณฑ์ (7) · ตรวจสอบพัสดุประจำปี (8)
// - กดดูตัวอย่างเอกสาร A4 ก่อนพิมพ์ -> ดาวน์โหลด Word (.docx) หรือ พิมพ์/PDF ได้ทันที
// ============================================================================

import { useState } from 'react';
import {
  ArrowLeft,
  Boxes,
  ClipboardCheck,
  FileText,
  Package,
  Printer,
} from 'lucide-react';
import type { SchoolConfig } from '../types/procurement.ts';
import { WordExportButton } from '../../components/print/Official';
import OfficialSuppliesDoc from './OfficialSuppliesDocs.tsx';
import { SUPPLIES_FORMS, type SuppliesFormId } from './suppliesFormsMeta.ts';
import type { InventoryStore } from './useInventoryStore.ts';

interface DocumentPrintCenterTabProps {
  store: InventoryStore;
  config: SchoolConfig;
  fiscalYear: string;
  initialFormId?: SuppliesFormId | null;
  initialRefId?: string;
  onJumpProcurement: () => void;
}

export default function DocumentPrintCenterTab({
  store,
  config,
  fiscalYear,
  initialFormId = null,
  initialRefId,
  onJumpProcurement,
}: DocumentPrintCenterTabProps) {
  const [activeFormId, setActiveFormId] = useState<SuppliesFormId | null>(initialFormId);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string>(initialRefId || '');
  const [selectedAssetId, setSelectedAssetId] = useState<string>(initialRefId || '');
  const [selectedRepairAssetId, setSelectedRepairAssetId] = useState<string>(
    initialFormId === 'repair_history' ? initialRefId || '' : '',
  );
  const [selectedReqId, setSelectedReqId] = useState<string>(initialRefId || '');
  const [selectedBorrowId, setSelectedBorrowId] = useState<string>(initialRefId || '');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(() => new Date().toISOString().slice(0, 7));

  const activeMeta = activeFormId ? SUPPLIES_FORMS.find((f) => f.id === activeFormId) : null;

  if (activeMeta && activeFormId) {
    const activeMaterials = store.materials.filter((m) => !m.archived);
    const activeAssets = store.assets.filter((a) => a.status !== 'disposed');

    return (
      <div>
        <div
          className="no-print"
          style={{
            background: '#FFFFFF',
            borderRadius: 14,
            border: '1px solid #E2E8F0',
            padding: '12px 16px',
            marginBottom: 14,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            boxShadow: '0 2px 8px rgba(15,23,42,0.04)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setActiveFormId(null)} style={btnSecondary}>
              <ArrowLeft size={15} /> กลับศูนย์พิมพ์ 21 ฟอร์ม
            </button>
            <div>
              <div style={{ fontWeight: 900, fontSize: '0.95rem', color: '#0F172A' }}>
                แบบฟอร์มที่ {activeMeta.num}: {activeMeta.title}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#64748B' }}>
                {activeMeta.landscape ? 'กระดาษ A4 แนวนอน' : 'กระดาษ A4 แนวตั้ง (ขอบซ้าย 3 ซม. ขวา 2 ซม.)'} · TH Sarabun New 16 pt
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {activeFormId === 'stock_card' && activeMaterials.length > 0 && (
              <select
                value={selectedMaterialId || activeMaterials[0].id}
                onChange={(e) => setSelectedMaterialId(e.target.value)}
                style={selectStyle}
              >
                {activeMaterials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} — {m.name}
                  </option>
                ))}
              </select>
            )}
            {activeFormId === 'asset_card' && activeAssets.length > 0 && (
              <select
                value={selectedAssetId}
                onChange={(e) => setSelectedAssetId(e.target.value)}
                style={selectStyle}
              >
                {activeAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetCode} — {a.name}
                  </option>
                ))}
              </select>
            )}
            {activeFormId === 'repair_history' && activeAssets.length > 0 && (
              <select
                value={selectedRepairAssetId}
                onChange={(e) => setSelectedRepairAssetId(e.target.value)}
                style={selectStyle}
              >
                <option value="">ครุภัณฑ์ทั้งหมด</option>
                {activeAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetCode} — {a.name}
                  </option>
                ))}
              </select>
            )}
            {activeFormId === 'requisition_form' && store.requisitions.length > 0 && (
              <select
                value={selectedReqId || store.requisitions[0].id}
                onChange={(e) => setSelectedReqId(e.target.value)}
                style={selectStyle}
              >
                {store.requisitions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.reqNo} — {r.requesterName}
                  </option>
                ))}
              </select>
            )}
            {(activeFormId === 'borrow_form' || activeFormId === 'handover_form') && store.borrows.length > 0 && (
              <select
                value={selectedBorrowId || store.borrows[0].id}
                onChange={(e) => setSelectedBorrowId(e.target.value)}
                style={selectStyle}
              >
                {store.borrows.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.borrowNo} — {b.assetName} ({b.borrowerName})
                  </option>
                ))}
              </select>
            )}
            {activeFormId === 'monthly_count' && (
              <input
                type="month"
                value={selectedMonthKey}
                onChange={(e) => setSelectedMonthKey(e.target.value)}
                style={selectStyle}
              />
            )}

            {activeFormId !== 'asset_labels' && (
              <WordExportButton
                fileName={activeMeta.fileName(fiscalYear)}
                selector="#print-center-official-doc"
                landscape={activeMeta.landscape}
                label="ดาวน์โหลด Word (.docx)"
              />
            )}
            <button type="button" onClick={() => window.print()} style={btnPrimary}>
              <Printer size={15} /> พิมพ์ / บันทึก PDF
            </button>
          </div>
        </div>

        <OfficialSuppliesDoc
          formId={activeFormId}
          docElementId="print-center-official-doc"
          fiscalYear={fiscalYear}
          store={store}
          config={config}
          selectedMaterialId={selectedMaterialId}
          selectedAssetId={activeFormId === 'repair_history' ? selectedRepairAssetId : selectedAssetId}
          selectedReqId={selectedReqId}
          selectedBorrowId={selectedBorrowId}
          selectedMonthKey={selectedMonthKey}
        />
      </div>
    );
  }

  const groups: Array<{ id: 'material' | 'asset' | 'annual'; title: string; icon: React.ReactNode; accent: string }> = [
    { id: 'material', title: 'หมวดบัญชีวัสดุ (6 แบบฟอร์ม)', icon: <Boxes size={18} color="#0284C7" />, accent: '#0284C7' },
    { id: 'asset', title: 'หมวดทะเบียนครุภัณฑ์ ยืม-คืน ซ่อม และค่าเสื่อมราคา (7 แบบฟอร์ม)', icon: <Package size={18} color="#0F766E" />, accent: '#0F766E' },
    { id: 'annual', title: 'หมวดตรวจสอบพัสดุประจำปี ครบชุดตามระเบียบฯ ข้อ 213 (8 แบบฟอร์ม)', icon: <ClipboardCheck size={18} color="#BE123C" />, accent: '#BE123C' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header Banner */}
      <div
        style={{
          background: '#FFFFFF',
          borderRadius: 16,
          border: '1px solid #E2E8F0',
          padding: '16px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <div style={{ fontWeight: 900, fontSize: '1.05rem', color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Printer size={20} color="#BE123C" /> ศูนย์พิมพ์เอกสารพัสดุครบวงจร (21 แบบฟอร์มและรายงาน)
          </div>
          <div style={{ fontSize: '0.82rem', color: '#64748B', marginTop: 2 }}>
            เลือกแบบฟอร์มเพื่อดูตัวอย่าง A4 ก่อนพิมพ์ พร้อมส่งออก <b>Word (.docx)</b> แก้ไขต่อได้ หรือ <b>พิมพ์ / บันทึก PDF</b> ได้ทันที (ดึงชื่อโรงเรียนและผู้ลงนามอัตโนมัติ)
          </div>
        </div>
        <button type="button" onClick={onJumpProcurement} style={btnSecondary}>
          <FileText size={15} /> ไปพิมพ์ชุดจัดซื้อจัดจ้าง 3 ช่วง (แยก 3 ไฟล์ Word)
        </button>
      </div>

      {/* 3 Groups totaling 21 Forms */}
      {groups.map((grp) => {
        const items = SUPPLIES_FORMS.filter((f) => f.group === grp.id);
        return (
          <div key={grp.id} style={{ background: '#FFFFFF', borderRadius: 16, border: '1px solid #E2E8F0', padding: '16px 18px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: '0.96rem', color: '#0F172A', marginBottom: 12 }}>
              {grp.icon}
              <span>{grp.title}</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 10 }}>
              {items.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveFormId(f.id)}
                  style={{
                    textAlign: 'left',
                    background: '#F8FAFC',
                    border: '1px solid #E2E8F0',
                    borderRadius: 12,
                    padding: '12px 14px',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: '0.72rem', fontWeight: 900, color: grp.accent, background: `${grp.accent}15`, padding: '1px 8px', borderRadius: 999 }}>
                      แบบฟอร์ม #{f.num}
                    </span>
                    <span style={{ fontSize: '0.69rem', fontWeight: 700, color: '#64748B' }}>
                      {f.landscape ? 'A4 แนวนอน' : 'A4 แนวตั้ง'} · {f.id === 'asset_labels' ? 'พิมพ์/PDF' : 'Word/PDF'}
                    </span>
                  </div>
                  <div style={{ fontWeight: 800, fontSize: '0.88rem', color: '#0F172A', marginTop: 2 }}>{f.title}</div>
                  <div style={{ fontSize: '0.75rem', color: '#64748B', lineHeight: 1.35 }}>{f.subtitle}</div>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const selectStyle: React.CSSProperties = {
  padding: '6px 10px',
  borderRadius: 8,
  border: '1px solid #CBD5E1',
  fontSize: '0.82rem',
  background: '#FFFFFF',
  color: '#0F172A',
  maxWidth: 260,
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

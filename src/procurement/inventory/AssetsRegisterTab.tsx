// ============================================================================
// ทะเบียนครุภัณฑ์ & พิมพ์สติ๊กเกอร์ QR Code (Assets Register)
// - เพิ่ม/แก้ไข/จำหน่าย (soft-dispose ไม่ลบถาวร)
// - พิมพ์สติ๊กเกอร์ QR Code ติดครุภัณฑ์ (A4)
// - พิมพ์ทะเบียนคุมทรัพย์สิน A4 แนวนอน + ดาวน์โหลด Word (.docx) + CSV
// ============================================================================

import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Archive,
  CheckSquare,
  Download,
  Eye,
  Package,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Save,
  Search,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { DIRECTOR_NAME, DIRECTOR_POSITION, SCHOOL_NAME } from '../../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../../components/print/Official';
import { officialTd, officialTdLeft, officialTh } from '../../components/print/officialStyles';
import { downloadCsvReport, makeReportRows } from '../../utils/csvReport';
import { usePersonnel } from '../../utils/usePersonnel';
import { type SchoolConfig, uid } from '../types/procurement.ts';
import { formatMoney, formatThaiDateShort } from '../utils/thaiFormatters.ts';
import {
  buildAssetQrPayload,
  buildSampleInventory,
  nextAssetCode,
  summarizeAssets,
} from './inventoryUtils.ts';
import {
  AssetBorrowView,
  AssetDepreciationView,
  AssetDetailModal,
  AssetDisposalView,
  AssetRepairView,
} from './AssetLifecycleSubTabs.tsx';
import {
  ASSET_CATEGORIES,
  ASSET_CATEGORY_MAP,
  ASSET_STATUS_LABEL,
  type AssetCategoryCode,
  type AssetStatus,
  type InventoryAsset,
} from './types.ts';
import type { InventoryStore } from './useInventoryStore.ts';

export type AssetSubView = 'list' | 'borrow' | 'repair' | 'depreciation' | 'disposal';

interface AssetsRegisterTabProps {
  store: InventoryStore;
  config: SchoolConfig;
  fiscalYear: string;
  initialSubView?: AssetSubView;
  canManage: boolean;
  currentUser: { name: string; email: string };
  onOpenPrintForm?: (formId: string, refId?: string) => void;
  onNotify: (msg: string) => void;
}

const STATUS_STYLE: Record<AssetStatus, { bg: string; fg: string; border: string }> = {
  active: { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' },
  repairing: { bg: '#FFFBEB', fg: '#B45309', border: '#FDE68A' },
  damaged: { bg: '#FEF2F2', fg: '#B91C1C', border: '#FECACA' },
  disposed: { bg: '#F1F5F9', fg: '#475569', border: '#CBD5E1' },
};

function makeEmptyAsset(existingCodes: string[], defaultCustodian: string, fy: string): InventoryAsset {
  const now = new Date().toISOString();
  return {
    id: uid(),
    assetCode: nextAssetCode(existingCodes, '7110', fy),
    gfmisCode: '',
    name: '',
    categoryCode: '7110',
    brandModel: '',
    serialNo: '',
    quantity: 1,
    unit: 'เครื่อง',
    unitPrice: 0,
    acquiredDate: now.slice(0, 10),
    fiscalYear: fy,
    budgetSource: 'เงินงบประมาณ/เงินอุดหนุน',
    vendorName: '',
    docRef: '',
    location: '',
    custodianName: defaultCustodian,
    status: 'active',
    usefulLifeYears: 5,
    salvageValue: 1,
    notes: '',
    createdAt: now,
    updatedAt: now,
  };
}

export default function AssetsRegisterTab({
  store,
  config,
  fiscalYear,
  initialSubView = 'list',
  canManage,
  currentUser,
  onOpenPrintForm,
  onNotify,
}: AssetsRegisterTabProps) {
  const personnel = usePersonnel();
  const { assets, borrows, repairs } = store;

  const [subView, setSubView] = useState<AssetSubView>(initialSubView);
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<AssetCategoryCode | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<AssetStatus | 'ALL_ACTIVE' | 'ALL'>('ALL_ACTIVE');
  const [editing, setEditing] = useState<InventoryAsset | null>(null);
  const [detailAsset, setDetailAsset] = useState<InventoryAsset | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'print_register' | 'print_qr'>('list');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [qrImages, setQrImages] = useState<Record<string, string>>({});
  const [preselectDisposeAssetId, setPreselectDisposeAssetId] = useState<string | null>(null);

  const summary = useMemo(() => summarizeAssets(assets, borrows), [assets, borrows]);
  const activeBorrowByAsset = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of borrows) {
      if (b.status === 'borrowed') map.set(b.assetId, b.borrowerName);
    }
    return map;
  }, [borrows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((a) => {
      if (statusFilter === 'ALL_ACTIVE' && a.status === 'disposed') return false;
      if (statusFilter !== 'ALL_ACTIVE' && statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      if (catFilter !== 'ALL' && a.categoryCode !== catFilter) return false;
      if (!q) return true;
      return [a.assetCode, a.gfmisCode || '', a.name, a.brandModel, a.serialNo, a.location, a.custodianName, a.vendorName]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [assets, query, catFilter, statusFilter]);

  const qrTargets = useMemo(() => {
    const picked = filtered.filter((a) => selectedIds.has(a.id));
    return picked.length > 0 ? picked : filtered.filter((a) => a.status !== 'disposed');
  }, [filtered, selectedIds]);

  useEffect(() => {
    if (viewMode !== 'print_qr') return;
    let alive = true;
    (async () => {
      const next: Record<string, string> = {};
      for (const a of qrTargets) {
        try {
          next[a.id] = await QRCode.toDataURL(buildAssetQrPayload(a, config.schoolName || SCHOOL_NAME), {
            width: 140,
            margin: 1,
            errorCorrectionLevel: 'M',
          });
        } catch {
          // ignore
        }
      }
      if (alive) setQrImages(next);
    })();
    return () => {
      alive = false;
    };
  }, [viewMode, qrTargets, config.schoolName]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSave = async (asset: InventoryAsset) => {
    await store.saveAsset({
      ...asset,
      createdByEmail: asset.createdByEmail || currentUser.email.toLowerCase(),
    });
    setEditing(null);
    onNotify(`บันทึกครุภัณฑ์ ${asset.assetCode} แล้ว`);
  };

  const handleDispose = (asset: InventoryAsset) => {
    const activeBorrow = borrows.find((b) => b.assetId === asset.id && b.status === 'borrowed');
    if (activeBorrow) {
      window.alert(`ไม่สามารถจำหน่ายครุภัณฑ์ "${asset.name}" (${asset.assetCode}) ได้\nเนื่องจากกำลังถูกยืมโดยคุณ${activeBorrow.borrowerName} (${activeBorrow.borrowNo}) กรุณารับคืนก่อนทำการจำหน่าย`);
      return;
    }
    setPreselectDisposeAssetId(asset.id);
    setSubView('disposal');
  };

  const handleLoadSample = async () => {
    const sample = buildSampleInventory(fiscalYear, config.officer.name || currentUser.name);
    for (const a of sample.assets) {
      await store.saveAsset(a);
    }
    for (const m of sample.materials) {
      await store.saveMaterial(m);
    }
    onNotify('เพิ่มข้อมูลตัวอย่างครุภัณฑ์ 3 รายการ และวัสดุคงคลัง 3 รายการแล้ว');
  };

  const exportCsv = () => {
    const rows = makeReportRows({
      title: `ทะเบียนคุมทรัพย์สิน (ครุภัณฑ์) — ${config.schoolName || SCHOOL_NAME}`,
      subtitle: `จำนวน ${filtered.length} รายการ`,
      headers: ['เลขทะเบียนครุภัณฑ์', 'รหัส GFMIS', 'หมวดครุภัณฑ์', 'ชื่อรายการ', 'ยี่ห้อ/รุ่น', 'หมายเลขเครื่อง', 'จำนวน', 'หน่วย', 'ราคา/หน่วย (บาท)', 'มูลค่ารวม (บาท)', 'วันที่ได้มา', 'แหล่งเงิน', 'สถานที่ตั้ง', 'ผู้ดูแล', 'สถานะ', 'หมายเหตุ'],
      rows: filtered.map((a) => [
        a.assetCode,
        a.gfmisCode || '',
        ASSET_CATEGORY_MAP[a.categoryCode] || a.categoryCode,
        a.name,
        a.brandModel,
        a.serialNo,
        a.quantity,
        a.unit,
        a.unitPrice,
        a.quantity * a.unitPrice,
        a.acquiredDate,
        a.budgetSource,
        a.location,
        a.custodianName,
        ASSET_STATUS_LABEL[a.status],
        a.notes,
      ]),
    });
    downloadCsvReport(`ทะเบียนครุภัณฑ์-${fiscalYear}`, rows);
    onNotify('ส่งออก CSV ทะเบียนครุภัณฑ์แล้ว');
  };

  if (viewMode === 'print_register') {
    const totalVal = filtered.reduce((s, a) => s + (Number(a.quantity) || 0) * (Number(a.unitPrice) || 0), 0);
    return (
      <div>
        <div className="no-print" style={printToolbarStyle}>
          <button type="button" onClick={() => setViewMode('list')} style={btnSecondary}>
            ← กลับหน้าทะเบียนครุภัณฑ์
          </button>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <WordExportButton
              fileName={`ทะเบียนคุมทรัพย์สิน-${fiscalYear}`}
              selector="#assets-register-official-doc"
              landscape
              label="ดาวน์โหลด Word (.docx)"
            />
            <button type="button" onClick={() => window.print()} style={btnPrimary}>
              <Printer size={15} /> พิมพ์ A4 แนวนอน
            </button>
          </div>
        </div>

        <OfficialDocument id="assets-register-official-doc" landscape>
          <OfficialHeader
            title="ทะเบียนคุมทรัพย์สิน (ครุภัณฑ์)"
            lines={[
              `ประจำปีงบประมาณ พ.ศ. ${fiscalYear} · รวมจำนวน ${filtered.length} รายการ · มูลค่ารวม ${formatMoney(totalVal)} บาท`,
            ]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5pt', lineHeight: 1.2, marginTop: 6 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '4%' }}>ที่</th>
                <th style={{ ...officialTh, width: '14%' }}>เลขทะเบียนครุภัณฑ์</th>
                <th style={{ ...officialTh, width: '24%' }}>รายการ / ยี่ห้อ / รุ่น</th>
                <th style={{ ...officialTh, width: '9%' }}>วัน/เดือน/ปี ที่ได้มา</th>
                <th style={{ ...officialTh, width: '6%' }}>จำนวน</th>
                <th style={{ ...officialTh, width: '10%' }}>ราคา/หน่วย (บาท)</th>
                <th style={{ ...officialTh, width: '10%' }}>สถานที่ตั้ง</th>
                <th style={{ ...officialTh, width: '12%' }}>ผู้รับผิดชอบ</th>
                <th style={{ ...officialTh, width: '11%' }}>สภาพ / หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a, idx) => (
                <tr key={a.id}>
                  <td style={officialTd}>{idx + 1}</td>
                  <td style={{ ...officialTd, fontSize: '12.5pt' }}>
                    <div>{a.assetCode}</div>
                    {a.gfmisCode && <div style={{ fontSize: '11pt' }}>GFMIS: {a.gfmisCode}</div>}
                  </td>
                  <td style={officialTdLeft}>
                    <div style={{ fontWeight: 700 }}>{a.name}</div>
                    {(a.brandModel || a.serialNo) && (
                      <div style={{ fontSize: '12pt' }}>
                        {[a.brandModel, a.serialNo ? `S/N: ${a.serialNo}` : ''].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </td>
                  <td style={officialTd}>{formatThaiDateShort(a.acquiredDate) || '-'}</td>
                  <td style={officialTd}>
                    {a.quantity} {a.unit}
                  </td>
                  <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(a.unitPrice)}</td>
                  <td style={officialTdLeft}>{a.location || '-'}</td>
                  <td style={officialTdLeft}>{a.custodianName || '-'}</td>
                  <td style={officialTdLeft}>
                    {ASSET_STATUS_LABEL[a.status]}
                    {a.notes ? ` (${a.notes})` : ''}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} style={{ ...officialTd, padding: '14px' }}>
                    ยังไม่มีรายการครุภัณฑ์
                  </td>
                </tr>
              )}
              <tr>
                <td colSpan={5} className="shade" style={{ ...officialTd, fontWeight: 700, textAlign: 'right' }}>
                  รวมมูลค่าครุภัณฑ์ทั้งสิ้น ({filtered.length} รายการ)
                </td>
                <td className="shade" style={{ ...officialTd, fontWeight: 700, textAlign: 'right' }}>
                  {formatMoney(totalVal)}
                </td>
                <td colSpan={3} className="shade" style={officialTdLeft}>
                  บาท
                </td>
              </tr>
            </tbody>
          </table>

          <SignatureBlock
            signers={[
              { role: 'ผู้จัดทำทะเบียน', name: config.officer.name, position: config.officer.position },
              { role: 'ผู้ตรวจสอบ', name: config.headOfficer.name, position: config.headOfficer.position },
              { role: 'ผู้รับรอง', name: config.director.name || DIRECTOR_NAME, position: config.director.position || DIRECTOR_POSITION },
            ]}
          />
        </OfficialDocument>
      </div>
    );
  }

  if (viewMode === 'print_qr') {
    return (
      <div>
        <div className="no-print" style={printToolbarStyle}>
          <button type="button" onClick={() => setViewMode('list')} style={btnSecondary}>
            ← กลับหน้าทะเบียนครุภัณฑ์
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: '0.84rem', color: '#475569', fontWeight: 700 }}>
              สติ๊กเกอร์ QR Code จำนวน {qrTargets.length} ชิ้น (เหมาะสำหรับกระดาษสติ๊กเกอร์ A4)
            </span>
            <button type="button" onClick={() => window.print()} style={btnPrimary}>
              <Printer size={15} /> พิมพ์สติ๊กเกอร์ QR (A4)
            </button>
          </div>
        </div>

        <OfficialDocument id="assets-qr-sheet-doc">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '5mm' }}>
            {qrTargets.map((a) => (
              <div
                key={a.id}
                className="official-avoid-break"
                style={{
                  border: '1.5px solid #000',
                  borderRadius: 4,
                  padding: '3.5mm 4mm',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                  background: '#FFF',
                }}
              >
                <div style={{ fontSize: '12pt', fontWeight: 700, textAlign: 'center', borderBottom: '1px solid #000', paddingBottom: 2 }}>
                  ทรัพย์สินราชการ · {config.schoolName || SCHOOL_NAME}
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 2 }}>
                  {qrImages[a.id] ? (
                    <img src={qrImages[a.id]} alt={a.assetCode} style={{ width: '18mm', height: '18mm', flexShrink: 0 }} />
                  ) : (
                    <div style={{ width: '18mm', height: '18mm', border: '1px dashed #999', flexShrink: 0 }} />
                  )}
                  <div style={{ minWidth: 0, flex: 1, fontSize: '11.5pt', lineHeight: 1.25 }}>
                    <div style={{ fontWeight: 700, fontSize: '12.5pt', whiteSpace: 'nowrap' }}>{a.assetCode}</div>
                    <div style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                      {a.name}
                    </div>
                    <div>ได้มา: {formatThaiDateShort(a.acquiredDate) || '-'} · ราคา {formatMoney(a.unitPrice)} บ.</div>
                    <div>สถานที่: {a.location || '-'} · {a.custodianName || '-'}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
          {qrTargets.length === 0 && (
            <p style={{ textAlign: 'center', padding: '2rem' }}>ไม่มีครุภัณฑ์สำหรับพิมพ์สติ๊กเกอร์</p>
          )}
        </OfficialDocument>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Summary KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <KpiBox label="ครุภัณฑ์ในทะเบียน" value={`${summary.totalItems} รายการ`} sub={`รวม ${summary.totalUnits} หน่วย`} accent="#0F766E" />
        <KpiBox label="มูลค่าทรัพย์สินรวม" value={`${formatMoney(summary.totalValue)} บ.`} sub="ไม่รวมรายการที่จำหน่ายแล้ว" accent="#1D4ED8" />
        <KpiBox label="ใช้งานได้ปกติ" value={`${summary.activeCount} รายการ`} sub="พร้อมใช้งาน" accent="#047857" />
        <KpiBox
          label="ส่งซ่อม / ชำรุด"
          value={`${summary.repairingCount + summary.damagedCount} รายการ`}
          sub={`ซ่อม ${summary.repairingCount} · ชำรุด ${summary.damagedCount} · จำหน่าย ${summary.disposedCount}`}
          accent={summary.repairingCount + summary.damagedCount > 0 ? '#B45309' : '#64748B'}
        />
      </div>

      {/* Main Card with 5 Sub-views */}
      <div style={cardStyle}>
        <div style={cardHeaderStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>
              <Package size={19} color="#0F766E" /> งานครุภัณฑ์ (ปีงบ {fiscalYear})
            </span>
            <div style={{ display: 'inline-flex', flexWrap: 'wrap', background: '#F1F5F9', borderRadius: 9, padding: 3, gap: 2 }}>
              {(
                [
                  ['list', `ทะเบียน (${summary.totalItems})`],
                  ['borrow', `ยืม–คืน (${summary.borrowedCount})`],
                  ['repair', `ซ่อมบำรุง (${repairs.length})`],
                  ['depreciation', 'ค่าเสื่อมราคา'],
                  ['disposal', `จำหน่าย (${summary.disposedCount})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSubView(id)}
                  style={{
                    border: 'none',
                    borderRadius: 7,
                    padding: '5px 10px',
                    fontSize: '0.78rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                    background: subView === id ? '#FFFFFF' : 'transparent',
                    color: subView === id ? '#0F766E' : '#475569',
                    boxShadow: subView === id ? '0 1px 3px rgba(15,23,42,0.08)' : 'none',
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {subView === 'list' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" onClick={() => setViewMode('print_qr')} style={btnSecondary} disabled={filtered.length === 0}>
                <QrCode size={15} /> สติ๊กเกอร์ QR ({selectedIds.size > 0 ? `เลือก ${selectedIds.size}` : filtered.filter((a) => a.status !== 'disposed').length})
              </button>
              <button type="button" onClick={() => setViewMode('print_register')} style={btnSecondary}>
                <Printer size={15} /> พิมพ์/Word ทะเบียนคุม
              </button>
              <button type="button" onClick={exportCsv} style={btnSecondary} disabled={filtered.length === 0}>
                <Download size={15} /> CSV
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setEditing(makeEmptyAsset(assets.map((a) => a.assetCode), config.officer.name || currentUser.name, fiscalYear))}
                  style={btnPrimary}
                >
                  <Plus size={15} /> ลงทะเบียนครุภัณฑ์ใหม่
                </button>
              )}
            </div>
          )}
        </div>

        {subView === 'borrow' && (
          <AssetBorrowView
            store={store}
            fiscalYear={fiscalYear}
            canManage={canManage}
            currentUser={currentUser}
            personnelNames={personnel.map((p) => p.name)}
            onPrintForm={onOpenPrintForm}
            onNotify={onNotify}
          />
        )}

        {subView === 'repair' && (
          <AssetRepairView
            store={store}
            fiscalYear={fiscalYear}
            canManage={canManage}
            currentUser={currentUser}
            onPrintForm={onOpenPrintForm}
            onNotify={onNotify}
          />
        )}

        {subView === 'depreciation' && (
          <AssetDepreciationView
            assets={assets}
            fiscalYear={fiscalYear}
            onPrintForm={onOpenPrintForm}
            onNotify={onNotify}
          />
        )}

        {subView === 'disposal' && (
          <AssetDisposalView
            store={store}
            canManage={canManage}
            initialAssetId={preselectDisposeAssetId}
            onConsumeInitialAsset={() => setPreselectDisposeAssetId(null)}
            onNotify={onNotify}
          />
        )}

        {subView === 'list' && (
        <>

        {/* Search & Filters */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '14px 18px', borderBottom: '1px solid #F1F5F9', background: '#F8FAFC' }}>
          <div style={{ position: 'relative', flex: '1 1 240px' }}>
            <Search size={15} color="#94A3B8" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ค้นหาเลขครุภัณฑ์ ชื่อ ยี่ห้อ ห้อง ผู้ดูแล..."
              style={{ ...inputStyle, paddingLeft: 32 }}
            />
          </div>
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value as AssetCategoryCode | 'ALL')} style={{ ...inputStyle, width: 'auto', minWidth: 190 }}>
            <option value="ALL">ทุกหมวดครุภัณฑ์</option>
            {ASSET_CATEGORIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.label}
              </option>
            ))}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as AssetStatus | 'ALL_ACTIVE' | 'ALL')} style={{ ...inputStyle, width: 'auto', minWidth: 170 }}>
            <option value="ALL_ACTIVE">เฉพาะที่ยังไม่จำหน่าย</option>
            <option value="ALL">ทุกสถานะ (รวมจำหน่ายแล้ว)</option>
            <option value="active">ใช้งานได้ปกติ</option>
            <option value="repairing">กำลังส่งซ่อม</option>
            <option value="damaged">ชำรุด/รอจำหน่าย</option>
            <option value="disposed">จำหน่ายแล้ว</option>
          </select>
        </div>

        {assets.length === 0 ? (
          <div style={{ padding: '44px 20px', textAlign: 'center', color: '#64748B' }}>
            <div style={{ fontWeight: 800, fontSize: '1rem', color: '#1E293B', marginBottom: 6 }}>ยังไม่มีครุภัณฑ์ในทะเบียน</div>
            <p style={{ fontSize: '0.86rem', maxWidth: 460, margin: '0 auto 14px' }}>
              เริ่มเพิ่มครุภัณฑ์ใหม่ รับเข้าจากชุดจัดซื้อจัดจ้าง หรือโหลดข้อมูลตัวอย่างเพื่อทดลองพิมพ์ทะเบียนคุมและสติ๊กเกอร์ QR
            </p>
            {canManage && (
              <div style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" onClick={() => setEditing(makeEmptyAsset([], config.officer.name || currentUser.name, fiscalYear))} style={btnPrimary}>
                  <Plus size={15} /> เพิ่มครุภัณฑ์แรก
                </button>
                <button type="button" onClick={() => void handleLoadSample()} style={btnSecondary}>
                  <Sparkles size={15} /> โหลดข้อมูลตัวอย่าง
                </button>
              </div>
            )}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 920, borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.76rem' }}>
                  <th style={{ padding: '10px 12px', width: 38, textAlign: 'center' }}>QR</th>
                  <th style={{ padding: '10px 12px' }}>เลขทะเบียน / หมวด</th>
                  <th style={{ padding: '10px 12px' }}>รายการครุภัณฑ์ / ยี่ห้อ</th>
                  <th style={{ padding: '10px 12px' }}>สถานที่ / ผู้ดูแล</th>
                  <th style={{ padding: '10px 12px', textAlign: 'right' }}>มูลค่า (บาท)</th>
                  <th style={{ padding: '10px 12px' }}>สถานะ</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right' }}>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((a) => {
                  const st = STATUS_STYLE[a.status];
                  const checked = selectedIds.has(a.id);
                  return (
                    <tr key={a.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => toggleSelect(a.id)}
                          aria-label={`เลือก ${a.assetCode} เพื่อพิมพ์ QR`}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: checked ? '#0F766E' : '#94A3B8' }}
                        >
                          {checked ? <CheckSquare size={17} /> : <Square size={17} />}
                        </button>
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ fontWeight: 800, color: '#0F172A', fontFamily: 'monospace', fontSize: '0.84rem' }}>{a.assetCode}</div>
                        <div style={{ fontSize: '0.72rem', color: '#64748B' }}>{ASSET_CATEGORY_MAP[a.categoryCode]}</div>
                        {a.gfmisCode && <div style={{ fontSize: '0.7rem', color: '#0369A1' }}>GFMIS: {a.gfmisCode}</div>}
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ fontWeight: 800, color: '#0F172A' }}>{a.name}</div>
                        <div style={{ fontSize: '0.75rem', color: '#64748B' }}>
                          {[a.brandModel, a.serialNo ? `S/N: ${a.serialNo}` : '', formatThaiDateShort(a.acquiredDate) ? `ได้มา ${formatThaiDateShort(a.acquiredDate)}` : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ fontWeight: 700, color: '#1E293B' }}>{a.location || '—'}</div>
                        <div style={{ fontSize: '0.74rem', color: '#64748B' }}>{a.custodianName || '—'}</div>
                      </td>
                      <td style={{ padding: '10px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                        <div style={{ fontWeight: 800, color: '#0F172A' }}>{formatMoney(a.quantity * a.unitPrice)}</div>
                        <div style={{ fontSize: '0.72rem', color: '#64748B' }}>
                          {a.quantity} {a.unit} × {formatMoney(a.unitPrice)}
                        </div>
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '3px 9px',
                            borderRadius: 999,
                            fontSize: '0.73rem',
                            fontWeight: 800,
                            background: st.bg,
                            color: st.fg,
                            border: `1px solid ${st.border}`,
                          }}
                        >
                          {ASSET_STATUS_LABEL[a.status]}
                        </span>
                        {activeBorrowByAsset.get(a.id) && (
                          <div style={{ marginTop: 3, fontSize: '0.71rem', fontWeight: 800, color: '#1D4ED8' }}>
                            กำลังยืม: {activeBorrowByAsset.get(a.id)}
                          </div>
                        )}
                      </td>
                      {canManage ? (
                        <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: 6 }}>
                            <button type="button" onClick={() => setDetailAsset(a)} style={{ ...iconBtn, color: '#1D4ED8', borderColor: '#BFDBFE', background: '#EFF6FF' }} title="ดูรายละเอียด/ผู้ถือครอง/ค่าเสื่อม">
                              <Eye size={14} />
                            </button>
                            <button type="button" onClick={() => setEditing(a)} style={iconBtn} title="แก้ไขครุภัณฑ์">
                              <Pencil size={14} />
                            </button>
                            {a.status !== 'disposed' && (
                              <button
                                type="button"
                                onClick={() => void handleDispose(a)}
                                style={{ ...iconBtn, color: '#B91C1C', borderColor: '#FECACA', background: '#FEF2F2' }}
                                title="จำหน่ายครุภัณฑ์ (เก็บประวัติไว้ไม่ลบ)"
                              >
                                <Archive size={14} />
                              </button>
                            )}
                          </div>
                        </td>
                      ) : (
                        <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                          <button type="button" onClick={() => setDetailAsset(a)} style={iconBtn} title="ดูรายละเอียดครุภัณฑ์">
                            <Eye size={14} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ padding: 28, textAlign: 'center', color: '#64748B' }}>
                      ไม่พบครุภัณฑ์ที่ตรงกับเงื่อนไขการค้นหา
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        </>
        )}
      </div>

      {/* Asset Detail Modal ("เครื่องนี้อยู่ที่ใคร?") */}
      {detailAsset && (
        <AssetDetailModal
          asset={detailAsset}
          fiscalYear={fiscalYear}
          borrows={borrows}
          repairs={repairs}
          onClose={() => setDetailAsset(null)}
          onPrintCard={
            onOpenPrintForm
              ? () => {
                  const id = detailAsset.id;
                  setDetailAsset(null);
                  onOpenPrintForm('asset_card', id);
                }
              : undefined
          }
        />
      )}

      {/* Add/Edit Asset Modal */}
      {editing && (
        <AssetFormModal
          asset={editing}
          existingCodes={assets.filter((x) => x.id !== editing.id).map((x) => x.assetCode)}
          personnelNames={personnel.map((p) => p.name)}
          onCancel={() => setEditing(null)}
          onSave={(a) => void handleSave(a)}
        />
      )}
    </div>
  );
}

function AssetFormModal({
  asset,
  existingCodes,
  personnelNames,
  onCancel,
  onSave,
}: {
  asset: InventoryAsset;
  existingCodes: string[];
  personnelNames: string[];
  onCancel: () => void;
  onSave: (a: InventoryAsset) => void;
}) {
  const [form, setForm] = useState<InventoryAsset>(asset);
  const set = <K extends keyof InventoryAsset>(k: K, v: InventoryAsset[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 740 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="ฟอร์มทะเบียนครุภัณฑ์">
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>
            {asset.name ? 'แก้ไขข้อมูลครุภัณฑ์' : 'ลงทะเบียนครุภัณฑ์ใหม่'}
          </div>
          <button type="button" onClick={onCancel} style={iconBtn} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>
        <div style={{ padding: 18, maxHeight: '72vh', overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <FormField label="หมวดครุภัณฑ์">
            <select
              value={form.categoryCode}
              onChange={(e) => {
                const code = e.target.value as AssetCategoryCode;
                setForm((f) => ({
                  ...f,
                  categoryCode: code,
                  assetCode: asset.name ? f.assetCode : nextAssetCode(existingCodes, code, f.fiscalYear),
                }));
              }}
              style={inputStyle}
            >
              {ASSET_CATEGORIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="เลขทะเบียนครุภัณฑ์ *">
            <input value={form.assetCode} onChange={(e) => set('assetCode', e.target.value)} style={inputStyle} placeholder="7440-001-0001/2569" />
          </FormField>
          <FormField label="รหัส GFMIS (ถ้ามี)">
            <input value={form.gfmisCode || ''} onChange={(e) => set('gfmisCode', e.target.value)} style={inputStyle} placeholder="เช่น 100000012345" />
          </FormField>
          <FormField label="ชื่อรายการครุภัณฑ์ *" full>
            <input value={form.name} onChange={(e) => set('name', e.target.value)} style={inputStyle} placeholder="เช่น เครื่องคอมพิวเตอร์ / เครื่องปรับอากาศ / โต๊ะทำงาน" />
          </FormField>
          <FormField label="ยี่ห้อ / รุ่น / คุณลักษณะ">
            <input value={form.brandModel} onChange={(e) => set('brandModel', e.target.value)} style={inputStyle} />
          </FormField>
          <FormField label="หมายเลขเครื่อง (Serial No.)">
            <input value={form.serialNo} onChange={(e) => set('serialNo', e.target.value)} style={inputStyle} />
          </FormField>
          <FormField label="จำนวน">
            <input type="number" min={1} value={form.quantity} onChange={(e) => set('quantity', Math.max(1, Number(e.target.value) || 1))} style={inputStyle} />
          </FormField>
          <FormField label="หน่วยนับ">
            <input value={form.unit} onChange={(e) => set('unit', e.target.value)} style={inputStyle} placeholder="เครื่อง / ชุด / ตัว" />
          </FormField>
          <FormField label="ราคาต่อหน่วย (บาท)">
            <input type="number" min={0} step="any" value={form.unitPrice} onChange={(e) => set('unitPrice', Math.max(0, Number(e.target.value) || 0))} style={inputStyle} />
          </FormField>
          <FormField label="วันที่ได้มา">
            <input type="date" value={form.acquiredDate} onChange={(e) => set('acquiredDate', e.target.value)} style={inputStyle} />
          </FormField>
          <FormField label="ปีงบประมาณ (พ.ศ.)">
            <input value={form.fiscalYear} onChange={(e) => set('fiscalYear', e.target.value)} style={inputStyle} />
          </FormField>
          <FormField label="แหล่งเงิน">
            <input value={form.budgetSource} onChange={(e) => set('budgetSource', e.target.value)} style={inputStyle} placeholder="เงินงบประมาณ / อุดหนุน / บริจาค" />
          </FormField>
          <FormField label="ผู้ขาย / ผู้รับจ้าง">
            <input value={form.vendorName} onChange={(e) => set('vendorName', e.target.value)} style={inputStyle} />
          </FormField>
          <FormField label="เอกสารอ้างอิง (เลขที่ใบสั่งซื้อ)">
            <input value={form.docRef} onChange={(e) => set('docRef', e.target.value)} style={inputStyle} placeholder="เช่น ใบสั่งซื้อ 012/2569" />
          </FormField>
          <FormField label="สถานที่ตั้ง / ห้องที่ใช้งาน">
            <input value={form.location} onChange={(e) => set('location', e.target.value)} style={inputStyle} placeholder="เช่น ห้องคอมพิวเตอร์ / ห้อง ป.6" />
          </FormField>
          <FormField label="ผู้รับผิดชอบดูแล">
            <input list="kmd-asset-custodians" value={form.custodianName} onChange={(e) => set('custodianName', e.target.value)} style={inputStyle} placeholder="เลือกหรือพิมพ์ชื่อครู" />
            <datalist id="kmd-asset-custodians">
              {personnelNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </FormField>
          <FormField label="สถานะครุภัณฑ์">
            <select value={form.status} onChange={(e) => set('status', e.target.value as AssetStatus)} style={inputStyle}>
              {(Object.keys(ASSET_STATUS_LABEL) as AssetStatus[]).map((s) => (
                <option key={s} value={s}>
                  {ASSET_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="อายุการใช้งาน (ปี)">
            <input type="number" min={1} max={50} value={form.usefulLifeYears ?? 5} onChange={(e) => set('usefulLifeYears', Number(e.target.value) || 5)} style={inputStyle} />
          </FormField>
          <FormField label="หมายเหตุ" full>
            <input value={form.notes} onChange={(e) => set('notes', e.target.value)} style={inputStyle} />
          </FormField>
        </div>
        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={!form.assetCode.trim() || !form.name.trim()}
            onClick={() => onSave(form)}
            style={{ ...btnPrimary, opacity: !form.assetCode.trim() || !form.name.trim() ? 0.5 : 1 }}
          >
            <Save size={15} /> บันทึกครุภัณฑ์
          </button>
        </div>
      </div>
    </div>
  );
}

function FormField({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, gridColumn: full ? '1 / -1' : undefined }}>
      <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155' }}>{label}</span>
      {children}
    </label>
  );
}

function KpiBox({ label, value, sub, accent }: { label: string; value: string; sub: string; accent: string }) {
  return (
    <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 16px', border: '1px solid #E2E8F0', boxShadow: '0 2px 8px rgba(15,23,42,0.03)' }}>
      <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B' }}>{label}</div>
      <div style={{ fontSize: '1.3rem', fontWeight: 900, color: accent, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: 2 }}>{sub}</div>
    </div>
  );
}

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

const iconBtn: React.CSSProperties = {
  background: '#F8FAFC',
  color: '#334155',
  border: '1px solid #CBD5E1',
  borderRadius: 7,
  padding: 6,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
};

const modalBackdrop: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(15, 23, 42, 0.5)',
  zIndex: 60,
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'center',
  padding: '28px 14px',
  overflowY: 'auto',
};

const modalBox: React.CSSProperties = {
  width: '100%',
  background: '#FFFFFF',
  borderRadius: 16,
  boxShadow: '0 20px 50px rgba(15,23,42,0.25)',
  overflow: 'hidden',
};

const modalHeader: React.CSSProperties = {
  padding: '14px 18px',
  borderBottom: '1px solid #E2E8F0',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
};

const modalFooter: React.CSSProperties = {
  padding: '12px 18px',
  borderTop: '1px solid #E2E8F0',
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 8,
  background: '#F8FAFC',
};

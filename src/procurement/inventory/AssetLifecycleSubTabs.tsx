// ============================================================================
// โมดูลย่อยของทะเบียนครุภัณฑ์:
// 1. ยืม - คืนครุภัณฑ์ (AssetBorrowView)
// 2. ประวัติการซ่อมบำรุง & ค่าใช้จ่าย (AssetRepairView)
// 3. คำนวณค่าเสื่อมราคาอัตโนมัติ (AssetDepreciationView)
// 4. ทะเบียนจำหน่ายครุภัณฑ์ (AssetDisposalView)
// 5. หน้าต่างดูรายละเอียดครุภัณฑ์ 1 ชิ้น ("เครื่องนี้อยู่ที่ใคร?") (AssetDetailModal)
// ============================================================================

import { useMemo, useState } from 'react';
import {
  Archive,
  Calculator,
  CheckCircle2,
  Download,
  Pencil,
  Plus,
  Printer,
  Repeat,
  RotateCcw,
  Save,
  Wrench,
  X,
} from 'lucide-react';
import { SCHOOL_NAME } from '../../config/siteLinks';
import { downloadCsvReport, makeReportRows } from '../../utils/csvReport';
import { todayISO, uid } from '../types/procurement.ts';
import { formatMoney, formatThaiDateShort } from '../utils/thaiFormatters.ts';
import {
  calculateAssetDepreciation,
  isBorrowOverdue,
  nextBorrowNo,
  nextRepairNo,
} from './inventoryUtils.ts';
import {
  ASSET_CATEGORY_MAP,
  ASSET_STATUS_LABEL,
  BORROW_STATUS_LABEL,
  DISPOSAL_METHODS,
  REPAIR_STATUS_LABEL,
  type AssetBorrowRecord,
  type AssetRepairRecord,
  type DisposalMethod,
  type InventoryAsset,
  type RepairStatus,
} from './types.ts';
import type { InventoryStore } from './useInventoryStore.ts';

// ---------------------------------------------------------------------------
// 1. ยืม - คืนครุภัณฑ์ (Borrow / Return)
// ---------------------------------------------------------------------------

export function AssetBorrowView({
  store,
  fiscalYear,
  canManage,
  currentUser,
  personnelNames,
  onPrintForm,
  onNotify,
}: {
  store: InventoryStore;
  fiscalYear: string;
  canManage: boolean;
  currentUser: { name: string; email: string };
  personnelNames: string[];
  onPrintForm?: (formId: string, refId?: string) => void;
  onNotify: (msg: string) => void;
}) {
  const { assets, borrows } = store;
  const today = todayISO();
  const [statusFilter, setStatusFilter] = useState<'all' | 'borrowed' | 'overdue' | 'returned'>('all');
  const [creating, setCreating] = useState(false);
  const [returning, setReturning] = useState<AssetBorrowRecord | null>(null);

  const disposedAssetIds = useMemo(
    () => new Set(assets.filter((a) => a.status === 'disposed').map((a) => a.id)),
    [assets],
  );
  const borrowedAssetIds = useMemo(
    () => new Set(borrows.filter((b) => b.status === 'borrowed').map((b) => b.assetId)),
    [borrows],
  );
  const availableAssets = useMemo(
    () => assets.filter((a) => a.status === 'active' && !borrowedAssetIds.has(a.id)),
    [assets, borrowedAssetIds],
  );

  const activeCount = borrows.filter((b) => b.status === 'borrowed' && !disposedAssetIds.has(b.assetId)).length;
  const overdueCount = borrows.filter((b) => !disposedAssetIds.has(b.assetId) && isBorrowOverdue(b, today)).length;
  const returnedCount = borrows.filter((b) => b.status === 'returned').length;

  const filtered = useMemo(() => {
    return borrows.filter((b) => {
      if (statusFilter === 'borrowed') return b.status === 'borrowed' && !disposedAssetIds.has(b.assetId);
      if (statusFilter === 'overdue') return !disposedAssetIds.has(b.assetId) && isBorrowOverdue(b, today);
      if (statusFilter === 'returned') return b.status === 'returned';
      return true;
    });
  }, [borrows, statusFilter, today, disposedAssetIds]);

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Pill active={statusFilter === 'all'} onClick={() => setStatusFilter('all')} label={`ทั้งหมด (${borrows.length})`} />
          <Pill active={statusFilter === 'borrowed'} onClick={() => setStatusFilter('borrowed')} label={`กำลังยืม (${activeCount})`} />
          <Pill active={statusFilter === 'overdue'} onClick={() => setStatusFilter('overdue')} label={`เลยกำหนดคืน (${overdueCount})`} warn={overdueCount > 0} />
          <Pill active={statusFilter === 'returned'} onClick={() => setStatusFilter('returned')} label={`คืนแล้ว (${returnedCount})`} />
        </div>
        {canManage && (
          <button type="button" onClick={() => setCreating(true)} disabled={availableAssets.length === 0} style={btnPrimary}>
            <Plus size={15} /> บันทึกยืมครุภัณฑ์
          </button>
        )}
      </div>

      <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 12 }}>
        <table style={{ width: '100%', minWidth: 840, borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.75rem' }}>
              <th style={{ padding: '9px 12px' }}>เลขที่ใบยืม</th>
              <th style={{ padding: '9px 12px' }}>ครุภัณฑ์ที่ยืม</th>
              <th style={{ padding: '9px 12px' }}>ผู้ยืม / ห้องงาน</th>
              <th style={{ padding: '9px 12px' }}>วันที่ยืม – กำหนดคืน</th>
              <th style={{ padding: '9px 12px' }}>สถานะ</th>
              <th style={{ padding: '9px 12px', textAlign: 'right' }}>ดำเนินการ</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((b) => {
              const overdue = isBorrowOverdue(b, today);
              return (
                <tr key={b.id} style={{ borderBottom: '1px solid #F1F5F9', background: overdue ? '#FEF2F266' : undefined }}>
                  <td style={{ padding: '9px 12px', fontFamily: 'monospace', fontWeight: 800 }}>{b.borrowNo}</td>
                  <td style={{ padding: '9px 12px' }}>
                    <div style={{ fontWeight: 800, color: '#0F172A' }}>{b.assetName}</div>
                    <div style={{ fontSize: '0.73rem', color: '#64748B', fontFamily: 'monospace' }}>{b.assetCode}</div>
                  </td>
                  <td style={{ padding: '9px 12px' }}>
                    <div style={{ fontWeight: 700 }}>{b.borrowerName}</div>
                    <div style={{ fontSize: '0.73rem', color: '#64748B' }}>
                      {b.department || b.borrowerPosition || '—'} · {b.purpose}
                    </div>
                  </td>
                  <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>
                    <div>ยืม: {formatThaiDateShort(b.borrowDate) || b.borrowDate}</div>
                    <div style={{ fontSize: '0.74rem', color: overdue ? '#DC2626' : '#64748B', fontWeight: overdue ? 800 : 600 }}>
                      คืน: {b.returnDate ? `${formatThaiDateShort(b.returnDate)} (คืนแล้ว)` : formatThaiDateShort(b.dueDate) || '—'}
                    </div>
                  </td>
                  <td style={{ padding: '9px 12px' }}>
                    <span
                      style={{
                        padding: '2px 9px',
                        borderRadius: 999,
                        fontSize: '0.73rem',
                        fontWeight: 800,
                        background: b.status === 'returned' ? '#ECFDF5' : overdue ? '#FEE2E2' : '#EFF6FF',
                        color: b.status === 'returned' ? '#047857' : overdue ? '#B91C1C' : '#1D4ED8',
                      }}
                    >
                      {overdue ? 'เลยกำหนดคืน!' : BORROW_STATUS_LABEL[b.status]}
                    </span>
                    {b.status === 'returned' && b.returnCondition && (
                      <div style={{ marginTop: 3 }}>
                        <span
                          style={{
                            padding: '1px 7px',
                            borderRadius: 999,
                            fontSize: '0.68rem',
                            fontWeight: 800,
                            background: b.returnCondition === 'damaged' ? '#FEE2E2' : '#ECFDF5',
                            color: b.returnCondition === 'damaged' ? '#B91C1C' : '#047857',
                          }}
                        >
                          สภาพ: {b.returnCondition === 'damaged' ? 'ชำรุด' : 'ปกติ'}
                        </span>
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '9px 12px', textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                      {onPrintForm && (
                        <>
                          <button type="button" onClick={() => onPrintForm('borrow_form', b.id)} style={miniBtn}>
                            <Printer size={13} /> ใบยืม
                          </button>
                          <button type="button" onClick={() => onPrintForm('handover_form', b.id)} style={miniBtn}>
                            ใบส่งมอบ/คืน
                          </button>
                        </>
                      )}
                      {canManage && b.status === 'borrowed' && (
                        <button
                          type="button"
                          onClick={() => setReturning(b)}
                          style={{ ...miniBtn, background: '#ECFDF5', color: '#047857', borderColor: '#A7F3D0' }}
                        >
                          <RotateCcw size={13} /> รับคืน
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} style={{ padding: 26, textAlign: 'center', color: '#64748B' }}>
                  ยังไม่มีรายการยืม–คืนครุภัณฑ์
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {creating && (
        <BorrowFormModal
          assets={availableAssets}
          defaultBorrowNo={nextBorrowNo(borrows.map((b) => b.borrowNo), fiscalYear)}
          personnelNames={personnelNames}
          approverName={currentUser.name}
          onCancel={() => setCreating(false)}
          onSave={async (rec) => {
            await store.saveBorrow(rec);
            setCreating(false);
            onNotify(`บันทึกใบยืมครุภัณฑ์ ${rec.borrowNo} ให้คุณ${rec.borrowerName} แล้ว`);
          }}
        />
      )}

      {returning && (
        <ReturnAssetModal
          borrow={returning}
          onCancel={() => setReturning(null)}
          onConfirm={async (returnDate, condition, note) => {
            await store.saveBorrow({
              ...returning,
              status: 'returned',
              returnDate,
              returnCondition: condition,
              notes: note || returning.notes,
            });
            if (condition === 'damaged') {
              const target = assets.find((a) => a.id === returning.assetId);
              if (target) {
                const damageNote = `ชำรุดตอนรับคืน (${returnDate})${note ? `: ${note}` : ''}`;
                const combinedNotes = target.notes ? `${target.notes} | ${damageNote}` : damageNote;
                await store.saveAsset({ ...target, status: 'damaged', notes: combinedNotes });
              }
            }
            setReturning(null);
            onNotify(`รับคืนครุภัณฑ์ ${returning.assetCode} เรียบร้อยแล้ว`);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. ประวัติการซ่อมบำรุง & ค่าใช้จ่าย (Repair History & Costs)
// ---------------------------------------------------------------------------

export function AssetRepairView({
  store,
  fiscalYear,
  canManage,
  currentUser,
  onPrintForm,
  onNotify,
}: {
  store: InventoryStore;
  fiscalYear: string;
  canManage: boolean;
  currentUser: { name: string; email: string };
  onPrintForm?: (formId: string, refId?: string) => void;
  onNotify: (msg: string) => void;
}) {
  const { assets, repairs } = store;
  const [assetFilter, setAssetFilter] = useState<string>('ALL');
  const [editing, setEditing] = useState<AssetRepairRecord | null>(null);

  const filtered = useMemo(
    () => (assetFilter === 'ALL' ? repairs : repairs.filter((r) => r.assetId === assetFilter)),
    [repairs, assetFilter],
  );
  const totalCost = filtered.reduce((s, r) => s + (Number(r.cost) || 0), 0);
  const openCount = repairs.filter((r) => r.status === 'reported' || r.status === 'in_repair').length;

  const newRepair = (): AssetRepairRecord => {
    const first = assets.find((a) => a.status !== 'disposed');
    const now = new Date().toISOString();
    return {
      id: uid(),
      repairNo: nextRepairNo(repairs.map((r) => r.repairNo), fiscalYear),
      assetId: first?.id || '',
      assetCode: first?.assetCode || '',
      assetName: first?.name || '',
      reportDate: todayISO(),
      reporterName: currentUser.name,
      symptom: '',
      vendorName: '',
      cost: 0,
      sentDate: todayISO(),
      status: 'in_repair',
      notes: '',
      createdAt: now,
      updatedAt: now,
    };
  };

  const handleSaveRepair = async (rec: AssetRepairRecord) => {
    await store.saveRepair(rec);
    const target = assets.find((a) => a.id === rec.assetId);
    if (target && target.status !== 'disposed') {
      const assetRepairs = repairs.some((x) => x.id === rec.id)
        ? repairs.map((x) => (x.id === rec.id ? rec : x))
        : [...repairs, rec];
      const related = assetRepairs.filter((x) => x.assetId === rec.assetId);
      const hasOpen = related.some((x) => x.status === 'reported' || x.status === 'in_repair');
      const hasUnrepairable = related.some((x) => x.status === 'unrepairable');
      const nextAssetStatus = hasOpen ? 'repairing' : hasUnrepairable ? 'damaged' : 'active';
      if (target.status !== nextAssetStatus) {
        await store.saveAsset({ ...target, status: nextAssetStatus });
      }
    }
    if (rec.requisitionId) {
      const linkedReq = store.requisitions.find((q) => q.id === rec.requisitionId);
      if (linkedReq && linkedReq.status !== 'rejected') {
        const nextReqStatus = rec.status === 'completed' ? 'completed' : 'in_repair';
        if (linkedReq.status !== nextReqStatus) {
          await store.saveRequisition({ ...linkedReq, status: nextReqStatus });
        }
      }
    }
    setEditing(null);
    onNotify(`บันทึกประวัติซ่อมบำรุง ${rec.repairNo} แล้ว`);
  };

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <select value={assetFilter} onChange={(e) => setAssetFilter(e.target.value)} style={{ ...inputStyle, width: 'auto', minWidth: 230 }}>
            <option value="ALL">ครุภัณฑ์ทั้งหมด ({repairs.length} ครั้ง · รวม {formatMoney(repairs.reduce((s, r) => s + (r.cost || 0), 0))} บ.)</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.assetCode} — {a.name}
              </option>
            ))}
          </select>
          <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#B45309', background: '#FFFBEB', padding: '5px 11px', borderRadius: 999, border: '1px solid #FDE68A' }}>
            กำลังซ่อม {openCount} · ค่าซ่อมรวม {formatMoney(totalCost)} บาท
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {onPrintForm && (
            <button type="button" onClick={() => onPrintForm('repair_history', assetFilter === 'ALL' ? undefined : assetFilter)} style={btnSecondary}>
              <Printer size={15} /> พิมพ์/Word ประวัติซ่อม
            </button>
          )}
          {canManage && (
            <button type="button" onClick={() => setEditing(newRepair())} disabled={assets.length === 0} style={btnPrimary}>
              <Wrench size={15} /> บันทึกส่งซ่อมใหม่
            </button>
          )}
        </div>
      </div>

      <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 12 }}>
        <table style={{ width: '100%', minWidth: 840, borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.75rem' }}>
              <th style={{ padding: '9px 12px' }}>เลขที่ / วันที่</th>
              <th style={{ padding: '9px 12px' }}>ครุภัณฑ์</th>
              <th style={{ padding: '9px 12px' }}>อาการชำรุด / ร้านซ่อม</th>
              <th style={{ padding: '9px 12px', textAlign: 'right' }}>ค่าซ่อม (บาท)</th>
              <th style={{ padding: '9px 12px' }}>สถานะ</th>
              {canManage && <th style={{ padding: '9px 12px', textAlign: 'right' }}>จัดการ</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>
                  <div style={{ fontWeight: 800, fontFamily: 'monospace' }}>{r.repairNo}</div>
                  <div style={{ fontSize: '0.73rem', color: '#64748B' }}>{formatThaiDateShort(r.reportDate) || r.reportDate}</div>
                </td>
                <td style={{ padding: '9px 12px' }}>
                  <div style={{ fontWeight: 800 }}>{r.assetName}</div>
                  <div style={{ fontSize: '0.73rem', color: '#64748B', fontFamily: 'monospace' }}>{r.assetCode}</div>
                </td>
                <td style={{ padding: '9px 12px' }}>
                  <div>{r.symptom}</div>
                  <div style={{ fontSize: '0.73rem', color: '#64748B' }}>
                    ร้าน/ผู้ซ่อม: {r.vendorName || '—'}
                    {r.completedDate ? ` · เสร็จ ${formatThaiDateShort(r.completedDate)}` : ''}
                  </div>
                </td>
                <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                  {formatMoney(r.cost || 0)}
                </td>
                <td style={{ padding: '9px 12px' }}>
                  <span
                    style={{
                      padding: '2px 9px',
                      borderRadius: 999,
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      background: r.status === 'completed' ? '#ECFDF5' : r.status === 'unrepairable' ? '#FEE2E2' : '#FFFBEB',
                      color: r.status === 'completed' ? '#047857' : r.status === 'unrepairable' ? '#B91C1C' : '#B45309',
                    }}
                  >
                    {REPAIR_STATUS_LABEL[r.status]}
                  </span>
                </td>
                {canManage && (
                  <td style={{ padding: '9px 12px', textAlign: 'right' }}>
                    <button type="button" onClick={() => setEditing(r)} style={miniBtn}>
                      <Pencil size={13} /> แก้ไข/อัปเดต
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={canManage ? 6 : 5} style={{ padding: 26, textAlign: 'center', color: '#64748B' }}>
                  ยังไม่มีประวัติการซ่อมบำรุงครุภัณฑ์
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <RepairFormModal
          repair={editing}
          assets={assets}
          onCancel={() => setEditing(null)}
          onSave={(rec) => void handleSaveRepair(rec)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. คำนวณค่าเสื่อมราคาอัตโนมัติ (Depreciation Schedule)
// ---------------------------------------------------------------------------

export function AssetDepreciationView({
  assets,
  fiscalYear,
  onPrintForm,
  onNotify,
}: {
  assets: InventoryAsset[];
  fiscalYear: string;
  onPrintForm?: (formId: string) => void;
  onNotify: (msg: string) => void;
}) {
  const activeAssets = useMemo(() => assets.filter((a) => a.status !== 'disposed'), [assets]);
  // Filter out assets not yet acquired by the end of the selected fiscal year so cost - accumulated = netBookValue
  const rows = useMemo(
    () =>
      activeAssets
        .map((a) => ({ asset: a, dep: calculateAssetDepreciation(a, fiscalYear) }))
        .filter((r) => !r.dep.notYetAcquired),
    [activeAssets, fiscalYear],
  );
  const totals = useMemo(() => {
    let cost = 0;
    let yearly = 0;
    let accum = 0;
    let net = 0;
    for (const r of rows) {
      cost += r.dep.cost;
      yearly += r.dep.yearlyDepreciation;
      accum += r.dep.accumulatedDepreciation;
      net += r.dep.netBookValue;
    }
    return { cost, yearly, accum, net };
  }, [rows]);

  const exportCsv = () => {
    const csvRows = makeReportRows({
      title: `รายงานการคำนวณค่าเสื่อมราคาครุภัณฑ์ ประจำปีงบประมาณ พ.ศ. ${fiscalYear} — ${SCHOOL_NAME}`,
      subtitle: 'วิธีเส้นตรง (คงเหลือมูลค่าซาก 1 บาท ตามเกณฑ์กรมบัญชีกลาง)',
      headers: ['เลขทะเบียน', 'ชื่อครุภัณฑ์', 'วันที่ได้มา', 'อายุใช้งาน (ปี)', 'อัตรา/ปี (%)', 'ราคาทุน (บาท)', 'ค่าเสื่อมปีนี้ (บาท)', 'ค่าเสื่อมสะสม (บาท)', 'มูลค่าสุทธิ (บาท)', 'สถานะ'],
      rows: rows.map(({ asset: a, dep: d }) => [
        a.assetCode,
        a.name,
        a.acquiredDate,
        d.usefulLifeYears,
        d.annualRatePct,
        d.cost,
        d.yearlyDepreciation,
        d.accumulatedDepreciation,
        d.netBookValue,
        d.isFullyDepreciated ? 'คิดค่าเสื่อมครบแล้ว' : 'คิดค่าเสื่อม',
      ]),
    });
    downloadCsvReport(`รายงานค่าเสื่อมราคาครุภัณฑ์-${fiscalYear}`, csvRows);
    onNotify('ส่งออก CSV รายงานค่าเสื่อมราคาแล้ว');
  };

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10 }}>
        <MiniKpi label="ราคาทุนรวมทั้งหมด" value={`${formatMoney(totals.cost)} บ.`} color="#0F172A" />
        <MiniKpi label={`ค่าเสื่อมราคาปีงบ ${fiscalYear}`} value={`${formatMoney(totals.yearly)} บ.`} color="#EA580C" />
        <MiniKpi label="ค่าเสื่อมราคาสะสม" value={`${formatMoney(totals.accum)} บ.`} color="#D97706" />
        <MiniKpi label="มูลค่าสุทธิคงเหลือ" value={`${formatMoney(totals.net)} บ.`} color="#0F766E" />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ fontSize: '0.8rem', color: '#475569', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Calculator size={15} color="#4F46E5" />
          คำนวณอัตโนมัติวิธีเส้นตรง ณ วันที่ 30 กันยายน {fiscalYear} (คงเหลือมูลค่าซาก 1.00 บาท เมื่อครบอายุการใช้งาน)
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {onPrintForm && (
            <button type="button" onClick={() => onPrintForm('depreciation_report')} style={btnPrimary}>
              <Printer size={15} /> พิมพ์/Word รายงานค่าเสื่อมราคา
            </button>
          )}
          <button type="button" onClick={exportCsv} disabled={rows.length === 0} style={btnSecondary}>
            <Download size={15} /> CSV
          </button>
        </div>
      </div>

      <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 12 }}>
        <table style={{ width: '100%', minWidth: 920, borderCollapse: 'collapse', fontSize: '0.82rem' }}>
          <thead>
            <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.75rem' }}>
              <th style={{ padding: '9px 12px' }}>เลขทะเบียน / ชื่อครุภัณฑ์</th>
              <th style={{ padding: '9px 10px' }}>ได้มา / อายุ</th>
              <th style={{ padding: '9px 10px', textAlign: 'right' }}>ราคาทุน</th>
              <th style={{ padding: '9px 10px', textAlign: 'right' }}>ค่าเสื่อมปีนี้</th>
              <th style={{ padding: '9px 10px', textAlign: 'right' }}>ค่าเสื่อมสะสม</th>
              <th style={{ padding: '9px 10px', textAlign: 'right' }}>มูลค่าสุทธิ</th>
              <th style={{ padding: '9px 12px', textAlign: 'center' }}>สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ asset: a, dep: d }) => (
              <tr key={a.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                <td style={{ padding: '9px 12px' }}>
                  <div style={{ fontWeight: 800 }}>{a.name}</div>
                  <div style={{ fontSize: '0.73rem', color: '#64748B', fontFamily: 'monospace' }}>{a.assetCode}</div>
                </td>
                <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>
                  <div>{formatThaiDateShort(a.acquiredDate) || '—'}</div>
                  <div style={{ fontSize: '0.72rem', color: '#64748B' }}>
                    {d.usefulLifeYears} ปี ({d.annualRatePct}%/ปี)
                  </div>
                </td>
                <td style={{ padding: '9px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{formatMoney(d.cost)}</td>
                <td style={{ padding: '9px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#EA580C', fontWeight: 700 }}>
                  {formatMoney(d.yearlyDepreciation)}
                </td>
                <td style={{ padding: '9px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#B45309' }}>
                  {formatMoney(d.accumulatedDepreciation)}
                </td>
                <td style={{ padding: '9px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 900, color: '#0F766E' }}>
                  {formatMoney(d.netBookValue)}
                </td>
                <td style={{ padding: '9px 12px', textAlign: 'center' }}>
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 999,
                      fontSize: '0.71rem',
                      fontWeight: 800,
                      background: d.isFullyDepreciated ? '#F1F5F9' : '#ECFDF5',
                      color: d.isFullyDepreciated ? '#475569' : '#047857',
                    }}
                  >
                    {d.isFullyDepreciated ? 'ครบอายุ (1 บ.)' : 'คิดค่าเสื่อม'}
                  </span>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} style={{ padding: 26, textAlign: 'center', color: '#64748B' }}>
                  ยังไม่มีรายการครุภัณฑ์สำหรับคำนวณค่าเสื่อมราคา
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. ทะเบียนจำหน่ายครุภัณฑ์ (Asset Disposal)
// ---------------------------------------------------------------------------

export function AssetDisposalView({
  store,
  canManage,
  initialAssetId,
  onConsumeInitialAsset,
  onNotify,
}: {
  store: InventoryStore;
  canManage: boolean;
  initialAssetId?: string | null;
  onConsumeInitialAsset?: () => void;
  onNotify: (msg: string) => void;
}) {
  const { assets, borrows } = store;
  const disposed = useMemo(() => assets.filter((a) => a.status === 'disposed'), [assets]);
  const disposable = useMemo(() => assets.filter((a) => a.status !== 'disposed'), [assets]);
  const [creating, setCreating] = useState(() => !!initialAssetId);
  const [presetAssetId, setPresetAssetId] = useState<string | null>(() => initialAssetId || null);

  if (initialAssetId && !creating) {
    setPresetAssetId(initialAssetId);
    setCreating(true);
    onConsumeInitialAsset?.();
  }

  const totalProceeds = disposed.reduce((s, a) => s + (Number(a.disposalProceeds) || 0), 0);

  return (
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ fontSize: '0.84rem', fontWeight: 700, color: '#334155' }}>
          ครุภัณฑ์ที่จำหน่ายออกจากทะเบียนแล้ว <b>{disposed.length} รายการ</b> · เงินที่ได้จากการจำหน่ายรวม <b>{formatMoney(totalProceeds)} บาท</b>
        </div>
        {canManage && (
          <button type="button" onClick={() => setCreating(true)} disabled={disposable.length === 0} style={{ ...btnPrimary, background: '#B91C1C' }}>
            <Archive size={15} /> บันทึกจำหน่ายครุภัณฑ์
          </button>
        )}
      </div>

      <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 12 }}>
        <table style={{ width: '100%', minWidth: 800, borderCollapse: 'collapse', fontSize: '0.83rem' }}>
          <thead>
            <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.75rem' }}>
              <th style={{ padding: '9px 12px' }}>วันที่จำหน่าย</th>
              <th style={{ padding: '9px 12px' }}>เลขทะเบียน / ครุภัณฑ์</th>
              <th style={{ padding: '9px 12px' }}>วิธีจำหน่าย / เลขอนุมัติ</th>
              <th style={{ padding: '9px 12px', textAlign: 'right' }}>ราคาทุนเดิม</th>
              <th style={{ padding: '9px 12px', textAlign: 'right' }}>เงินที่ได้รับ (บาท)</th>
              <th style={{ padding: '9px 12px' }}>หมายเหตุ</th>
            </tr>
          </thead>
          <tbody>
            {disposed.map((a) => (
              <tr key={a.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>{formatThaiDateShort(a.disposalDate || '') || '—'}</td>
                <td style={{ padding: '9px 12px' }}>
                  <div style={{ fontWeight: 800 }}>{a.name}</div>
                  <div style={{ fontSize: '0.73rem', color: '#64748B', fontFamily: 'monospace' }}>{a.assetCode}</div>
                </td>
                <td style={{ padding: '9px 12px' }}>
                  <div style={{ fontWeight: 700 }}>{a.disposalMethod || 'จำหน่ายตามระเบียบ'}</div>
                  {a.disposalDocNo && <div style={{ fontSize: '0.73rem', color: '#64748B' }}>หนังสือ: {a.disposalDocNo}</div>}
                </td>
                <td style={{ padding: '9px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{formatMoney(a.quantity * a.unitPrice)}</td>
                <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{formatMoney(a.disposalProceeds || 0)}</td>
                <td style={{ padding: '9px 12px', fontSize: '0.78rem', color: '#475569' }}>{a.notes || '—'}</td>
              </tr>
            ))}
            {disposed.length === 0 && (
              <tr>
                <td colSpan={6} style={{ padding: 26, textAlign: 'center', color: '#64748B' }}>
                  ยังไม่มีรายการจำหน่ายครุภัณฑ์ (ข้อมูลที่จำหน่ายจะถูกเก็บประวัติไว้ไม่ลบถาวร)
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {creating && (
        <DisposalModal
          assets={disposable}
          defaultAssetId={presetAssetId || undefined}
          onCancel={() => {
            setCreating(false);
            setPresetAssetId(null);
            onConsumeInitialAsset?.();
          }}
          onConfirm={async (asset, method, date, docNo, proceeds, note) => {
            const activeBorrow = borrows.find((b) => b.assetId === asset.id && b.status === 'borrowed');
            if (activeBorrow) {
              window.alert(`ไม่สามารถจำหน่ายครุภัณฑ์ "${asset.name}" (${asset.assetCode}) ได้\nเนื่องจากกำลังถูกยืมโดยคุณ${activeBorrow.borrowerName} (${activeBorrow.borrowNo}) กรุณารับคืนก่อนทำการจำหน่าย`);
              return;
            }
            await store.saveAsset({
              ...asset,
              status: 'disposed',
              disposalDate: date,
              disposalMethod: method,
              disposalDocNo: docNo,
              disposalProceeds: proceeds,
              notes: note || asset.notes,
            });
            setCreating(false);
            setPresetAssetId(null);
            onConsumeInitialAsset?.();
            onNotify(`บันทึกจำหน่ายครุภัณฑ์ ${asset.assetCode} เรียบร้อยแล้ว`);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. หน้าต่างรายละเอียดครุภัณฑ์ 1 ชิ้น ("เครื่องนี้อยู่ที่ใคร?")
// ---------------------------------------------------------------------------

export function AssetDetailModal({
  asset,
  fiscalYear,
  borrows,
  repairs,
  onClose,
  onPrintCard,
}: {
  asset: InventoryAsset;
  fiscalYear: string;
  borrows: AssetBorrowRecord[];
  repairs: AssetRepairRecord[];
  onClose: () => void;
  onPrintCard?: () => void;
}) {
  const assetBorrows = borrows.filter((b) => b.assetId === asset.id);
  const currentBorrow = assetBorrows.find((b) => b.status === 'borrowed');
  const assetRepairs = repairs.filter((r) => r.assetId === asset.id);
  const repairTotal = assetRepairs.reduce((s, r) => s + (r.cost || 0), 0);
  const dep = calculateAssetDepreciation(asset, fiscalYear);

  return (
    <div style={modalBackdrop} onMouseDown={onClose}>
      <div style={{ ...modalBox, maxWidth: 740 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`รายละเอียดครุภัณฑ์ ${asset.assetCode}`}>
        <div style={{ ...modalHeader, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0, flex: '1 1 200px' }}>
            <div style={{ fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>{asset.name}</div>
            <div style={{ fontSize: '0.78rem', color: '#64748B', fontFamily: 'monospace' }}>
              {asset.assetCode} · {ASSET_CATEGORY_MAP[asset.categoryCode]}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
            {onPrintCard && (
              <button type="button" onClick={onPrintCard} style={{ ...btnPrimary, whiteSpace: 'nowrap' }}>
                <Printer size={14} /> พิมพ์ทะเบียนคุมรายตัว
              </button>
            )}
            <button type="button" onClick={onClose} style={miniBtn} aria-label="ปิด">
              <X size={16} />
            </button>
          </div>
        </div>

        <div style={{ padding: 18, maxHeight: '74vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Who has it right now? */}
          <div
            style={{
              background: currentBorrow ? '#EFF6FF' : '#F0FDFA',
              border: `1px solid ${currentBorrow ? '#BFDBFE' : '#99F6E4'}`,
              borderRadius: 12,
              padding: '12px 14px',
            }}
          >
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: currentBorrow ? '#1D4ED8' : '#0F766E' }}>
              ตำแหน่งและผู้ครอบครองปัจจุบัน
            </div>
            {currentBorrow ? (
              <div style={{ fontSize: '0.92rem', fontWeight: 900, color: '#1E3A8A', marginTop: 2 }}>
                กำลังถูกยืมโดย: {currentBorrow.borrowerName} ({currentBorrow.department || '—'}) · กำหนดคืน {formatThaiDateShort(currentBorrow.dueDate)}
              </div>
            ) : (
              <div style={{ fontSize: '0.92rem', fontWeight: 900, color: '#115E59', marginTop: 2 }}>
                ประจำอยู่ที่: {asset.location || 'ไม่ระบุห้อง'} · ผู้ดูแลรับผิดชอบ: {asset.custodianName || '—'} ({ASSET_STATUS_LABEL[asset.status]})
              </div>
            )}
          </div>

          {/* Info Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, fontSize: '0.82rem' }}>
            <InfoPair label="ยี่ห้อ / รุ่น" value={asset.brandModel || '—'} />
            <InfoPair label="หมายเลขเครื่อง (S/N)" value={asset.serialNo || '—'} />
            <InfoPair label="วันที่ได้มา" value={formatThaiDateShort(asset.acquiredDate) || '—'} />
            <InfoPair label="ราคาทุน" value={`${formatMoney(dep.cost)} บาท`} />
            <InfoPair label={`ค่าเสื่อมสะสม (ปีงบ ${fiscalYear})`} value={`${formatMoney(dep.accumulatedDepreciation)} บาท`} />
            <InfoPair label="มูลค่าสุทธิคงเหลือ" value={`${formatMoney(dep.netBookValue)} บาท`} />
            <InfoPair label="ผู้ขาย / เอกสาร" value={`${asset.vendorName || '—'} (${asset.docRef || '—'})`} />
            <InfoPair label="ค่าซ่อมบำรุงสะสม" value={`${formatMoney(repairTotal)} บาท (${assetRepairs.length} ครั้ง)`} />
          </div>

          {/* Borrow & Repair mini histories */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            <div style={{ border: '1px solid #E2E8F0', borderRadius: 10, padding: 12 }}>
              <div style={{ fontWeight: 800, fontSize: '0.82rem', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                <Repeat size={14} color="#2563EB" /> ประวัติการยืม–คืน ({assetBorrows.length})
              </div>
              {assetBorrows.length === 0 ? (
                <div style={{ fontSize: '0.78rem', color: '#94A3B8' }}>ยังไม่เคยมีการยืมออก</div>
              ) : (
                assetBorrows.slice(0, 5).map((b) => (
                  <div key={b.id} style={{ fontSize: '0.78rem', padding: '5px 0', borderBottom: '1px solid #F1F5F9' }}>
                    <b>{b.borrowerName}</b> ({formatThaiDateShort(b.borrowDate)}) — {BORROW_STATUS_LABEL[b.status]}
                  </div>
                ))
              )}
            </div>

            <div style={{ border: '1px solid #E2E8F0', borderRadius: 10, padding: 12 }}>
              <div style={{ fontWeight: 800, fontSize: '0.82rem', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                <Wrench size={14} color="#D97706" /> ประวัติการซ่อมบำรุง ({assetRepairs.length})
              </div>
              {assetRepairs.length === 0 ? (
                <div style={{ fontSize: '0.78rem', color: '#94A3B8' }}>ยังไม่เคยมีประวัติส่งซ่อม</div>
              ) : (
                assetRepairs.slice(0, 5).map((r) => (
                  <div key={r.id} style={{ fontSize: '0.78rem', padding: '5px 0', borderBottom: '1px solid #F1F5F9' }}>
                    <b>{r.symptom}</b> ({formatThaiDateShort(r.reportDate)}) · {formatMoney(r.cost || 0)} บ. ({REPAIR_STATUS_LABEL[r.status]})
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

function BorrowFormModal({
  assets,
  defaultBorrowNo,
  personnelNames,
  approverName,
  onCancel,
  onSave,
}: {
  assets: InventoryAsset[];
  defaultBorrowNo: string;
  personnelNames: string[];
  approverName: string;
  onCancel: () => void;
  onSave: (rec: AssetBorrowRecord) => Promise<void>;
}) {
  const [borrowNo, setBorrowNo] = useState(defaultBorrowNo);
  const [assetId, setAssetId] = useState(assets[0]?.id || '');
  const [borrowerName, setBorrowerName] = useState('');
  const [borrowerPosition, setBorrowerPosition] = useState('ครู');
  const [department, setDepartment] = useState('');
  const [purpose, setPurpose] = useState('');
  const [borrowDate, setBorrowDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().slice(0, 10);
  });
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const picked = assets.find((a) => a.id === assetId);
  const dateInvalid = !!(borrowDate && dueDate && dueDate < borrowDate);

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 560 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="บันทึกยืมครุภัณฑ์">
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem' }}>บันทึกยืมครุภัณฑ์ ({borrowNo})</div>
          <button type="button" onClick={onCancel} style={miniBtn} aria-label="ปิด">
            <X size={15} />
          </button>
        </div>
        <div style={{ padding: 18, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <FieldBox label="เลือกครุภัณฑ์ที่พร้อมยืม *" full>
            <select value={assetId} onChange={(e) => setAssetId(e.target.value)} style={inputStyle}>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetCode} — {a.name} ({a.location || 'ไม่ระบุห้อง'})
                </option>
              ))}
            </select>
          </FieldBox>
          <FieldBox label="เลขที่ใบยืม">
            <input value={borrowNo} onChange={(e) => setBorrowNo(e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="ชื่อผู้ยืม *">
            <input list="kmd-borrow-people" value={borrowerName} onChange={(e) => setBorrowerName(e.target.value)} style={inputStyle} placeholder="เลือกหรือพิมพ์ชื่อครู" />
            <datalist id="kmd-borrow-people">
              {personnelNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </FieldBox>
          <FieldBox label="ตำแหน่ง">
            <input value={borrowerPosition} onChange={(e) => setBorrowerPosition(e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="ห้องเรียน / กลุ่มงาน">
            <input value={department} onChange={(e) => setDepartment(e.target.value)} style={inputStyle} placeholder="เช่น ห้อง ป.5 / วิชาการ" />
          </FieldBox>
          <FieldBox label="วันที่ยืม">
            <input type="date" value={borrowDate} onChange={(e) => setBorrowDate(e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="กำหนดส่งคืน">
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="วัตถุประสงค์การยืม *" full>
            <input value={purpose} onChange={(e) => setPurpose(e.target.value)} style={inputStyle} placeholder="เช่น ใช้สอน/จัดกิจกรรม/ประชุมผู้ปกครอง" />
          </FieldBox>
          <FieldBox label="หมายเหตุ" full>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} style={inputStyle} />
          </FieldBox>
          {dateInvalid && (
            <div style={{ gridColumn: '1 / -1', background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', borderRadius: 8, padding: '7px 10px', fontSize: '0.78rem', fontWeight: 700 }}>
              วันที่กำหนดส่งคืนต้องไม่น้อยกว่าวันที่ยืม
            </div>
          )}
        </div>
        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={busy || !picked || !borrowerName.trim() || !purpose.trim() || dateInvalid}
            onClick={async () => {
              if (!picked || dateInvalid || !purpose.trim() || busy) return;
              setBusy(true);
              try {
                const now = new Date().toISOString();
                await onSave({
                  id: uid(),
                  borrowNo: borrowNo.trim(),
                  assetId: picked.id,
                  assetCode: picked.assetCode,
                  assetName: picked.name,
                  borrowerName: borrowerName.trim(),
                  borrowerPosition: borrowerPosition.trim() || 'ครู',
                  department: department.trim(),
                  purpose: purpose.trim(),
                  borrowDate,
                  dueDate,
                  status: 'borrowed',
                  approverName,
                  notes: notes.trim(),
                  createdAt: now,
                  updatedAt: now,
                });
              } finally {
                setBusy(false);
              }
            }}
            style={{ ...btnPrimary, opacity: busy || !picked || !borrowerName.trim() || !purpose.trim() || dateInvalid ? 0.5 : 1 }}
          >
            <Save size={15} /> {busy ? 'กำลังบันทึก…' : 'ยืนยันบันทึกยืม'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReturnAssetModal({
  borrow,
  onCancel,
  onConfirm,
}: {
  borrow: AssetBorrowRecord;
  onCancel: () => void;
  onConfirm: (returnDate: string, condition: 'normal' | 'damaged', note: string) => Promise<void>;
}) {
  const [returnDate, setReturnDate] = useState(todayISO());
  const [condition, setCondition] = useState<'normal' | 'damaged'>('normal');
  const [note, setNote] = useState('');

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 440 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="รับคืนครุภัณฑ์">
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem' }}>รับคืนครุภัณฑ์ ({borrow.borrowNo})</div>
          <button type="button" onClick={onCancel} style={miniBtn} aria-label="ปิด">
            <X size={15} />
          </button>
        </div>
        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: '#F8FAFC', borderRadius: 10, padding: '8px 12px', fontSize: '0.82rem' }}>
            <b>{borrow.assetName}</b> ({borrow.assetCode}) · ผู้ยืม: {borrow.borrowerName}
          </div>
          <FieldBox label="วันที่รับคืน">
            <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="สภาพเมื่อรับคืน">
            <select value={condition} onChange={(e) => setCondition(e.target.value as 'normal' | 'damaged')} style={inputStyle}>
              <option value="normal">สภาพปกติสมบูรณ์</option>
              <option value="damaged">ชำรุดเสียหาย (เปลี่ยนสถานะครุภัณฑ์เป็นชำรุด)</option>
            </select>
          </FieldBox>
          <FieldBox label="หมายเหตุการรับคืน">
            <input value={note} onChange={(e) => setNote(e.target.value)} style={inputStyle} />
          </FieldBox>
        </div>
        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button type="button" onClick={() => void onConfirm(returnDate, condition, note)} style={btnPrimary}>
            <CheckCircle2 size={15} /> ยืนยันรับคืน
          </button>
        </div>
      </div>
    </div>
  );
}

function RepairFormModal({
  repair,
  assets,
  onCancel,
  onSave,
}: {
  repair: AssetRepairRecord;
  assets: InventoryAsset[];
  onCancel: () => void;
  onSave: (rec: AssetRepairRecord) => void;
}) {
  const [form, setForm] = useState(repair);
  const set = <K extends keyof AssetRepairRecord>(k: K, v: AssetRepairRecord[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 580 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="บันทึกการซ่อมบำรุงครุภัณฑ์">
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem' }}>บันทึกซ่อมบำรุงครุภัณฑ์ ({form.repairNo})</div>
          <button type="button" onClick={onCancel} style={miniBtn} aria-label="ปิด">
            <X size={15} />
          </button>
        </div>
        <div style={{ padding: 18, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <FieldBox label="ครุภัณฑ์ *" full>
            <select
              value={form.assetId}
              onChange={(e) => {
                const a = assets.find((x) => x.id === e.target.value);
                setForm((f) => ({ ...f, assetId: a?.id || '', assetCode: a?.assetCode || '', assetName: a?.name || '' }));
              }}
              style={inputStyle}
            >
              {assets
                .filter((a) => a.status !== 'disposed' || a.id === repair.assetId)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetCode} — {a.name}
                  </option>
                ))}
            </select>
          </FieldBox>
          <FieldBox label="วันที่แจ้งซ่อม">
            <input type="date" value={form.reportDate} onChange={(e) => set('reportDate', e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="สถานะการซ่อม">
            <select value={form.status} onChange={(e) => set('status', e.target.value as RepairStatus)} style={inputStyle}>
              {(Object.keys(REPAIR_STATUS_LABEL) as RepairStatus[]).map((k) => (
                <option key={k} value={k}>
                  {REPAIR_STATUS_LABEL[k]}
                </option>
              ))}
            </select>
          </FieldBox>
          <FieldBox label="อาการชำรุด / รายละเอียดการซ่อม *" full>
            <input value={form.symptom} onChange={(e) => set('symptom', e.target.value)} style={inputStyle} placeholder="เช่น เปลี่ยนหมึก/ล้างหัวพิมพ์/เปลี่ยนแบตเตอรี่" />
          </FieldBox>
          <FieldBox label="ร้านซ่อม / ช่างผู้ซ่อม">
            <input value={form.vendorName} onChange={(e) => set('vendorName', e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="ค่าใช้จ่ายในการซ่อม (บาท)">
            <input type="number" min={0} step="any" value={form.cost} onChange={(e) => set('cost', Math.max(0, Number(e.target.value) || 0))} style={inputStyle} />
          </FieldBox>
          <FieldBox label="วันที่ส่งซ่อม">
            <input type="date" value={form.sentDate || ''} onChange={(e) => set('sentDate', e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="วันที่ซ่อมเสร็จ / รับคืน">
            <input type="date" value={form.completedDate || ''} onChange={(e) => set('completedDate', e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="หมายเหตุ" full>
            <input value={form.notes} onChange={(e) => set('notes', e.target.value)} style={inputStyle} />
          </FieldBox>
        </div>
        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button type="button" disabled={!form.assetId || !form.symptom.trim()} onClick={() => onSave(form)} style={btnPrimary}>
            <Save size={15} /> บันทึกประวัติซ่อม
          </button>
        </div>
      </div>
    </div>
  );
}

function DisposalModal({
  assets,
  defaultAssetId,
  onCancel,
  onConfirm,
}: {
  assets: InventoryAsset[];
  defaultAssetId?: string;
  onCancel: () => void;
  onConfirm: (asset: InventoryAsset, method: DisposalMethod, date: string, docNo: string, proceeds: number, note: string) => Promise<void>;
}) {
  const [assetId, setAssetId] = useState(defaultAssetId && assets.some((a) => a.id === defaultAssetId) ? defaultAssetId : assets[0]?.id || '');
  const [method, setMethod] = useState<DisposalMethod>('ขายทอดตลาด');
  const [date, setDate] = useState(todayISO());
  const [docNo, setDocNo] = useState('');
  const [proceeds, setProceeds] = useState(0);
  const [note, setNote] = useState('');
  const picked = assets.find((a) => a.id === assetId);

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 520 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="บันทึกจำหน่ายครุภัณฑ์">
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem' }}>บันทึกจำหน่ายครุภัณฑ์ออกจากทะเบียน</div>
          <button type="button" onClick={onCancel} style={miniBtn} aria-label="ปิด">
            <X size={15} />
          </button>
        </div>
        <div style={{ padding: 18, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <FieldBox label="เลือกครุภัณฑ์ที่จะจำหน่าย *" full>
            <select value={assetId} onChange={(e) => setAssetId(e.target.value)} style={inputStyle}>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetCode} — {a.name} ({ASSET_STATUS_LABEL[a.status]})
                </option>
              ))}
            </select>
          </FieldBox>
          <FieldBox label="วิธีจำหน่ายตามระเบียบ">
            <select value={method} onChange={(e) => setMethod(e.target.value as DisposalMethod)} style={inputStyle}>
              {DISPOSAL_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </FieldBox>
          <FieldBox label="วันที่อนุมัติจำหน่าย">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="เลขที่หนังสืออนุมัติจำหน่าย">
            <input value={docNo} onChange={(e) => setDocNo(e.target.value)} style={inputStyle} placeholder="เช่น ศธ 04024.137/..." />
          </FieldBox>
          <FieldBox label="เงินที่ได้จากการจำหน่าย (บาท)">
            <input type="number" min={0} step="any" value={proceeds} onChange={(e) => setProceeds(Math.max(0, Number(e.target.value) || 0))} style={inputStyle} />
          </FieldBox>
          <FieldBox label="หมายเหตุ" full>
            <input value={note} onChange={(e) => setNote(e.target.value)} style={inputStyle} placeholder="รายละเอียดกรรมการสอบข้อเท็จจริง/คณะกรรมการจำหน่าย" />
          </FieldBox>
        </div>
        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={!picked}
            onClick={() => {
              if (picked) void onConfirm(picked, method, date, docNo, proceeds, note);
            }}
            style={{ ...btnPrimary, background: '#B91C1C' }}
          >
            <Archive size={15} /> ยืนยันจำหน่ายออกจากทะเบียน
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared Small UI Helpers
// ---------------------------------------------------------------------------

function Pill({ active, onClick, label, warn }: { active: boolean; onClick: () => void; label: string; warn?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: '5px 11px',
        borderRadius: 999,
        fontSize: '0.78rem',
        fontWeight: 800,
        cursor: 'pointer',
        border: active ? '1.5px solid #0F766E' : warn ? '1px solid #FCA5A5' : '1px solid #CBD5E1',
        background: active ? '#F0FDFA' : warn ? '#FEF2F2' : '#FFFFFF',
        color: active ? '#0F766E' : warn ? '#B91C1C' : '#475569',
      }}
    >
      {label}
    </button>
  );
}

function MiniKpi({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div style={{ background: '#F8FAFC', borderRadius: 12, padding: '10px 14px', border: '1px solid #E2E8F0' }}>
      <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748B' }}>{label}</div>
      <div style={{ fontSize: '1.15rem', fontWeight: 900, color, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
    </div>
  );
}

function InfoPair({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ background: '#F8FAFC', borderRadius: 8, padding: '8px 10px', border: '1px solid #E2E8F0' }}>
      <div style={{ fontSize: '0.71rem', color: '#64748B', fontWeight: 700 }}>{label}</div>
      <div style={{ fontWeight: 800, color: '#0F172A', marginTop: 2 }}>{value}</div>
    </div>
  );
}

function FieldBox({ label, children, full }: { label: string; children: React.ReactNode; full?: boolean }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, gridColumn: full ? '1 / -1' : undefined }}>
      <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155' }}>{label}</span>
      {children}
    </label>
  );
}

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

const miniBtn: React.CSSProperties = {
  background: '#F8FAFC',
  color: '#334155',
  border: '1px solid #CBD5E1',
  borderRadius: 7,
  padding: '4px 8px',
  fontSize: '0.75rem',
  fontWeight: 700,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
};

const modalBackdrop: React.CSSProperties = {
  position: 'fixed',
  inset: 0,
  background: 'rgba(15, 23, 42, 0.5)',
  zIndex: 65,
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
  gap: 10,
};

const modalFooter: React.CSSProperties = {
  padding: '12px 18px',
  borderTop: '1px solid #E2E8F0',
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 8,
  background: '#F8FAFC',
};

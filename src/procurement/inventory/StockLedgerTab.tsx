// ============================================================================
// บัญชีวัสดุคงคลังครบวงจร — Stock Ledger, Monthly Count & Fiscal Year Closing
// - แสดงยอด ยกมา / รับ / จ่าย / คงเหลือ / มูลค่าคงเหลือ รายปีงบประมาณ
// - ดูบัญชีวัสดุรายตัว (ใครรับ/ใครเบิก/วันที่/เลขที่เอกสาร ร./จ. + มูลค่าคงเหลือ)
// - ตรวจนับวัสดุรายเดือน (กรอกนับได้จริง เห็นผลต่างขาด/เกินทันที)
// - ปิดปีงบประมาณและยกยอดวัสดุคงเหลือไปปีถัดไปอัตโนมัติ
// - พิมพ์บัญชีวัสดุ A4 แนวนอน + Word (.docx) + CSV
// ============================================================================

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDownCircle,
  ArrowUpCircle,
  Boxes,
  CalendarCheck2,
  CheckCircle2,
  Download,
  Eye,
  Pencil,
  Plus,
  Printer,
  Save,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { DIRECTOR_NAME, DIRECTOR_POSITION, SCHOOL_NAME } from '../../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../../components/print/Official';
import { officialTd, officialTdLeft, officialTh } from '../../components/print/officialStyles';
import { downloadCsvReport, makeReportRows, monthLabel } from '../../utils/csvReport';
import { type SchoolConfig, todayISO, uid } from '../types/procurement.ts';
import { formatMoney, formatThaiDateShort } from '../utils/thaiFormatters.ts';
import {
  buildFiscalYearRolloverSnapshots,
  computeMaterialFiscalSummary,
  fiscalYearOfDate,
  isLowStock,
  nextMaterialCode,
  nextStockDocNo,
} from './inventoryUtils.ts';
import {
  MATERIAL_CATEGORIES,
  STOCK_TX_LABEL,
  type InventoryMaterial,
  type MaterialCategory,
  type MonthlyStockCount,
  type StockTxType,
} from './types.ts';
import type { InventoryStore } from './useInventoryStore.ts';

export type StockSubView = 'list' | 'monthly' | 'logs' | 'close_fy';

interface StockLedgerTabProps {
  store: InventoryStore;
  config: SchoolConfig;
  fiscalYear: string;
  initialSubView?: StockSubView;
  canManage: boolean;
  currentUser: { name: string; email: string };
  onNotify: (msg: string) => void;
}

function makeEmptyMaterial(existingCodes: string[]): InventoryMaterial {
  const now = new Date().toISOString();
  return {
    id: uid(),
    code: nextMaterialCode(existingCodes),
    name: '',
    spec: '',
    category: 'วัสดุสำนักงาน',
    unit: 'ชิ้น',
    unitPrice: 0,
    quantityOnHand: 0,
    minStock: 5,
    maxStock: 0,
    location: 'ห้องพัสดุ',
    notes: '',
    createdAt: now,
    updatedAt: now,
  };
}

function endOfMonthISO(monthKey: string): string {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) return todayISO();
  const [y, m] = monthKey.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return `${monthKey}-${String(lastDay).padStart(2, '0')}`;
}

export default function StockLedgerTab({
  store,
  config,
  fiscalYear,
  initialSubView = 'list',
  canManage,
  currentUser,
  onNotify,
}: StockLedgerTabProps) {
  const { materials, stockLogs, monthlyCounts, fyClosures } = store;
  const activeMaterials = useMemo(() => materials.filter((m) => !m.archived), [materials]);
  const lowStockList = useMemo(() => activeMaterials.filter((m) => isLowStock(m)), [activeMaterials]);

  const [subView, setSubView] = useState<StockSubView>(initialSubView);
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<MaterialCategory | 'ALL'>('ALL');
  const [onlyLow, setOnlyLow] = useState(false);
  const [editing, setEditing] = useState<InventoryMaterial | null>(null);
  const [txTarget, setTxTarget] = useState<{ material: InventoryMaterial; type: StockTxType } | null>(null);
  const [detailMaterialId, setDetailMaterialId] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState<'none' | 'summary' | 'card'>('none');

  // Monthly count state
  const [countMonth, setCountMonth] = useState<string>(() => todayISO().slice(0, 7));
  const [countingMat, setCountingMat] = useState<InventoryMaterial | null>(null);
  const [showAllYearsLogs, setShowAllYearsLogs] = useState(false);

  const visibleLogs = useMemo(() => {
    if (showAllYearsLogs) return stockLogs;
    return stockLogs.filter((l) => (l.fiscalYear || fiscalYearOfDate(l.date)) === fiscalYear);
  }, [stockLogs, fiscalYear, showAllYearsLogs]);

  const summaryMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeMaterialFiscalSummary>>();
    for (const m of activeMaterials) {
      map.set(m.id, computeMaterialFiscalSummary(m, stockLogs, fiscalYear));
    }
    return map;
  }, [activeMaterials, stockLogs, fiscalYear]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activeMaterials.filter((m) => {
      if (catFilter !== 'ALL' && m.category !== catFilter) return false;
      if (onlyLow && !isLowStock(m)) return false;
      if (!q) return true;
      return [m.code, m.name, m.spec || '', m.category, m.location, m.notes].join(' ').toLowerCase().includes(q);
    });
  }, [activeMaterials, query, catFilter, onlyLow]);

  const fyTotals = useMemo(() => {
    let openingVal = 0;
    let receivedVal = 0;
    let issuedVal = 0;
    let closingVal = 0;
    for (const m of activeMaterials) {
      const s = summaryMap.get(m.id);
      if (!s) continue;
      openingVal += s.openingQty * m.unitPrice;
      receivedVal += s.receivedValue;
      issuedVal += s.issuedValue;
      closingVal += s.closingValue;
    }
    return { openingVal, receivedVal, issuedVal, closingVal };
  }, [activeMaterials, summaryMap]);

  const selectedCardMaterial = useMemo(
    () => activeMaterials.find((m) => m.id === detailMaterialId) ?? activeMaterials[0] ?? null,
    [activeMaterials, detailMaterialId],
  );

  const countMonthFY = useMemo(() => fiscalYearOfDate(`${countMonth}-01`), [countMonth]);

  const currentMonthlyDoc = useMemo(
    () =>
      monthlyCounts.find(
        (c) => c.id === `${countMonthFY}_${countMonth}` || (c.fiscalYear === countMonthFY && c.monthKey === countMonth),
      ),
    [monthlyCounts, countMonthFY, countMonth],
  );

  const nextFY = String((Number.parseInt(fiscalYear, 10) || 2570) + 1);
  const rolloverPreview = useMemo(
    () => buildFiscalYearRolloverSnapshots(activeMaterials, stockLogs, fiscalYear),
    [activeMaterials, stockLogs, fiscalYear],
  );

  const handleSaveMaterial = async (m: InventoryMaterial) => {
    await store.saveMaterial(m);
    setEditing(null);
    onNotify(`บันทึกรายการวัสดุ "${m.name}" แล้ว`);
  };

  const handleSaveMonthlyEntry = async (mat: InventoryMaterial, actualQty: number, note: string, countDate: string, applyAdjust: boolean) => {
    const entryFY = fiscalYearOfDate(countDate || `${countMonth}-01`);
    const bookQty = computeMaterialFiscalSummary(mat, stockLogs, entryFY).closingQty;
    const diff = Math.round((actualQty - bookQty) * 100) / 100;
    const docId = `${entryFY}_${countMonth}`;
    const nextDoc: MonthlyStockCount = {
      id: docId,
      fiscalYear: entryFY,
      monthKey: countMonth,
      countDate,
      counterName: currentUser.name,
      items: {
        ...(currentMonthlyDoc?.items ?? {}),
        [mat.id]: {
          bookQty,
          actualQty,
          diff,
          note: note.trim(),
          checkedAt: new Date().toISOString(),
        },
      },
      updatedAt: new Date().toISOString(),
    };
    await store.saveMonthlyCount(nextDoc);
    if (applyAdjust && diff !== 0) {
      await store.recordStockTransaction({
        material: mat,
        type: 'adjust',
        quantity: actualQty,
        date: countDate,
        referenceText: `ปรับยอดจากการตรวจนับประจำเดือน ${monthLabel(countMonth)}`,
        actorName: currentUser.name,
        actorEmail: currentUser.email.toLowerCase(),
        notes: note.trim() || `ผลต่าง ${diff > 0 ? `+${diff}` : diff} ${mat.unit}`,
      });
    }
    setCountingMat(null);
    onNotify(`บันทึกผลตรวจนับ "${mat.name}" เรียบร้อย (${diff === 0 ? 'ตรงตามบัญชี' : `ผลต่าง ${diff > 0 ? `+${diff}` : diff} ${mat.unit}`})`);
  };

  const handleCloseFiscalYear = async () => {
    if (!window.confirm(`ยืนยันปิดบัญชีวัสดุปีงบประมาณ ${fiscalYear} และยกยอดคงเหลือทั้งหมด (${rolloverPreview.snapshots.length} รายการ มูลค่า ${formatMoney(rolloverPreview.totalCarriedValue)} บาท) ไปเป็นยอดยกมาปีงบประมาณ ${nextFY}?`)) {
      return;
    }
    await store.closeFiscalYearAndRollover(fiscalYear, nextFY, currentUser.name);
    onNotify(`ปิดปีงบประมาณ ${fiscalYear} และยกยอดไปปีงบประมาณ ${nextFY} เรียบร้อยแล้ว`);
  };

  const exportCsv = () => {
    const rows = makeReportRows({
      title: `บัญชีวัสดุคงคลัง ปีงบประมาณ พ.ศ. ${fiscalYear} — ${config.schoolName || SCHOOL_NAME}`,
      subtitle: `จำนวน ${filtered.length} รายการ`,
      headers: ['รหัสวัสดุ', 'ชื่อวัสดุ', 'ขนาด/ลักษณะ', 'หมวดหมู่', 'หน่วย', 'ยอดยกมา', 'รับ', 'จ่าย', 'คงเหลือ', 'ราคา/หน่วย (บาท)', 'มูลค่าคงเหลือ (บาท)', 'ขั้นต่ำ', 'สูงสุด', 'สถานที่เก็บ'],
      rows: filtered.map((m) => {
        const s = summaryMap.get(m.id);
        return [
          m.code,
          m.name,
          m.spec || '',
          m.category,
          m.unit,
          s?.openingQty ?? m.quantityOnHand,
          s?.receivedQty ?? 0,
          s?.issuedQty ?? 0,
          s?.closingQty ?? m.quantityOnHand,
          m.unitPrice,
          s?.closingValue ?? m.quantityOnHand * m.unitPrice,
          m.minStock,
          m.maxStock ?? 0,
          m.location,
        ];
      }),
    });
    downloadCsvReport(`บัญชีวัสดุคงคลัง-${fiscalYear}`, rows);
    onNotify('ส่งออก CSV บัญชีวัสดุแล้ว');
  };

  if (printMode !== 'none') {
    const isCard = printMode === 'card' && !!selectedCardMaterial;
    const cardSummary = isCard ? summaryMap.get(selectedCardMaterial.id) : null;
    return (
      <div>
        <div className="no-print" style={printBarStyle}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setPrintMode('none')} style={btnSecondary}>
              ← กลับหน้าบัญชีวัสดุ
            </button>
            <button type="button" onClick={() => setPrintMode('summary')} style={printMode === 'summary' ? btnPrimary : btnSecondary}>
              ทะเบียนวัสดุคงเหลือรวม (ยกมา/รับ/จ่าย)
            </button>
            <button type="button" onClick={() => setPrintMode('card')} disabled={!selectedCardMaterial} style={printMode === 'card' ? btnPrimary : btnSecondary}>
              บัญชีวัสดุรายตัว (รับ-จ่าย-คงเหลือ)
            </button>
            {isCard && (
              <select
                value={selectedCardMaterial.id}
                onChange={(e) => setDetailMaterialId(e.target.value)}
                style={{ ...inputStyle, width: 'auto', minWidth: 230 }}
              >
                {activeMaterials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} — {m.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <WordExportButton
              fileName={isCard ? `บัญชีวัสดุ-${selectedCardMaterial.code}-${fiscalYear}` : `ทะเบียนวัสดุคงคลัง-${fiscalYear}`}
              selector="#stock-ledger-official-doc"
              landscape
              label="ดาวน์โหลด Word (.docx)"
            />
            <button type="button" onClick={() => window.print()} style={btnPrimary}>
              <Printer size={15} /> พิมพ์ A4 แนวนอน
            </button>
          </div>
        </div>

        <OfficialDocument id="stock-ledger-official-doc" landscape>
          {isCard && cardSummary ? (
            <>
              <OfficialHeader
                title="บัญชีวัสดุ (ทะเบียนคุมรับ - จ่าย - คงเหลือ)"
                lines={[
                  `ปีงบประมาณ พ.ศ. ${fiscalYear} · ประเภท: ${selectedCardMaterial.category} · ชื่อหรือชนิดวัสดุ: ${selectedCardMaterial.name}${selectedCardMaterial.spec ? ` (${selectedCardMaterial.spec})` : ''} (รหัส ${selectedCardMaterial.code})`,
                  `หน่วยนับ: ${selectedCardMaterial.unit} · ที่เก็บ: ${selectedCardMaterial.location || '-'} · จำนวนขั้นต่ำ: ${selectedCardMaterial.minStock} · จำนวนสูงสุด: ${selectedCardMaterial.maxStock || '-'}`,
                ]}
              />
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5pt', marginTop: 8 }}>
                <thead>
                  <tr>
                    <th rowSpan={2} style={{ ...officialTh, width: '10%' }}>วัน/เดือน/ปี</th>
                    <th rowSpan={2} style={{ ...officialTh, width: '24%' }}>รับจาก / จ่ายให้</th>
                    <th rowSpan={2} style={{ ...officialTh, width: '11%' }}>เลขที่เอกสาร</th>
                    <th rowSpan={2} style={{ ...officialTh, width: '9%' }}>ราคา/หน่วย</th>
                    <th colSpan={3} style={officialTh}>จำนวน ({selectedCardMaterial.unit})</th>
                    <th rowSpan={2} style={{ ...officialTh, width: '12%' }}>มูลค่าคงเหลือ (บาท)</th>
                    <th rowSpan={2} style={{ ...officialTh, width: '10%' }}>หมายเหตุ</th>
                  </tr>
                  <tr>
                    <th style={{ ...officialTh, width: '8%' }}>รับ</th>
                    <th style={{ ...officialTh, width: '8%' }}>จ่าย</th>
                    <th style={{ ...officialTh, width: '8%' }}>คงเหลือ</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td style={officialTd}>1 ต.ค. {String(Number(fiscalYear) - 1).slice(-2)}</td>
                    <td style={officialTdLeft}>ยอดยกมาจาก 30 ก.ย. {Number(fiscalYear) - 1}</td>
                    <td style={officialTd}>—</td>
                    <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(selectedCardMaterial.unitPrice)}</td>
                    <td style={officialTd}></td>
                    <td style={officialTd}></td>
                    <td style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{cardSummary.openingQty}</td>
                    <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(cardSummary.openingQty * selectedCardMaterial.unitPrice)}</td>
                    <td style={officialTdLeft}>ยอดยกมา</td>
                  </tr>
                  {cardSummary.logs.map((l) => (
                    <tr key={l.id}>
                      <td style={officialTd}>{formatThaiDateShort(l.date) || l.date}</td>
                      <td style={officialTdLeft}>{l.referenceText || STOCK_TX_LABEL[l.type]}</td>
                      <td style={officialTd}>{l.docNo || '-'}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(l.unitPrice)}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{l.type === 'receive' ? l.quantity : ''}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{l.type === 'issue' ? l.quantity : ''}</td>
                      <td style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{l.balanceAfter}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(l.valueAfterComputed)}</td>
                      <td style={officialTdLeft}>{l.notes || (l.type === 'adjust' ? 'ปรับยอดตรวจนับ' : '')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <>
              <OfficialHeader
                title={`ทะเบียนสรุปบัญชีวัสดุคงคลัง ปีงบประมาณ พ.ศ. ${fiscalYear}`}
                lines={[
                  `จำนวน ${filtered.length} รายการ · มูลค่าคงเหลือรวม ${formatMoney(
                    filtered.reduce((s, m) => s + (summaryMap.get(m.id)?.closingValue ?? m.quantityOnHand * m.unitPrice), 0),
                  )} บาท`,
                ]}
              />
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt', marginTop: 8 }}>
                <thead>
                  <tr>
                    <th style={{ ...officialTh, width: '4%' }}>ที่</th>
                    <th style={{ ...officialTh, width: '9%' }}>รหัส</th>
                    <th style={{ ...officialTh, width: '25%' }}>ชื่อรายการวัสดุ / ขนาด</th>
                    <th style={{ ...officialTh, width: '13%' }}>หมวดหมู่</th>
                    <th style={{ ...officialTh, width: '7%' }}>ยกมา</th>
                    <th style={{ ...officialTh, width: '7%' }}>รับ</th>
                    <th style={{ ...officialTh, width: '7%' }}>จ่าย</th>
                    <th style={{ ...officialTh, width: '8%' }}>คงเหลือ</th>
                    <th style={{ ...officialTh, width: '9%' }}>ราคา/หน่วย</th>
                    <th style={{ ...officialTh, width: '11%' }}>มูลค่าคงเหลือ</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((m, i) => {
                    const s = summaryMap.get(m.id);
                    return (
                      <tr key={m.id}>
                        <td style={officialTd}>{i + 1}</td>
                        <td style={officialTd}>{m.code}</td>
                        <td style={officialTdLeft}>
                          {m.name}
                          {m.spec ? ` (${m.spec})` : ''}
                        </td>
                        <td style={officialTdLeft}>{m.category}</td>
                        <td style={{ ...officialTd, textAlign: 'right' }}>{s?.openingQty ?? m.quantityOnHand}</td>
                        <td style={{ ...officialTd, textAlign: 'right' }}>{s?.receivedQty ?? 0}</td>
                        <td style={{ ...officialTd, textAlign: 'right' }}>{s?.issuedQty ?? 0}</td>
                        <td style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                          {s?.closingQty ?? m.quantityOnHand} {m.unit}
                        </td>
                        <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(m.unitPrice)}</td>
                        <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(s?.closingValue ?? m.quantityOnHand * m.unitPrice)}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td colSpan={9} className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                      รวมมูลค่าวัสดุคงเหลือทั้งสิ้น (บาท)
                    </td>
                    <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                      {formatMoney(filtered.reduce((s, m) => s + (summaryMap.get(m.id)?.closingValue ?? m.quantityOnHand * m.unitPrice), 0))}
                    </td>
                  </tr>
                </tbody>
              </table>
            </>
          )}
          <SignatureBlock
            signers={[
              { role: 'ผู้จัดทำบัญชีวัสดุ', name: config.officer.name, position: config.officer.position },
              { role: 'ผู้ตรวจสอบ', name: config.headOfficer.name, position: config.headOfficer.position },
              { role: 'ผู้รับรอง', name: config.director.name || DIRECTOR_NAME, position: config.director.position || DIRECTOR_POSITION },
            ]}
          />
        </OfficialDocument>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Low stock alert */}
      {lowStockList.length > 0 && (
        <div
          style={{
            background: '#FFFBEB',
            border: '1px solid #FDE68A',
            borderRadius: 14,
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#92400E', fontSize: '0.86rem', fontWeight: 800 }}>
            <AlertTriangle size={18} color="#D97706" />
            วัสดุใกล้หมด / ถึงจุดสั่งซื้อจำนวน {lowStockList.length} รายการ:{' '}
            <span style={{ fontWeight: 600 }}>
              {lowStockList
                .slice(0, 4)
                .map((m) => `${m.name} (เหลือ ${m.quantityOnHand} ${m.unit})`)
                .join(', ')}
              {lowStockList.length > 4 ? ` และอีก ${lowStockList.length - 4} รายการ` : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setSubView('list');
              setOnlyLow((v) => !v);
            }}
            style={{ ...btnSecondary, borderColor: '#F59E0B', color: '#92400E', background: '#FFFFFF' }}
          >
            {onlyLow ? 'แสดงทั้งหมด' : 'กรองดูเฉพาะใกล้หมด'}
          </button>
        </div>
      )}

      {/* Fiscal Year Value KPI Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 12 }}>
        <StatCard label={`ยอดยกมาปีงบ ${fiscalYear}`} value={`${formatMoney(fyTotals.openingVal)} บ.`} sub={`${activeMaterials.length} รายการวัสดุ`} color="#475569" />
        <StatCard label="มูลค่ารับเข้าปีนี้" value={`+${formatMoney(fyTotals.receivedVal)} บ.`} sub="รับเข้าจากจัดซื้อ/บริจาค" color="#0F766E" />
        <StatCard label="มูลค่าเบิกจ่ายปีนี้" value={`-${formatMoney(fyTotals.issuedVal)} บ.`} sub="จ่ายตามใบเบิกพัสดุ" color="#EA580C" />
        <StatCard label="มูลค่าคงเหลือสุทธิ" value={`${formatMoney(fyTotals.closingVal)} บ.`} sub={lowStockList.length ? `ใกล้หมด ${lowStockList.length} รายการ` : 'สต็อกปกติทุกรายการ'} color="#1D4ED8" />
      </div>

      {/* Main Card with 4 Sub-views */}
      <div style={cardStyle}>
        <div style={cardHeaderStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>
              <Boxes size={19} color="#0F766E" /> บัญชีวัสดุคงคลัง (ปีงบ {fiscalYear})
            </span>
            <div style={{ display: 'inline-flex', flexWrap: 'wrap', background: '#F1F5F9', borderRadius: 9, padding: 3, gap: 2 }}>
              {(
                [
                  ['list', `บัญชีวัสดุ (${activeMaterials.length})`],
                  ['monthly', 'ตรวจนับรายเดือน'],
                  ['logs', `ประวัติรับ-จ่าย (${visibleLogs.length})`],
                  ['close_fy', 'ปิดปีและยกยอด'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSubView(id)}
                  style={{
                    border: 'none',
                    borderRadius: 7,
                    padding: '5px 11px',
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

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" onClick={() => setPrintMode('summary')} style={btnSecondary}>
              <Printer size={15} /> พิมพ์/Word บัญชีวัสดุ
            </button>
            <button type="button" onClick={exportCsv} style={btnSecondary} disabled={filtered.length === 0}>
              <Download size={15} /> CSV
            </button>
            {canManage && (
              <button type="button" onClick={() => setEditing(makeEmptyMaterial(materials.map((m) => m.code)))} style={btnPrimary}>
                <Plus size={15} /> เพิ่มวัสดุใหม่
              </button>
            )}
          </div>
        </div>

        {/* SUB-VIEW 1: MATERIAL LEDGER (ยกมา / รับ / จ่าย / คงเหลือ / มูลค่า) */}
        {subView === 'list' && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '12px 18px', borderBottom: '1px solid #F1F5F9', background: '#F8FAFC' }}>
              <div style={{ position: 'relative', flex: '1 1 240px' }}>
                <Search size={15} color="#94A3B8" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นหารหัส ชื่อวัสดุ ขนาด/ลักษณะ ที่เก็บ..." style={{ ...inputStyle, paddingLeft: 32 }} />
              </div>
              <select value={catFilter} onChange={(e) => setCatFilter(e.target.value as MaterialCategory | 'ALL')} style={{ ...inputStyle, width: 'auto', minWidth: 180 }}>
                <option value="ALL">ทุกหมวดวัสดุ</option>
                {MATERIAL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 960, borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.76rem' }}>
                    <th style={{ padding: '10px 14px' }}>รหัส / ชื่อวัสดุ / ขนาด</th>
                    <th style={{ padding: '10px 10px', textAlign: 'right' }}>ยกมา</th>
                    <th style={{ padding: '10px 10px', textAlign: 'right' }}>รับ</th>
                    <th style={{ padding: '10px 10px', textAlign: 'right' }}>จ่าย</th>
                    <th style={{ padding: '10px 10px', textAlign: 'right' }}>คงเหลือ</th>
                    <th style={{ padding: '10px 10px', textAlign: 'right' }}>มูลค่า (บาท)</th>
                    <th style={{ padding: '10px 10px', textAlign: 'center' }}>สถานะ</th>
                    <th style={{ padding: '10px 14px', textAlign: 'right' }}>จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((m) => {
                    const s = summaryMap.get(m.id);
                    const closingQty = s?.closingQty ?? m.quantityOnHand;
                    const closingVal = s?.closingValue ?? closingQty * m.unitPrice;
                    const low = isLowStock({ archived: m.archived, minStock: m.minStock, quantityOnHand: closingQty });
                    const differsFromLive = Math.round(closingQty * 100) !== Math.round(m.quantityOnHand * 100);
                    return (
                      <tr key={m.id} style={{ borderBottom: '1px solid #F1F5F9', background: low ? '#FFFBEB66' : undefined }}>
                        <td style={{ padding: '10px 14px' }}>
                          <div style={{ fontWeight: 800, color: '#0F172A' }}>
                            {m.name} {m.spec ? <span style={{ fontWeight: 600, color: '#475569' }}>({m.spec})</span> : null}
                          </div>
                          <div style={{ fontSize: '0.73rem', color: '#64748B' }}>
                            {m.code} · {m.category} · {m.location || 'ห้องพัสดุ'} · {formatMoney(m.unitPrice)} บ./{m.unit}
                          </div>
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#475569', fontWeight: 700 }}>
                          {s?.openingQty ?? m.quantityOnHand}
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#0F766E', fontWeight: 700 }}>
                          {s?.receivedQty ? `+${s.receivedQty}` : '0'}
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#EA580C', fontWeight: 700 }}>
                          {s?.issuedQty ?? 0}
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 9px',
                              borderRadius: 8,
                              fontWeight: 900,
                              background: low ? '#FEF3C7' : '#ECFDF5',
                              color: low ? '#B45309' : '#047857',
                              border: `1px solid ${low ? '#FDE68A' : '#A7F3D0'}`,
                            }}
                          >
                            {closingQty} {m.unit}
                          </span>
                          {differsFromLive && (
                            <div style={{ fontSize: '0.68rem', color: '#64748B', marginTop: 2 }}>
                              (คลังปัจจุบัน: {m.quantityOnHand})
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                          {formatMoney(closingVal)}
                        </td>
                        <td style={{ padding: '10px 10px', textAlign: 'center' }}>
                          <span
                            style={{
                              padding: '2px 8px',
                              borderRadius: 999,
                              fontSize: '0.72rem',
                              fontWeight: 800,
                              background: low ? '#FEF3C7' : '#ECFDF5',
                              color: low ? '#B45309' : '#047857',
                            }}
                          >
                            {low ? `ใกล้หมด (≤${m.minStock})` : 'ปกติ'}
                          </span>
                        </td>
                        <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: 5, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              onClick={() => setDetailMaterialId(m.id)}
                              style={{ ...miniBtn, background: '#EFF6FF', color: '#1D4ED8', borderColor: '#BFDBFE' }}
                              title="ดูบัญชีวัสดุรายตัว (ใครรับ/ใครเบิก/เลขเอกสาร/มูลค่าคงเหลือ)"
                            >
                              <Eye size={13} /> ดูบัญชี
                            </button>
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setTxTarget({ material: m, type: 'receive' })}
                                  style={{ ...miniBtn, background: '#ECFDF5', color: '#047857', borderColor: '#A7F3D0' }}
                                >
                                  <ArrowDownCircle size={13} /> รับเข้า
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setTxTarget({ material: m, type: 'issue' })}
                                  style={{ ...miniBtn, background: '#FFF7ED', color: '#C2410C', borderColor: '#FED7AA' }}
                                >
                                  <ArrowUpCircle size={13} /> จ่ายออก
                                </button>
                                <button type="button" onClick={() => setTxTarget({ material: m, type: 'adjust' })} style={miniBtn} title="ปรับยอด">
                                  <SlidersHorizontal size={13} />
                                </button>
                                <button type="button" onClick={() => setEditing(m)} style={miniBtn} title="แก้ไขข้อมูลวัสดุ">
                                  <Pencil size={13} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>
                        ยังไม่มีรายการวัสดุคงคลัง
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* SUB-VIEW 2: MONTHLY STOCK COUNT (ตรวจนับวัสดุรายเดือน เห็นผลต่างทันที) */}
        {subView === 'monthly' && (
          <div>
            <div style={{ padding: '14px 18px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <CalendarCheck2 size={18} color="#7C3AED" />
                <span style={{ fontWeight: 800, color: '#0F172A', fontSize: '0.9rem' }}>ตรวจนับวัสดุประจำเดือน:</span>
                <input type="month" value={countMonth} onChange={(e) => setCountMonth(e.target.value)} style={{ ...inputStyle, width: 'auto', fontWeight: 700 }} />
                <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 700 }}>({monthLabel(countMonth)})</span>
              </div>
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#475569' }}>
                ตรวจแล้ว <b>{Object.keys(currentMonthlyDoc?.items ?? {}).length} / {activeMaterials.length}</b> รายการ
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 820, borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.76rem' }}>
                    <th style={{ padding: '10px 14px' }}>รหัส / ชื่อวัสดุ</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>ตามบัญชี</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>นับได้จริง</th>
                    <th style={{ padding: '10px 12px', textAlign: 'center' }}>ผลต่าง (ขาด/เกิน)</th>
                    <th style={{ padding: '10px 12px' }}>สาเหตุ / หมายเหตุ</th>
                    {canManage && <th style={{ padding: '10px 14px', textAlign: 'right' }}>บันทึกผล</th>}
                  </tr>
                </thead>
                <tbody>
                  {activeMaterials.map((m) => {
                    const entry = currentMonthlyDoc?.items?.[m.id];
                    const diff = entry ? entry.diff : null;
                    return (
                      <tr key={m.id} style={{ borderBottom: '1px solid #F1F5F9', background: diff !== null && diff !== 0 ? '#FEF2F255' : undefined }}>
                        <td style={{ padding: '10px 14px' }}>
                          <div style={{ fontWeight: 800, color: '#0F172A' }}>{m.name}</div>
                          <div style={{ fontSize: '0.73rem', color: '#64748B' }}>{m.code} · {m.location}</div>
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {entry ? entry.bookQty : m.quantityOnHand} {m.unit}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                          {entry ? `${entry.actualQty} ${m.unit}` : <span style={{ color: '#94A3B8' }}>ยังไม่ตรวจ</span>}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 900 }}>
                          {diff === null ? (
                            <span style={{ color: '#94A3B8' }}>—</span>
                          ) : diff === 0 ? (
                            <span style={{ background: '#ECFDF5', color: '#047857', padding: '2px 9px', borderRadius: 999, fontSize: '0.75rem' }}>ตรงตามบัญชี</span>
                          ) : (
                            <span style={{ background: diff < 0 ? '#FEE2E2' : '#EFF6FF', color: diff < 0 ? '#B91C1C' : '#1D4ED8', padding: '2px 9px', borderRadius: 999, fontSize: '0.75rem' }}>
                              {diff < 0 ? `ขาด ${Math.abs(diff)}` : `เกิน +${diff}`} {m.unit}
                            </span>
                          )}
                        </td>
                        <td style={{ padding: '10px 12px', fontSize: '0.79rem', color: '#475569' }}>{entry?.note || '—'}</td>
                        {canManage && (
                          <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                            <button type="button" onClick={() => setCountingMat(m)} style={btnPrimary}>
                              <CalendarCheck2 size={14} /> บันทึกผลตรวจนับ
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {activeMaterials.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ padding: 28, textAlign: 'center', color: '#64748B' }}>
                        ยังไม่มีรายการวัสดุคงคลัง
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SUB-VIEW 3: STOCK LOGS */}
        {subView === 'logs' && (
          <div>
            <div style={{ padding: '10px 18px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, fontSize: '0.8rem' }}>
              <span style={{ fontWeight: 700, color: '#334155' }}>
                {showAllYearsLogs ? `แสดงประวัติทุกปีงบประมาณ (${visibleLogs.length} รายการ)` : `ประวัติรับ-จ่ายปีงบประมาณ ${fiscalYear} (${visibleLogs.length} รายการ)`}
              </span>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#475569', cursor: 'pointer' }}>
                <input type="checkbox" checked={showAllYearsLogs} onChange={(e) => setShowAllYearsLogs(e.target.checked)} />
                แสดงทุกปีงบ
              </label>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 860, borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.76rem' }}>
                    <th style={{ padding: '10px 14px' }}>วันที่</th>
                    <th style={{ padding: '10px 12px' }}>ประเภท</th>
                    <th style={{ padding: '10px 12px' }}>รายการวัสดุ</th>
                    <th style={{ padding: '10px 12px' }}>เลขที่เอกสาร / รับจาก-จ่ายให้</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>จำนวน</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>คงเหลือ</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>มูลค่าคงเหลือ</th>
                    <th style={{ padding: '10px 14px' }}>ผู้ทำรายการ</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleLogs.slice(0, 120).map((l) => (
                    <tr key={l.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '9px 14px', whiteSpace: 'nowrap' }}>{formatThaiDateShort(l.date) || l.date}</td>
                      <td style={{ padding: '9px 12px' }}>
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: 999,
                            fontSize: '0.72rem',
                            fontWeight: 800,
                            background: l.type === 'receive' ? '#ECFDF5' : l.type === 'issue' ? '#FFF7ED' : '#EFF6FF',
                            color: l.type === 'receive' ? '#047857' : l.type === 'issue' ? '#C2410C' : '#1D4ED8',
                          }}
                        >
                          {STOCK_TX_LABEL[l.type]}
                        </span>
                      </td>
                      <td style={{ padding: '9px 12px', fontWeight: 700 }}>
                        {l.materialCode} — {l.materialName}
                      </td>
                      <td style={{ padding: '9px 12px' }}>
                        <div>{l.referenceText || '—'}</div>
                        {l.docNo && <div style={{ fontSize: '0.72rem', color: '#64748B' }}>เลขที่: {l.docNo}</div>}
                      </td>
                      <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                        {l.type === 'receive' ? '+' : l.type === 'issue' ? '-' : '='}
                        {l.quantity} {l.unit}
                      </td>
                      <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                        {l.balanceAfter} {l.unit}
                      </td>
                      <td style={{ padding: '9px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                        {formatMoney(l.valueAfter ?? l.balanceAfter * l.unitPrice)}
                      </td>
                      <td style={{ padding: '9px 14px', fontSize: '0.78rem', color: '#475569' }}>{l.actorName}</td>
                    </tr>
                  ))}
                  {visibleLogs.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ padding: 28, textAlign: 'center', color: '#64748B' }}>
                        {showAllYearsLogs ? 'ยังไม่มีประวัติการรับ-จ่ายวัสดุ' : `ยังไม่มีประวัติการรับ-จ่ายในปีงบประมาณ ${fiscalYear}`}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SUB-VIEW 4: FISCAL YEAR CLOSING & ROLLOVER (ปิดปีงบประมาณและยกยอด) */}
        {subView === 'close_fy' && (
          <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 12, padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div style={{ fontWeight: 900, fontSize: '0.96rem', color: '#1E3A8A', display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Archive size={18} color="#2563EB" /> ปิดบัญชีวัสดุปีงบประมาณ พ.ศ. {fiscalYear} และยกยอดไปปีงบประมาณ พ.ศ. {nextFY}
                </div>
                <div style={{ fontSize: '0.8rem', color: '#1E40AF', marginTop: 3 }}>
                  ยอดวัสดุคงเหลือจำนวน <b>{rolloverPreview.snapshots.length} รายการ</b> รวมมูลค่า <b>{formatMoney(rolloverPreview.totalCarriedValue)} บาท</b> จะถูกยกเป็น “ยอดยกมา” ของปีงบประมาณ {nextFY} อัตโนมัติ (ไม่ลบประวัติปีเดิม)
                </div>
              </div>
              {canManage && (
                <button
                  type="button"
                  disabled={rolloverPreview.snapshots.length === 0}
                  onClick={() => void handleCloseFiscalYear()}
                  style={{ ...btnPrimary, background: '#2563EB', padding: '10px 18px', fontSize: '0.86rem' }}
                >
                  <CheckCircle2 size={16} /> ปิดปี {fiscalYear} และยกยอดไปปี {nextFY}
                </button>
              )}
            </div>

            <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 12 }}>
              <table style={{ width: '100%', minWidth: 740, borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.75rem' }}>
                    <th style={{ padding: '9px 12px' }}>รหัส / ชื่อวัสดุ</th>
                    <th style={{ padding: '9px 10px', textAlign: 'right' }}>ยกมาปี {fiscalYear}</th>
                    <th style={{ padding: '9px 10px', textAlign: 'right' }}>รับเข้า</th>
                    <th style={{ padding: '9px 10px', textAlign: 'right' }}>จ่ายออก</th>
                    <th style={{ padding: '9px 10px', textAlign: 'right' }}>คงเหลือ (ยกไปปี {nextFY})</th>
                    <th style={{ padding: '9px 12px', textAlign: 'right' }}>มูลค่าคงเหลือ (บาท)</th>
                  </tr>
                </thead>
                <tbody>
                  {rolloverPreview.snapshots.map((s) => (
                    <tr key={s.materialId} style={{ borderBottom: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '8px 12px', fontWeight: 700 }}>{s.code} — {s.name}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{s.openingQty}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#0F766E' }}>{s.receivedQty}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#EA580C' }}>{s.issuedQty}</td>
                      <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 900, color: '#1D4ED8', fontVariantNumeric: 'tabular-nums' }}>
                        {s.closingQty} {s.unit}
                      </td>
                      <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                        {formatMoney(s.closingValue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {fyClosures.length > 0 && (
              <div>
                <div style={{ fontWeight: 800, fontSize: '0.86rem', color: '#334155', marginBottom: 8 }}>ประวัติการปิดปีงบประมาณและยกยอด</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {fyClosures.map((fc) => (
                    <div key={fc.id} style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '8px 12px', fontSize: '0.8rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <span>
                        <b>ปิดปีงบ {fc.fromFiscalYear} → ยกยอดไปปี {fc.toFiscalYear}</b> · {fc.materialCount} รายการ · มูลค่า {formatMoney(fc.totalCarriedValue)} บาท
                      </span>
                      <span style={{ color: '#64748B' }}>
                        โดย {fc.closedBy} ({formatThaiDateShort(fc.closedAt.slice(0, 10))})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Per-Material Detailed Ledger Modal ("ดูบัญชีวัสดุ") */}
      {detailMaterialId && selectedCardMaterial && (
        <MaterialLedgerDetailModal
          material={selectedCardMaterial}
          fiscalYear={fiscalYear}
          summary={summaryMap.get(selectedCardMaterial.id) ?? computeMaterialFiscalSummary(selectedCardMaterial, stockLogs, fiscalYear)}
          onClose={() => setDetailMaterialId(null)}
          onPrintCard={() => setPrintMode('card')}
        />
      )}

      {/* Add/Edit Material Modal */}
      {editing && (
        <MaterialFormModal
          material={editing}
          fiscalYear={fiscalYear}
          onCancel={() => setEditing(null)}
          onSave={(m) => void handleSaveMaterial(m)}
        />
      )}

      {/* Receive / Issue / Adjust Modal */}
      {txTarget && (
        <StockTxModal
          material={txTarget.material}
          type={txTarget.type}
          allDocNos={stockLogs.map((l) => l.docNo)}
          defaultDocNo={nextStockDocNo(stockLogs.map((l) => l.docNo), txTarget.type, fiscalYear)}
          onCancel={() => setTxTarget(null)}
          onSubmit={async (payload) => {
            const res = await store.recordStockTransaction({
              material: txTarget.material,
              type: txTarget.type,
              quantity: payload.quantity,
              unitPrice: payload.unitPrice,
              date: payload.date,
              docNo: payload.docNo,
              referenceText: payload.referenceText,
              actorName: currentUser.name,
              actorEmail: currentUser.email.toLowerCase(),
              notes: payload.notes,
            });
            if (!res.ok) {
              window.alert(res.error || 'ไม่สามารถบันทึกรายการได้');
              return;
            }
            setTxTarget(null);
            onNotify(`${STOCK_TX_LABEL[txTarget.type]} "${txTarget.material.name}" (${res.docNo || ''}) เรียบร้อยแล้ว`);
          }}
        />
      )}

      {/* Monthly Count Entry Modal */}
      {countingMat && (
        <MonthlyCountModal
          material={countingMat}
          monthKey={countMonth}
          existing={currentMonthlyDoc?.items?.[countingMat.id]}
          counterName={currentUser.name}
          onCancel={() => setCountingMat(null)}
          onSave={(actualQty, note, countDate, applyAdjust) =>
            void handleSaveMonthlyEntry(countingMat, actualQty, note, countDate, applyAdjust)
          }
        />
      )}
    </div>
  );
}

function MaterialLedgerDetailModal({
  material,
  fiscalYear,
  summary,
  onClose,
  onPrintCard,
}: {
  material: InventoryMaterial;
  fiscalYear: string;
  summary: ReturnType<typeof computeMaterialFiscalSummary>;
  onClose: () => void;
  onPrintCard: () => void;
}) {
  return (
    <div style={modalBackdrop} onMouseDown={onClose}>
      <div style={{ ...modalBox, maxWidth: 920 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`บัญชีวัสดุ ${material.name}`}>
        <div style={modalHeader}>
          <div>
            <div style={{ fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>
              บัญชีวัสดุรายตัว: {material.code} — {material.name} {material.spec ? `(${material.spec})` : ''}
            </div>
            <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 2 }}>
              ปีงบประมาณ {fiscalYear} · คงเหลือ ณ สิ้นปีงบ <b>{summary.closingQty} {material.unit}</b> · มูลค่า {formatMoney(summary.closingValue)} บาท (ราคา {formatMoney(material.unitPrice)} บ./{material.unit})
              {Math.round(summary.closingQty * 100) !== Math.round(material.quantityOnHand * 100) && (
                <span style={{ marginLeft: 6, color: '#B45309', fontWeight: 700 }}>
                  · (คงเหลือคลังปัจจุบัน: {material.quantityOnHand} {material.unit})
                </span>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={onPrintCard} style={btnPrimary}>
              <Printer size={14} /> พิมพ์ / Word บัญชีนี้
            </button>
            <button type="button" onClick={onClose} style={miniBtn} aria-label="ปิด">
              <X size={16} />
            </button>
          </div>
        </div>
        <div style={{ padding: 16, maxHeight: '70vh', overflowY: 'auto' }}>
          <table style={{ width: '100%', minWidth: 740, borderCollapse: 'collapse', fontSize: '0.82rem' }}>
            <thead>
              <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', fontSize: '0.75rem', color: '#475569' }}>
                <th style={{ padding: '8px 10px' }}>วัน/เดือน/ปี</th>
                <th style={{ padding: '8px 10px' }}>รับจาก / จ่ายให้</th>
                <th style={{ padding: '8px 10px' }}>เลขที่เอกสาร</th>
                <th style={{ padding: '8px 10px', textAlign: 'right' }}>รับ</th>
                <th style={{ padding: '8px 10px', textAlign: 'right' }}>จ่าย</th>
                <th style={{ padding: '8px 10px', textAlign: 'right' }}>คงเหลือ</th>
                <th style={{ padding: '8px 10px', textAlign: 'right' }}>มูลค่าคงเหลือ (บาท)</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderBottom: '1px solid #F1F5F9', background: '#F8FAFC' }}>
                <td style={{ padding: '8px 10px' }}>1 ต.ค. {String(Number(fiscalYear) - 1).slice(-2)}</td>
                <td style={{ padding: '8px 10px', fontWeight: 700 }}>ยอดยกมาจาก 30 ก.ย. {Number(fiscalYear) - 1}</td>
                <td style={{ padding: '8px 10px' }}>—</td>
                <td style={{ padding: '8px 10px', textAlign: 'right' }}>—</td>
                <td style={{ padding: '8px 10px', textAlign: 'right' }}>—</td>
                <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800 }}>{summary.openingQty}</td>
                <td style={{ padding: '8px 10px', textAlign: 'right' }}>{formatMoney(summary.openingQty * material.unitPrice)}</td>
              </tr>
              {summary.logs.map((l) => (
                <tr key={l.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                  <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>{formatThaiDateShort(l.date) || l.date}</td>
                  <td style={{ padding: '8px 10px' }}>{l.referenceText || STOCK_TX_LABEL[l.type]}</td>
                  <td style={{ padding: '8px 10px', fontFamily: 'monospace' }}>{l.docNo || '—'}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', color: '#0F766E', fontWeight: 700 }}>
                    {l.type === 'receive' ? l.quantity : ''}
                  </td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', color: '#EA580C', fontWeight: 700 }}>
                    {l.type === 'issue' ? l.quantity : ''}
                  </td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800 }}>{l.balanceAfter}</td>
                  <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700 }}>{formatMoney(l.valueAfterComputed)}</td>
                </tr>
              ))}
              {summary.logs.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ padding: 20, textAlign: 'center', color: '#94A3B8' }}>
                    ยังไม่มีรายการรับ-จ่ายในปีงบประมาณ {fiscalYear}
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

function MonthlyCountModal({
  material,
  monthKey,
  existing,
  counterName,
  onCancel,
  onSave,
}: {
  material: InventoryMaterial;
  monthKey: string;
  existing?: { bookQty: number; actualQty: number; diff: number; note?: string };
  counterName: string;
  onCancel: () => void;
  onSave: (actualQty: number, note: string, countDate: string, applyAdjust: boolean) => void;
}) {
  const [countDate, setCountDate] = useState(() => (todayISO().slice(0, 7) === monthKey ? todayISO() : endOfMonthISO(monthKey)));
  const [actualQty, setActualQty] = useState<number>(existing ? existing.actualQty : material.quantityOnHand);
  const [note, setNote] = useState(existing?.note || '');
  const [applyAdjust, setApplyAdjust] = useState(false);

  const bookQty = material.quantityOnHand;
  const diff = Math.round((actualQty - bookQty) * 100) / 100;

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 480 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="บันทึกผลตรวจนับรายเดือน">
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem' }}>บันทึกผลตรวจนับวัสดุรายเดือน</div>
          <button type="button" onClick={onCancel} style={miniBtn} aria-label="ปิด">
            <X size={15} />
          </button>
        </div>
        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ fontWeight: 800, color: '#0F172A' }}>{material.name} {material.spec ? `(${material.spec})` : ''}</div>
            <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 2 }}>
              {material.location} · ประจำเดือน {monthLabel(monthKey)} · ผู้ตรวจนับ: {counterName}
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <FieldBox label="วันที่ตรวจนับ">
              <input type="date" value={countDate} onChange={(e) => setCountDate(e.target.value)} style={inputStyle} />
            </FieldBox>
            <FieldBox label={`จำนวนที่นับได้จริง (${material.unit})`}>
              <input type="number" min={0} step="any" value={actualQty} onChange={(e) => setActualQty(Math.max(0, Number(e.target.value) || 0))} style={{ ...inputStyle, fontWeight: 800, fontSize: '0.96rem' }} />
            </FieldBox>
          </div>
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              fontWeight: 800,
              fontSize: '0.88rem',
              background: diff === 0 ? '#ECFDF5' : diff < 0 ? '#FEF2F2' : '#EFF6FF',
              color: diff === 0 ? '#047857' : diff < 0 ? '#B91C1C' : '#1D4ED8',
              border: `1px solid ${diff === 0 ? '#A7F3D0' : diff < 0 ? '#FECACA' : '#BFDBFE'}`,
            }}
          >
            ตามบัญชี {bookQty} {material.unit} · ผลต่าง {diff === 0 ? '0 (ตรงตามบัญชี)' : diff < 0 ? `${diff} (ขาด ${Math.abs(diff)} ${material.unit})` : `+${diff} (เกิน ${diff} ${material.unit})`}
          </div>
          <FieldBox label="สาเหตุผลต่าง / หมายเหตุ">
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} style={inputStyle} placeholder="ระบุสาเหตุหากยอดไม่ตรงบัญชี..." />
          </FieldBox>
          {diff !== 0 && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', fontWeight: 700, color: '#334155', cursor: 'pointer' }}>
              <input type="checkbox" checked={applyAdjust} onChange={(e) => setApplyAdjust(e.target.checked)} />
              ปรับยอดคงเหลือในบัญชีให้ตรงกับที่นับได้จริงทันที (บันทึกประวัติปรับยอด)
            </label>
          )}
        </div>
        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button type="button" onClick={() => onSave(actualQty, note, countDate, applyAdjust)} style={btnPrimary}>
            <Save size={15} /> บันทึกผลตรวจนับ
          </button>
        </div>
      </div>
    </div>
  );
}

function MaterialFormModal({
  material,
  fiscalYear,
  onCancel,
  onSave,
}: {
  material: InventoryMaterial;
  fiscalYear: string;
  onCancel: () => void;
  onSave: (m: InventoryMaterial) => void;
}) {
  const [m, setM] = useState(material);
  const set = <K extends keyof InventoryMaterial>(k: K, v: InventoryMaterial[K]) => setM((x) => ({ ...x, [k]: v }));
  const openingForFy = m.openingBalances?.[fiscalYear] ?? m.quantityOnHand;

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 620 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="ฟอร์มข้อมูลวัสดุ">
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem' }}>{material.name ? 'แก้ไขข้อมูลวัสดุ' : 'เพิ่มรายการวัสดุใหม่'}</div>
          <button type="button" onClick={onCancel} style={miniBtn} aria-label="ปิด">
            <X size={15} />
          </button>
        </div>
        <div style={{ padding: 18, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
          <FieldBox label="รหัสวัสดุ *">
            <input value={m.code} onChange={(e) => set('code', e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="ประเภทวัสดุ">
            <select value={m.category} onChange={(e) => set('category', e.target.value as MaterialCategory)} style={inputStyle}>
              {MATERIAL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </FieldBox>
          <FieldBox label="ชื่อรายการวัสดุ *">
            <input value={m.name} onChange={(e) => set('name', e.target.value)} style={inputStyle} placeholder="เช่น กระดาษถ่ายเอกสาร" />
          </FieldBox>
          <FieldBox label="ขนาด / ลักษณะ">
            <input value={m.spec || ''} onChange={(e) => set('spec', e.target.value)} style={inputStyle} placeholder="เช่น A4 80 แกรม" />
          </FieldBox>
          <FieldBox label="หน่วยนับ">
            <input value={m.unit} onChange={(e) => set('unit', e.target.value)} style={inputStyle} placeholder="รีม / ด้าม / กล่อง" />
          </FieldBox>
          <FieldBox label="ราคาต่อหน่วยล่าสุด (บาท)">
            <input type="number" min={0} step="any" value={m.unitPrice} onChange={(e) => set('unitPrice', Math.max(0, Number(e.target.value) || 0))} style={inputStyle} />
          </FieldBox>
          {!material.name ? (
            <FieldBox label={`จำนวนตั้งต้น / ยอดยกมาปีงบ ${fiscalYear}`} full>
              <input
                type="number"
                min={0}
                step="any"
                value={m.quantityOnHand}
                onChange={(e) => {
                  const v = Math.max(0, Number(e.target.value) || 0);
                  setM((prev) => ({
                    ...prev,
                    quantityOnHand: v,
                    openingBalances: { ...(prev.openingBalances ?? {}), [fiscalYear]: v },
                  }));
                }}
                style={inputStyle}
              />
            </FieldBox>
          ) : (
            <>
              <FieldBox label={`ยอดยกมาปีงบ ${fiscalYear}`}>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={openingForFy}
                  onChange={(e) => {
                    const v = Math.max(0, Number(e.target.value) || 0);
                    setM((prev) => ({
                      ...prev,
                      openingBalances: { ...(prev.openingBalances ?? {}), [fiscalYear]: v },
                    }));
                  }}
                  style={inputStyle}
                />
              </FieldBox>
              <FieldBox label="คงเหลือปัจจุบันในคลัง">
                <input type="number" min={0} step="any" value={m.quantityOnHand} onChange={(e) => set('quantityOnHand', Math.max(0, Number(e.target.value) || 0))} style={inputStyle} />
              </FieldBox>
            </>
          )}
          <FieldBox label="จำนวนขั้นต่ำ (แจ้งเตือนใกล้หมด)">
            <input type="number" min={0} step="1" value={m.minStock} onChange={(e) => set('minStock', Math.max(0, Number(e.target.value) || 0))} style={inputStyle} />
          </FieldBox>
          <FieldBox label="จำนวนสูงสุด (0 = ไม่จำกัด)">
            <input type="number" min={0} step="1" value={m.maxStock ?? 0} onChange={(e) => set('maxStock', Math.max(0, Number(e.target.value) || 0))} style={inputStyle} />
          </FieldBox>
          <FieldBox label="สถานที่เก็บในคลัง" full>
            <input value={m.location} onChange={(e) => set('location', e.target.value)} style={inputStyle} placeholder="เช่น คลังพัสดุกลาง ตู้ A1" />
          </FieldBox>
          <FieldBox label="หมายเหตุ" full>
            <input value={m.notes} onChange={(e) => set('notes', e.target.value)} style={inputStyle} />
          </FieldBox>
        </div>
        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button type="button" disabled={!m.code.trim() || !m.name.trim()} onClick={() => onSave(m)} style={btnPrimary}>
            <Save size={15} /> บันทึก
          </button>
        </div>
      </div>
    </div>
  );
}

function StockTxModal({
  material,
  type,
  allDocNos,
  defaultDocNo,
  onCancel,
  onSubmit,
}: {
  material: InventoryMaterial;
  type: StockTxType;
  allDocNos: string[];
  defaultDocNo: string;
  onCancel: () => void;
  onSubmit: (payload: { quantity: number; unitPrice: number; date: string; docNo: string; referenceText: string; notes: string }) => Promise<void>;
}) {
  const [quantity, setQuantity] = useState(type === 'adjust' ? material.quantityOnHand : 1);
  const [unitPrice, setUnitPrice] = useState(material.unitPrice);
  const [date, setDate] = useState(todayISO());
  const [docNo, setDocNo] = useState(() => nextStockDocNo(allDocNos, type, fiscalYearOfDate(todayISO())) || defaultDocNo);
  const [docNoDirty, setDocNoDirty] = useState(false);
  const [referenceText, setReferenceText] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const handleDateChange = (nextDate: string) => {
    const prevFy = fiscalYearOfDate(date);
    const nextFy = fiscalYearOfDate(nextDate);
    setDate(nextDate);
    if (!docNoDirty && nextFy !== prevFy) {
      setDocNo(nextStockDocNo(allDocNos, type, nextFy));
    }
  };

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 480 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={STOCK_TX_LABEL[type]}>
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem' }}>
            {STOCK_TX_LABEL[type]}: {material.name}
          </div>
          <button type="button" onClick={onCancel} style={miniBtn} aria-label="ปิด">
            <X size={15} />
          </button>
        </div>
        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '8px 12px', fontSize: '0.82rem' }}>
            คงเหลือปัจจุบัน: <b>{material.quantityOnHand} {material.unit}</b> ({material.code})
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <FieldBox label={type === 'adjust' ? `ยอดตรวจนับจริง (${material.unit})` : `จำนวน (${material.unit})`}>
              <input type="number" min={type === 'adjust' ? 0 : 0.01} step="any" value={quantity} onChange={(e) => setQuantity(Number(e.target.value) || 0)} style={inputStyle} />
            </FieldBox>
            <FieldBox label="วันที่">
              <input type="date" value={date} onChange={(e) => handleDateChange(e.target.value)} style={inputStyle} />
            </FieldBox>
          </div>
          {type === 'receive' && (
            <FieldBox label="ราคาต่อหน่วย (บาท)">
              <input type="number" min={0} step="any" value={unitPrice} onChange={(e) => setUnitPrice(Math.max(0, Number(e.target.value) || 0))} style={inputStyle} />
            </FieldBox>
          )}
          <FieldBox label="เลขที่เอกสาร (ร./จ. หรือ ใบสั่งซื้อ)">
            <input
              value={docNo}
              onChange={(e) => {
                setDocNoDirty(true);
                setDocNo(e.target.value);
              }}
              style={inputStyle}
              placeholder="เช่น ร.1/2570 หรือ จ.1/2570"
            />
          </FieldBox>
          <FieldBox label={type === 'receive' ? 'รับจาก (ร้านค้า/โครงการ)' : type === 'issue' ? 'จ่ายให้ (ชื่อครู/ห้องเรียน)' : 'เหตุผลการปรับยอด'}>
            <input value={referenceText} onChange={(e) => setReferenceText(e.target.value)} style={inputStyle} />
          </FieldBox>
          <FieldBox label="หมายเหตุ">
            <input value={notes} onChange={(e) => setNotes(e.target.value)} style={inputStyle} />
          </FieldBox>
        </div>
        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSubmit({ quantity, unitPrice, date, docNo, referenceText, notes });
              } finally {
                setBusy(false);
              }
            }}
            style={btnPrimary}
          >
            <Save size={15} /> ยืนยันบันทึก
          </button>
        </div>
      </div>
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

function StatCard({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  return (
    <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 16px', border: '1px solid #E2E8F0' }}>
      <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B' }}>{label}</div>
      <div style={{ fontSize: '1.22rem', fontWeight: 900, color, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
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

const printBarStyle: React.CSSProperties = {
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

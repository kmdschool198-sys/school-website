// ============================================================================
// แดชบอร์ดภาพรวมระบบทะเบียนคุมวัสดุและครุภัณฑ์โรงเรียน (Executive Dashboard)
// - สรุปมูลค่าวัสดุ/ครุภัณฑ์ (ราคาทุน + มูลค่าสุทธิหลังหักค่าเสื่อม)
// - กราฟ Donut สถานะครุภัณฑ์
// - กราฟแท่งเปรียบเทียบมูลค่ารับเข้า vs เบิกจ่าย (ต.ค. – ก.ย.)
// - วงกลม % ความคืบหน้าตรวจสอบพัสดุประจำปี (5 ขั้นตอน)
// - กล่องงานค้าง/แจ้งเตือน + ประวัติการบันทึกย้อนหลัง + ทางลัด
// ============================================================================

import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Boxes,
  Calculator,
  CalendarCheck2,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileText,
  History,
  Package,
  Printer,
  Repeat,
  Wrench,
} from 'lucide-react';
import { todayISO, type ProcurementRecord } from '../types/procurement.ts';
import { formatMoney, formatThaiDateShort, summarizeItems } from '../utils/thaiFormatters.ts';
import {
  buildMonthlyReceiveIssueChart,
  calculateAssetDepreciation,
  computeAuditProgress,
  computeMaterialFiscalSummary,
  fiscalYearOfDate,
  isBorrowOverdue,
  isLowStock,
  summarizeAssets,
} from './inventoryUtils.ts';
import { STOCK_TX_LABEL } from './types.ts';
import type { InventoryStore } from './useInventoryStore.ts';

export interface DashboardJumpTarget {
  tab: 'dashboard' | 'procurement' | 'assets' | 'stock' | 'requisitions' | 'audit' | 'print_center';
  subView?: string;
}

interface SuppliesDashboardTabProps {
  fiscalYear: string;
  inventoryStore: InventoryStore;
  procurementRecords: ProcurementRecord[];
  canManage?: boolean;
  onJump: (target: DashboardJumpTarget) => void;
}

export default function SuppliesDashboardTab({
  fiscalYear,
  inventoryStore,
  procurementRecords,
  canManage = true,
  onJump,
}: SuppliesDashboardTabProps) {
  const { assets, materials, stockLogs, requisitions, audits, borrows, repairs } = inventoryStore;
  const today = todayISO();

  const activeMaterials = useMemo(() => materials.filter((m) => !m.archived), [materials]);
  const lowStockList = useMemo(() => activeMaterials.filter((m) => isLowStock(m)), [activeMaterials]);
  const totalMaterialValue = useMemo(
    () => activeMaterials.reduce((s, m) => s + computeMaterialFiscalSummary(m, stockLogs, fiscalYear).closingValue, 0),
    [activeMaterials, stockLogs, fiscalYear],
  );

  const assetStats = useMemo(() => summarizeAssets(assets, borrows), [assets, borrows]);
  const depreciationTotals = useMemo(() => {
    let netTotal = 0;
    let accumTotal = 0;
    for (const a of assets) {
      if (a.status === 'disposed') continue;
      const d = calculateAssetDepreciation(a, fiscalYear);
      if (d.notYetAcquired) continue;
      netTotal += d.netBookValue;
      accumTotal += d.accumulatedDepreciation;
    }
    return { netTotal, accumTotal };
  }, [assets, fiscalYear]);

  const fyProcurementRecords = useMemo(
    () =>
      procurementRecords.filter(
        (r) =>
          r.docYear === fiscalYear ||
          (!r.docYear && fiscalYearOfDate(r.deliveryDate || r.inspectionDate || r.orderDate || r.createdAt) === fiscalYear),
      ),
    [procurementRecords, fiscalYear],
  );
  const totalProcurementSpent = useMemo(
    () =>
      fyProcurementRecords
        .filter((r) => r.approvalStatus !== 'rejected')
        .reduce((s, r) => s + summarizeItems(r.items, r.vatMode).grandTotal, 0),
    [fyProcurementRecords],
  );

  const fyRepairs = useMemo(
    () => repairs.filter((r) => fiscalYearOfDate(r.reportDate || r.createdAt) === fiscalYear),
    [repairs, fiscalYear],
  );
  const disposedAssetIds = useMemo(
    () => new Set(assets.filter((a) => a.status === 'disposed').map((a) => a.id)),
    [assets],
  );

  const pendingProcCount = fyProcurementRecords.filter((r) => r.approvalStatus === 'pending').length;
  const pendingReqCount = requisitions.filter((r) => r.status === 'pending' || r.status === 'approved').length;
  const overdueBorrows = borrows.filter((b) => !disposedAssetIds.has(b.assetId) && isBorrowOverdue(b, today));
  const activeRepairs = fyRepairs.filter((r) => r.status === 'reported' || r.status === 'in_repair');
  const totalRepairCost = fyRepairs.reduce((s, r) => s + (Number(r.cost) || 0), 0);

  const currentAudit = useMemo(
    () => audits.find((a) => a.fiscalYear === fiscalYear || a.id === `audit_${fiscalYear}`),
    [audits, fiscalYear],
  );
  const auditProgress = useMemo(
    () => computeAuditProgress(currentAudit, assets, materials, stockLogs, fiscalYear),
    [currentAudit, assets, materials, stockLogs, fiscalYear],
  );

  const monthlyChart = useMemo(
    () => buildMonthlyReceiveIssueChart(stockLogs, fiscalYear),
    [stockLogs, fiscalYear],
  );
  const fyReceivedTotal = monthlyChart.reduce((s, m) => s + m.receivedValue, 0);
  const fyIssuedTotal = monthlyChart.reduce((s, m) => s + m.issuedValue, 0);
  const maxBar = Math.max(1, ...monthlyChart.map((m) => Math.max(m.receivedValue, m.issuedValue)));

  // Donut segments for Asset Status
  const donutSegments = useMemo(() => {
    const raw = [
      { label: 'ใช้งานปกติ', count: assetStats.activeCount, color: '#10B981' },
      { label: 'กำลังถูกยืม', count: assetStats.borrowedCount, color: '#0284C7' },
      { label: 'กำลังส่งซ่อม', count: assetStats.repairingCount, color: '#F59E0B' },
      { label: 'ชำรุด/รอจำหน่าย', count: assetStats.damagedCount, color: '#EF4444' },
      { label: 'จำหน่ายแล้ว', count: assetStats.disposedCount, color: '#94A3B8' },
    ];
    const total = raw.reduce((s, x) => s + x.count, 0);
    let offset = 25; // start at 12 o'clock
    const slices = raw.map((seg) => {
      const pct = total > 0 ? (seg.count / total) * 100 : 0;
      const cur = { ...seg, pct, offset };
      offset -= pct;
      return cur;
    });
    return { total, slices };
  }, [assetStats]);

  // Unified recent activity log
  const activityFeed = useMemo(() => {
    const items: Array<{ id: string; date: string; badge: string; badgeBg: string; badgeFg: string; title: string; actor: string }> = [];
    const sortedLogs = stockLogs.slice().sort((a, b) => (b.createdAt || b.date || '').localeCompare(a.createdAt || a.date || ''));
    for (const l of sortedLogs.slice(0, 8)) {
      items.push({
        id: `log-${l.id}`,
        date: l.createdAt || l.date,
        badge: STOCK_TX_LABEL[l.type],
        badgeBg: l.type === 'receive' ? '#ECFDF5' : l.type === 'issue' ? '#FFF7ED' : '#EFF6FF',
        badgeFg: l.type === 'receive' ? '#047857' : l.type === 'issue' ? '#C2410C' : '#1D4ED8',
        title: `${l.materialName} (${l.type === 'receive' ? '+' : l.type === 'issue' ? '-' : '='}${l.quantity} ${l.unit}) ${l.docNo ? `[${l.docNo}]` : ''}`,
        actor: l.referenceText || l.actorName,
      });
    }
    const sortedBorrows = borrows.slice().sort((a, b) => (b.returnDate || b.updatedAt || b.createdAt || '').localeCompare(a.returnDate || a.updatedAt || a.createdAt || ''));
    for (const b of sortedBorrows.slice(0, 5)) {
      items.push({
        id: `br-${b.id}`,
        date: b.returnDate || b.updatedAt || b.createdAt || b.borrowDate,
        badge: b.status === 'borrowed' ? 'ยืมครุภัณฑ์' : 'คืนครุภัณฑ์',
        badgeBg: b.status === 'borrowed' ? '#EFF6FF' : '#ECFDF5',
        badgeFg: b.status === 'borrowed' ? '#1D4ED8' : '#047857',
        title: `${b.assetName} (${b.assetCode}) — ${b.borrowerName}`,
        actor: b.borrowNo,
      });
    }
    const sortedRepairs = repairs.slice().sort((a, b) => (b.updatedAt || b.createdAt || b.reportDate || '').localeCompare(a.updatedAt || a.createdAt || a.reportDate || ''));
    for (const rp of sortedRepairs.slice(0, 5)) {
      items.push({
        id: `rp-${rp.id}`,
        date: rp.updatedAt || rp.createdAt || rp.reportDate,
        badge: 'ซ่อมบำรุง',
        badgeBg: '#FEF3C7',
        badgeFg: '#B45309',
        title: `${rp.assetName}: ${rp.symptom}${rp.cost > 0 ? ` (${formatMoney(rp.cost)} บ.)` : ''}`,
        actor: rp.repairNo,
      });
    }
    return items.sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 10);
  }, [stockLogs, borrows, repairs]);

  const shortcuts: Array<{ label: string; sub: string; icon: React.ReactNode; color: string; target: DashboardJumpTarget }> = [
    { label: 'จัดซื้อจัดจ้าง 3 ช่วง', sub: `${procurementRecords.length} ชุดเอกสาร`, icon: <FileText size={18} />, color: '#0F766E', target: { tab: 'procurement' } },
    { label: 'รับ-จ่ายบัญชีวัสดุ', sub: `${activeMaterials.length} รายการ`, icon: <Boxes size={18} />, color: '#0284C7', target: { tab: 'stock', subView: 'list' } },
    { label: 'ตรวจนับรายเดือน', sub: 'เทียบยอดจริงทันที', icon: <CalendarCheck2 size={18} />, color: '#7C3AED', target: { tab: 'stock', subView: 'monthly' } },
    { label: 'เบิกวัสดุ 3 ขั้น', sub: `รอทำ ${pendingReqCount}`, icon: <ClipboardList size={18} />, color: '#EA580C', target: { tab: 'requisitions' } },
    { label: 'ยืม–คืนครุภัณฑ์', sub: `กำลังยืม ${assetStats.borrowedCount}`, icon: <Repeat size={18} />, color: '#2563EB', target: { tab: 'assets', subView: 'borrow' } },
    { label: 'ซ่อมบำรุง & ค่าซ่อม', sub: `${formatMoney(totalRepairCost)} บ.`, icon: <Wrench size={18} />, color: '#D97706', target: { tab: 'assets', subView: 'repair' } },
    { label: 'คำนวณค่าเสื่อมราคา', sub: `สุทธิ ${formatMoney(depreciationTotals.netTotal)}`, icon: <Calculator size={18} />, color: '#4F46E5', target: { tab: 'assets', subView: 'depreciation' } },
    { label: 'ศูนย์พิมพ์ 21 ฟอร์ม', sub: 'Word (.docx) + PDF', icon: <Printer size={18} />, color: '#BE123C', target: { tab: 'print_center' } },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Quick Shortcuts */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(158px, 1fr))', gap: 10 }}>
        {shortcuts.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => onJump(s.target)}
            style={{
              background: '#FFFFFF',
              border: '1px solid #E2E8F0',
              borderRadius: 14,
              padding: '12px 13px',
              textAlign: 'left',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              boxShadow: '0 2px 8px rgba(15,23,42,0.03)',
            }}
          >
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                background: `${s.color}18`,
                color: s.color,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {s.icon}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0F172A', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {s.label}
              </div>
              <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 600 }}>{s.sub}</div>
            </div>
          </button>
        ))}
      </div>

      {/* Row 1: Value Overview + Asset Status Donut */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 16 }}>
        {/* School-wide Value Summary */}
        <div style={cardBox}>
          <div style={cardTitle}>
            <Package size={17} color="#0F766E" /> ภาพรวมมูลค่าพัสดุทั้งโรงเรียน (ปีงบประมาณ {fiscalYear})
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
            <ValueTile
              label="วัสดุคงคลัง"
              count={`${activeMaterials.length} รายการ`}
              money={`${formatMoney(totalMaterialValue)} บาท`}
              bg="#F0FDFA"
              border="#99F6E4"
              fg="#0F766E"
            />
            <ValueTile
              label="ครุภัณฑ์ (ราคาทุน)"
              count={`${assetStats.totalItems} รายการ`}
              money={`${formatMoney(assetStats.totalValue)} บาท`}
              bg="#EFF6FF"
              border="#BFDBFE"
              fg="#1D4ED8"
            />
            <ValueTile
              label="มูลค่าสุทธิหลังหักค่าเสื่อม"
              count={`ค่าเสื่อมสะสม ${formatMoney(depreciationTotals.accumTotal)} บ.`}
              money={`${formatMoney(depreciationTotals.netTotal)} บาท`}
              bg="#EEF2FF"
              border="#C7D2FE"
              fg="#4338CA"
            />
            <ValueTile
              label={`ยอดจัดซื้อจัดจ้างปีงบ ${fiscalYear}`}
              count={`${fyProcurementRecords.length} ชุดเอกสาร`}
              money={`${formatMoney(totalProcurementSpent)} บาท`}
              bg="#FFF7ED"
              border="#FED7AA"
              fg="#C2410C"
            />
          </div>
          <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', color: '#64748B', borderTop: '1px solid #F1F5F9', paddingTop: 10 }}>
            <span>ค่าซ่อมบำรุงครุภัณฑ์ปีงบ {fiscalYear}: <b style={{ color: '#B45309' }}>{formatMoney(totalRepairCost)} บาท</b> ({fyRepairs.length} ครั้ง)</span>
            {canManage && (
              <button type="button" onClick={() => onJump({ tab: 'stock', subView: 'close_fy' })} style={linkBtn}>
                ปิดปีและยกยอด <ArrowRight size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Asset Status Donut */}
        <div style={cardBox}>
          <div style={cardTitle}>
            <BarChart3 size={17} color="#2563EB" /> สถานะครุภัณฑ์ทั้งหมด
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-around', flexWrap: 'wrap', gap: 16, marginTop: 10 }}>
            <svg width="156" height="156" viewBox="0 0 42 42" role="img" aria-label={`สถานะครุภัณฑ์ทั้งหมด ${donutSegments.total} รายการ`}>
              <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="#E2E8F0" strokeWidth="5.2" />
              {donutSegments.slices.map((s) =>
                s.pct > 0 ? (
                  <circle
                    key={s.label}
                    cx="21"
                    cy="21"
                    r="15.915"
                    fill="transparent"
                    stroke={s.color}
                    strokeWidth="5.2"
                    strokeDasharray={`${s.pct} ${100 - s.pct}`}
                    strokeDashoffset={s.offset}
                  />
                ) : null,
              )}
              <text x="21" y="20" textAnchor="middle" fontSize="6.8" fontWeight="900" fill="#0F172A">
                {donutSegments.total}
              </text>
              <text x="21" y="25.5" textAnchor="middle" fontSize="3.1" fontWeight="700" fill="#64748B">
                รายการทั้งหมด
              </text>
            </svg>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 7, minWidth: 165 }}>
              {donutSegments.slices.map((s) => (
                <div key={s.label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: '0.8rem' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, color: '#334155', fontWeight: 700 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 3, background: s.color, display: 'inline-block' }} />
                    {s.label}
                  </span>
                  <span style={{ fontWeight: 800, color: '#0F172A', fontVariantNumeric: 'tabular-nums' }}>
                    {s.count} ({donutSegments.total > 0 ? Math.round(s.pct) : 0}%)
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Annual Audit 5-Step Progress Ring + Monthly Receive/Issue Bar Chart */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 16 }}>
        {/* Annual Audit Progress */}
        <div style={cardBox}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={cardTitle}>
              <ClipboardCheck size={17} color="#0F766E" /> ความคืบหน้าตรวจสอบพัสดุประจำปี {fiscalYear}
            </div>
            <span style={{ fontSize: '0.76rem', fontWeight: 800, color: '#0F766E', background: '#F0FDFA', padding: '3px 9px', borderRadius: 999 }}>
              {auditProgress.completedSteps}/{auditProgress.totalSteps} ขั้น
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
            <svg width="116" height="116" viewBox="0 0 42 42" style={{ flexShrink: 0 }} role="img" aria-label={`ความคืบหน้า ${auditProgress.percent}%`}>
              <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="#E2E8F0" strokeWidth="4.8" />
              {auditProgress.percent > 0 && (
                <circle
                  cx="21"
                  cy="21"
                  r="15.915"
                  fill="transparent"
                  stroke="#0F766E"
                  strokeWidth="4.8"
                  strokeDasharray={`${auditProgress.percent} ${100 - auditProgress.percent}`}
                  strokeDashoffset="25"
                />
              )}
              <text x="21" y="21.5" textAnchor="middle" fontSize="7.2" fontWeight="900" fill="#0F172A">
                {auditProgress.percent}%
              </text>
              <text x="21" y="26.5" textAnchor="middle" fontSize="3.0" fontWeight="700" fill="#64748B">
                {auditProgress.completedSteps}/{auditProgress.totalSteps} ขั้นตอน
              </text>
            </svg>

            <div style={{ flex: 1, minWidth: 200, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {auditProgress.steps.map((st) => (
                <div key={st.key} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.79rem', color: st.done ? '#047857' : '#475569', fontWeight: st.done ? 800 : 600 }}>
                  <CheckCircle2 size={14} color={st.done ? '#10B981' : '#CBD5E1'} />
                  <span>{st.label}</span>
                </div>
              ))}
              <div style={{ marginTop: 6 }}>
                <button type="button" onClick={() => onJump({ tab: 'audit' })} style={linkBtn}>
                  ดำเนินการตรวจสอบประจำปี (ครบ 8 เอกสาร) <ArrowRight size={13} />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Monthly Receive vs Issue Bar Chart */}
        <div style={cardBox}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={cardTitle}>
              <BarChart3 size={17} color="#0284C7" /> มูลค่ารับเข้า – เบิกจ่ายวัสดุ (ปีงบ {fiscalYear})
            </div>
            <div style={{ display: 'flex', gap: 10, fontSize: '0.74rem', fontWeight: 800 }}>
              <span style={{ color: '#0F766E' }}>● รับ {formatMoney(fyReceivedTotal)} บ.</span>
              <span style={{ color: '#EA580C' }}>● จ่าย {formatMoney(fyIssuedTotal)} บ.</span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 4, height: 146, padding: '16px 4px 4px', borderBottom: '1px solid #E2E8F0', marginTop: 6 }}>
            {monthlyChart.map((m) => {
              const hRec = Math.max(m.receivedValue > 0 ? 6 : 0, Math.round((m.receivedValue / maxBar) * 105));
              const hIss = Math.max(m.issuedValue > 0 ? 6 : 0, Math.round((m.issuedValue / maxBar) * 105));
              return (
                <div key={m.monthKey} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }} title={`${m.label}: รับ ${formatMoney(m.receivedValue)} บ. / จ่าย ${formatMoney(m.issuedValue)} บ.`}>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 108 }}>
                    <div style={{ width: 7, height: hRec, background: '#0F766E', borderRadius: '3px 3px 0 0' }} />
                    <div style={{ width: 7, height: hIss, background: '#F97316', borderRadius: '3px 3px 0 0' }} />
                  </div>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B', whiteSpace: 'nowrap' }}>{m.label}</div>
                </div>
              );
            })}
          </div>
          <div style={{ marginTop: 8, fontSize: '0.73rem', color: '#64748B', textAlign: 'center' }}>
            ปีงบประมาณ พ.ศ. {fiscalYear} (1 ตุลาคม {Number(fiscalYear) - 1} – 30 กันยายน {fiscalYear})
          </div>
        </div>
      </div>

      {/* Row 3: Pending Alerts & Recent Activity Log */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 16 }}>
        {/* Alerts & Pending Tasks */}
        <div style={cardBox}>
          <div style={cardTitle}>
            <AlertTriangle size={17} color="#D97706" /> งานค้าง / จุดแจ้งเตือนที่ต้องดูแล
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
            <AlertRow
              tone={lowStockList.length > 0 ? 'warn' : 'ok'}
              title={`วัสดุใกล้หมด / ต่ำกว่าจุดสั่งซื้อ (${lowStockList.length} รายการ)`}
              detail={
                lowStockList.length > 0
                  ? lowStockList
                      .slice(0, 3)
                      .map((m) => `${m.name} (เหลือ ${m.quantityOnHand} ${m.unit})`)
                      .join(', ')
                  : 'ยอดวัสดุคงคลังทุกรายการอยู่ในเกณฑ์ปกติ'
              }
              onClick={() => onJump({ tab: 'stock', subView: 'list' })}
            />
            <AlertRow
              tone={pendingReqCount > 0 ? 'info' : 'ok'}
              title={`ใบเบิกวัสดุ / แจ้งซ่อมรอดำเนินการ (${pendingReqCount} รายการ)`}
              detail={pendingReqCount > 0 ? 'มีคำขอจากครูรอตรวจสอบ อนุมัติ หรือส่งมอบ' : 'ไม่มีใบเบิกค้าง'}
              onClick={() => onJump({ tab: 'requisitions' })}
            />
            <AlertRow
              tone={overdueBorrows.length > 0 ? 'danger' : 'ok'}
              title={`ครุภัณฑ์ยืมเลยกำหนดคืน (${overdueBorrows.length} รายการ)`}
              detail={
                overdueBorrows.length > 0
                  ? overdueBorrows.map((b) => `${b.assetName} (${b.borrowerName})`).join(', ')
                  : `กำลังถูกยืมปกติ ${assetStats.borrowedCount} รายการ`
              }
              onClick={() => onJump({ tab: 'assets', subView: 'borrow' })}
            />
            <AlertRow
              tone={activeRepairs.length > 0 || pendingProcCount > 0 ? 'warn' : 'ok'}
              title={`งานซ่อมค้าง (${activeRepairs.length}) · ชุดจัดซื้อรออนุมัติ (${pendingProcCount})`}
              detail="ติดตามสถานะการซ่อมบำรุงและการอนุมัติชุดเบิกจ่าย"
              onClick={() => onJump(activeRepairs.length > 0 ? { tab: 'assets', subView: 'repair' } : { tab: 'procurement' })}
            />
          </div>
        </div>

        {/* Recent Activity Log */}
        <div style={cardBox}>
          <div style={cardTitle}>
            <History size={17} color="#475569" /> ประวัติการบันทึกล่าสุด (Activity Log)
          </div>
          {activityFeed.length === 0 ? (
            <div style={{ padding: '28px 12px', textAlign: 'center', color: '#94A3B8', fontSize: '0.84rem' }}>
              ยังไม่มีประวัติการทำรายการในระบบ
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
              {activityFeed.map((ev) => (
                <div
                  key={ev.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: 10,
                    paddingBottom: 7,
                    borderBottom: '1px solid #F1F5F9',
                    fontSize: '0.8rem',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <span
                      style={{
                        display: 'inline-block',
                        padding: '1px 7px',
                        borderRadius: 999,
                        fontSize: '0.68rem',
                        fontWeight: 800,
                        background: ev.badgeBg,
                        color: ev.badgeFg,
                        marginRight: 6,
                      }}
                    >
                      {ev.badge}
                    </span>
                    <span style={{ fontWeight: 700, color: '#0F172A' }}>{ev.title}</span>
                    <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: 1 }}>{ev.actor}</div>
                  </div>
                  <span style={{ fontSize: '0.71rem', color: '#94A3B8', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <Clock size={11} /> {formatThaiDateShort(ev.date.slice(0, 10)) || ev.date.slice(0, 10)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ValueTile({
  label,
  count,
  money,
  bg,
  border,
  fg,
}: {
  label: string;
  count: string;
  money: string;
  bg: string;
  border: string;
  fg: string;
}) {
  return (
    <div style={{ background: bg, border: `1px solid ${border}`, borderRadius: 12, padding: '10px 12px' }}>
      <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#475569' }}>{label}</div>
      <div style={{ fontSize: '1.08rem', fontWeight: 900, color: fg, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{money}</div>
      <div style={{ fontSize: '0.71rem', color: '#64748B', marginTop: 1 }}>{count}</div>
    </div>
  );
}

function AlertRow({
  tone,
  title,
  detail,
  onClick,
}: {
  tone: 'ok' | 'info' | 'warn' | 'danger';
  title: string;
  detail: string;
  onClick: () => void;
}) {
  const palette = {
    ok: { bg: '#F8FAFC', border: '#E2E8F0', fg: '#334155' },
    info: { bg: '#EFF6FF', border: '#BFDBFE', fg: '#1E40AF' },
    warn: { bg: '#FFFBEB', border: '#FDE68A', fg: '#92400E' },
    danger: { bg: '#FEF2F2', border: '#FECACA', fg: '#B91C1C' },
  }[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        width: '100%',
        textAlign: 'left',
        padding: '10px 12px',
        borderRadius: 10,
        background: palette.bg,
        border: `1px solid ${palette.border}`,
        color: palette.fg,
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 800, fontSize: '0.82rem' }}>{title}</div>
        <div style={{ fontSize: '0.73rem', opacity: 0.88, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{detail}</div>
      </div>
      <ArrowRight size={15} style={{ flexShrink: 0 }} />
    </button>
  );
}

const cardBox: React.CSSProperties = {
  background: '#FFFFFF',
  borderRadius: 16,
  border: '1px solid #E2E8F0',
  padding: '16px 18px',
  boxShadow: '0 2px 10px rgba(15,23,42,0.04)',
};

const cardTitle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  fontWeight: 900,
  fontSize: '0.95rem',
  color: '#0F172A',
};

const linkBtn: React.CSSProperties = {
  background: 'none',
  border: 'none',
  color: '#0F766E',
  fontWeight: 800,
  fontSize: '0.78rem',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: 0,
};

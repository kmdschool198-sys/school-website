// ============================================================================
// คำขอเบิกพัสดุ · แจ้งซ่อมครุภัณฑ์ · ขอเสนอจัดซื้อจัดจ้าง (Requisitions & Repairs)
// - ครูทุกคนส่งใบเบิกวัสดุ/แจ้งซ่อม/ขอจัดซื้อได้ และพิมพ์ใบเบิก A4 แนวตั้ง + Word (.docx)
// - เจ้าหน้าที่พัสดุ/ผอ./แอดมิน อนุมัติ จ่ายของตัดคลังอัตโนมัติ อัปเดตสถานะซ่อม
//   หรือแปลงเป็นชุดจัดซื้อจัดจ้าง 3 ช่วงได้ใน 1 คลิก
// ============================================================================

import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  FilePlus2,
  PackageCheck,
  Plus,
  Printer,
  Save,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { DIRECTOR_NAME, DIRECTOR_POSITION } from '../../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../../components/print/Official';
import { officialTd, officialTdLeft, officialTh } from '../../components/print/officialStyles';
import { currentFiscalYear, type SchoolConfig, todayISO, uid } from '../types/procurement.ts';
import { formatMoney, formatThaiDate, formatThaiDateShort } from '../utils/thaiFormatters.ts';
import { nextRepairNo, nextRequisitionNo, nextStockDocNo } from './inventoryUtils.ts';
import {
  REQUISITION_KIND_LABEL,
  REQUISITION_STATUS_LABEL,
  type RequisitionItem,
  type RequisitionKind,
  type RequisitionStatus,
  type SupplyRequisition,
} from './types.ts';
import type { InventoryStore } from './useInventoryStore.ts';

interface RequisitionsTabProps {
  store: InventoryStore;
  config: SchoolConfig;
  canManage: boolean;
  currentUser: { name: string; email: string };
  onConvertToProcurement: (req: SupplyRequisition) => void;
  onNotify: (msg: string) => void;
}

const STATUS_STYLE: Record<RequisitionStatus, { bg: string; fg: string; border: string }> = {
  pending: { bg: '#FFFBEB', fg: '#B45309', border: '#FDE68A' },
  approved: { bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' },
  issued: { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' },
  in_repair: { bg: '#FDF4FF', fg: '#9333EA', border: '#F5D0FE' },
  completed: { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' },
  rejected: { bg: '#FEF2F2', fg: '#B91C1C', border: '#FECACA' },
};

export default function RequisitionsTab({
  store,
  config,
  canManage,
  currentUser,
  onConvertToProcurement,
  onNotify,
}: RequisitionsTabProps) {
  const { requisitions, materials, assets } = store;
  const activeMaterials = useMemo(() => materials.filter((m) => !m.archived), [materials]);
  const activeAssets = useMemo(() => assets.filter((a) => a.status !== 'disposed'), [assets]);

  const [kindFilter, setKindFilter] = useState<RequisitionKind | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<RequisitionStatus | 'ALL'>('ALL');
  const [creatingKind, setCreatingKind] = useState<RequisitionKind | null>(null);
  const [approvingReq, setApprovingReq] = useState<SupplyRequisition | null>(null);
  const [printingReq, setPrintingReq] = useState<SupplyRequisition | null>(null);

  const myEmail = currentUser.email.trim().toLowerCase();

  const filtered = useMemo(() => {
    return requisitions.filter((r) => {
      if (kindFilter !== 'ALL' && r.kind !== kindFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      return true;
    });
  }, [requisitions, kindFilter, statusFilter]);

  const pendingCount = requisitions.filter((r) => r.status === 'pending' || r.status === 'approved').length;

  // ขั้นที่ 2: อนุมัติคำขอเบิก (ปรับจำนวนที่อนุมัติได้ก่อนส่งมอบ)
  const handleApproveMaterialReq = async (req: SupplyRequisition, approvedItems: RequisitionItem[], note: string) => {
    await store.saveRequisition({
      ...req,
      items: approvedItems,
      status: 'approved',
      approverName: currentUser.name,
      approvedAt: new Date().toISOString(),
      approverNote: note.trim(),
    });
    setApprovingReq(null);
    onNotify(`อนุมัติคำขอเบิก ${req.reqNo} เรียบร้อยแล้ว — พร้อมส่งมอบและตัดยอดบัญชี (ขั้นที่ 3)`);
  };

  // ขั้นที่ 3: ส่งมอบและตัดยอดบัญชีวัสดุ (ออกเลขที่เอกสาร จ.X/YYYY อัตโนมัติ)
  const handleDeliverMaterialReq = async (req: SupplyRequisition) => {
    const qtyByMaterial = new Map<string, number>();
    let totalToDeliver = 0;
    for (const item of req.items) {
      const qtyToIssue = item.approvedQty ?? item.quantity;
      if (!item.materialId || qtyToIssue <= 0) continue;
      totalToDeliver += qtyToIssue;
      qtyByMaterial.set(item.materialId, (qtyByMaterial.get(item.materialId) ?? 0) + qtyToIssue);
    }

    if (totalToDeliver <= 0) {
      window.alert('ไม่มียอดวัสดุที่ต้องส่งมอบ (จำนวนอนุมัติรวมเป็น 0) — กรุณาแก้ไขยอดอนุมัติหรือส่งกลับแก้ไขก่อนดำเนินการขั้นที่ 3');
      return;
    }

    for (const [matId, totalQty] of qtyByMaterial.entries()) {
      const mat = materials.find((m) => m.id === matId);
      if (!mat) {
        window.alert(`ไม่พบข้อมูลวัสดุรหัส ${matId} ในคลัง`);
        return;
      }
      if (totalQty > mat.quantityOnHand) {
        window.alert(`วัสดุ "${mat.name}" คงเหลือ ${mat.quantityOnHand} ${mat.unit} ไม่พอจ่ายตามใบเบิกรวม (${totalQty} ${mat.unit})`);
        return;
      }
    }

    const fy = currentFiscalYear();
    const issueDocNo = nextStockDocNo(store.stockLogs.map((l) => l.docNo), 'issue', fy);
    if (!window.confirm(`ยืนยันส่งมอบและตัดยอดบัญชีวัสดุตามใบเบิก ${req.reqNo} (เลขที่จ่าย ${issueDocNo}) ให้คุณ${req.requesterName}?`)) return;

    const workingBalance = new Map<string, number>(materials.map((m) => [m.id, m.quantityOnHand]));
    let deliveredCount = 0;
    for (const item of req.items) {
      const qtyToIssue = item.approvedQty ?? item.quantity;
      if (!item.materialId || qtyToIssue <= 0) continue;
      const mat = materials.find((m) => m.id === item.materialId);
      if (!mat) continue;
      const curBal = workingBalance.get(mat.id) ?? mat.quantityOnHand;
      const tx = await store.recordStockTransaction({
        material: { ...mat, quantityOnHand: curBal },
        type: 'issue',
        quantity: qtyToIssue,
        date: todayISO(),
        docNo: issueDocNo,
        referenceText: `${req.requesterName}${req.department ? ` (${req.department})` : ''}`,
        actorName: currentUser.name,
        actorEmail: myEmail,
        requisitionId: req.id,
        notes: req.purpose,
      });
      if (!tx.ok) {
        window.alert(`ตัดยอดวัสดุ "${mat.name}" ไม่สำเร็จ: ${tx.error || 'เกิดข้อผิดพลาด'}`);
        return;
      }
      workingBalance.set(mat.id, Math.round((curBal - qtyToIssue) * 100) / 100);
      deliveredCount += 1;
    }

    if (deliveredCount === 0) return;

    await store.saveRequisition({
      ...req,
      status: 'issued',
      approverName: req.approverName || currentUser.name,
      approvedAt: req.approvedAt || new Date().toISOString(),
      deliveredBy: currentUser.name,
      deliveredAt: new Date().toISOString(),
      deliveryDocNo: issueDocNo,
    });
    onNotify(`ส่งมอบและตัดยอดบัญชีวัสดุ ${req.reqNo} (${issueDocNo}) เรียบร้อยแล้ว`);
  };

  const handleRepairStep = async (req: SupplyRequisition, nextStatus: 'in_repair' | 'completed') => {
    await store.saveRequisition({
      ...req,
      status: nextStatus,
      approverName: currentUser.name,
      approvedAt: new Date().toISOString(),
    });
    if (req.assetId) {
      const asset = assets.find((a) => a.id === req.assetId);
      // ซิงค์บันทึกประวัติการซ่อมเข้าทะเบียนซ่อมบำรุงด้วย
      const existingRepair = store.repairs.find((rp) => rp.requisitionId === req.id);
      if (nextStatus === 'in_repair' && !existingRepair) {
        const now = new Date().toISOString();
        await store.saveRepair({
          id: uid(),
          repairNo: nextRepairNo(store.repairs.map((x) => x.repairNo), currentFiscalYear()),
          assetId: req.assetId,
          assetCode: req.assetCode || asset?.assetCode || '',
          assetName: req.assetName || asset?.name || '',
          reportDate: req.requestDate,
          reporterName: req.requesterName,
          symptom: req.damageDetail || req.purpose,
          vendorName: '',
          cost: 0,
          sentDate: todayISO(),
          status: 'in_repair',
          requisitionId: req.id,
          notes: `จากใบแจ้งซ่อม ${req.reqNo}`,
          createdAt: now,
          updatedAt: now,
        });
      } else if (nextStatus === 'completed' && existingRepair) {
        await store.saveRepair({
          ...existingRepair,
          status: 'completed',
          completedDate: todayISO(),
        });
      }
      if (asset) {
        if (nextStatus === 'in_repair') {
          await store.saveAsset({ ...asset, status: 'repairing' });
        } else {
          // Only switch asset back to 'active' if no OTHER open repair ticket remains for this asset
          const hasOtherOpenRepair = store.repairs.some(
            (rp) =>
              rp.assetId === req.assetId &&
              rp.id !== existingRepair?.id &&
              rp.requisitionId !== req.id &&
              (rp.status === 'reported' || rp.status === 'in_repair'),
          );
          if (!hasOtherOpenRepair) {
            await store.saveAsset({ ...asset, status: 'active' });
          }
        }
      }
    }
    onNotify(nextStatus === 'in_repair' ? `รับแจ้งซ่อม ${req.reqNo} และบันทึกลงประวัติซ่อมบำรุงแล้ว` : `ปิดงานซ่อม ${req.reqNo} และอัปเดตครุภัณฑ์เป็น "ใช้งานได้ปกติ"`);
  };

  const handleReject = async (req: SupplyRequisition) => {
    const note = window.prompt('ระบุเหตุผลที่ไม่อนุมัติ / ส่งกลับแก้ไข:', req.approverNote || '');
    if (note === null) return;
    await store.saveRequisition({
      ...req,
      status: 'rejected',
      approverName: currentUser.name,
      approvedAt: new Date().toISOString(),
      approverNote: note,
    });
    onNotify(`ส่งกลับคำขอ ${req.reqNo} แล้ว`);
  };

  const handleCancel = async (req: SupplyRequisition) => {
    if (!window.confirm(`ยกเลิกและลบคำขอ ${req.reqNo} ?`)) return;
    await store.deleteRequisition(req.id);
    onNotify(`ลบคำขอ ${req.reqNo} แล้ว`);
  };

  if (printingReq) {
    const isRepair = printingReq.kind === 'repair';
    const docTitle =
      printingReq.kind === 'material'
        ? 'ใบเบิกพัสดุ'
        : printingReq.kind === 'repair'
          ? 'แบบแจ้งซ่อมครุภัณฑ์ / ทรัพย์สินราชการ'
          : 'แบบเสนอขอจัดซื้อ / จัดจ้างพัสดุ';

    return (
      <div>
        <div className="no-print" style={printToolbarStyle}>
          <button type="button" onClick={() => setPrintingReq(null)} style={btnSecondary}>
            ← กลับรายการใบเบิก/แจ้งซ่อม
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <WordExportButton
              fileName={`${docTitle}-${printingReq.reqNo}`}
              selector="#requisition-official-doc"
              label="ดาวน์โหลด Word (.docx)"
            />
            <button type="button" onClick={() => window.print()} style={btnPrimary}>
              <Printer size={15} /> พิมพ์ A4 แนวตั้ง
            </button>
          </div>
        </div>

        <OfficialDocument id="requisition-official-doc">
          <OfficialHeader
            title={docTitle}
            lines={[
              `เลขที่ ${printingReq.reqNo} · วันที่ ${formatThaiDate(printingReq.requestDate) || '................................................'}`,
            ]}
          />

          <div style={{ marginTop: 10, fontSize: '16pt', lineHeight: 1.45 }}>
            <div>
              <strong>เรียน</strong> ผู้อำนวยการ{config.schoolName} (ผ่านเจ้าหน้าที่พัสดุ)
            </div>
            <div style={{ textIndent: '2cm', marginTop: 4 }}>
              ข้าพเจ้า <strong>{printingReq.requesterName}</strong> ตำแหน่ง {printingReq.requesterPosition || 'ครู'}{' '}
              กลุ่มงาน/ห้องเรียน {printingReq.department || '.......................................'}{' '}
              มีความประสงค์{isRepair ? 'ขอแจ้งซ่อมครุภัณฑ์' : printingReq.kind === 'material' ? 'ขอเบิกพัสดุจากคลังโรงเรียน' : 'ขอเสนอจัดซื้อ/จัดจ้างพัสดุ'} เพื่อใช้ในงาน/กิจกรรม{' '}
              <strong>{printingReq.purpose || '..................................................................'}</strong> ดังรายละเอียดต่อไปนี้
            </div>
          </div>

          {isRepair ? (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '15.5pt', marginTop: 10 }}>
              <tbody>
                <tr>
                  <th style={{ ...officialTh, width: '30%', textAlign: 'left', padding: '5px 8px' }}>เลขทะเบียนครุภัณฑ์</th>
                  <td style={{ ...officialTdLeft, padding: '5px 8px' }}>{printingReq.assetCode || '-'}</td>
                </tr>
                <tr>
                  <th style={{ ...officialTh, textAlign: 'left', padding: '5px 8px' }}>ชื่อครุภัณฑ์</th>
                  <td style={{ ...officialTdLeft, padding: '5px 8px' }}>{printingReq.assetName || '-'}</td>
                </tr>
                <tr>
                  <th style={{ ...officialTh, textAlign: 'left', padding: '5px 8px' }}>อาการชำรุด / รายละเอียด</th>
                  <td style={{ ...officialTdLeft, padding: '5px 8px' }}>{printingReq.damageDetail || printingReq.purpose || '-'}</td>
                </tr>
                <tr>
                  <th style={{ ...officialTh, textAlign: 'left', padding: '5px 8px' }}>ความเร่งด่วน</th>
                  <td style={{ ...officialTdLeft, padding: '5px 8px' }}>{printingReq.urgency === 'urgent' ? 'เร่งด่วน' : 'ปกติ'}</td>
                </tr>
                <tr>
                  <th style={{ ...officialTh, textAlign: 'left', padding: '5px 8px' }}>สถานะการดำเนินการ</th>
                  <td style={{ ...officialTdLeft, padding: '5px 8px' }}>{REQUISITION_STATUS_LABEL[printingReq.status]}</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '15pt', marginTop: 10 }}>
              <thead>
                <tr>
                  <th style={{ ...officialTh, width: '8%' }}>ลำดับ</th>
                  <th style={{ ...officialTh, width: '48%' }}>รายการพัสดุ</th>
                  <th style={{ ...officialTh, width: '14%' }}>จำนวนที่ขอ</th>
                  <th style={{ ...officialTh, width: '12%' }}>หน่วย</th>
                  <th style={{ ...officialTh, width: '18%' }}>จำนวนที่จ่ายจริง / หมายเหตุ</th>
                </tr>
              </thead>
              <tbody>
                {printingReq.items.map((it, idx) => (
                  <tr key={it.id}>
                    <td style={officialTd}>{idx + 1}</td>
                    <td style={officialTdLeft}>
                      {it.materialCode ? `[${it.materialCode}] ` : ''}
                      {it.description}
                    </td>
                    <td style={officialTd}>{it.quantity}</td>
                    <td style={officialTd}>{it.unit}</td>
                    <td style={officialTd}>
                      {printingReq.status === 'issued' ? `${it.approvedQty ?? it.quantity} ${it.unit}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div style={{ marginTop: 14, fontSize: '16pt', textIndent: '2cm' }}>
            จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติ
          </div>

          <SignatureBlock
            columns={2}
            signers={[
              { role: 'ผู้ขอเบิก / ผู้แจ้ง', name: printingReq.requesterName, position: printingReq.requesterPosition || 'ครู' },
              { role: 'เจ้าหน้าที่พัสดุ / ผู้จ่าย', name: config.officer.name, position: config.officer.position },
              {
                role: 'หัวหน้าเจ้าหน้าที่',
                name: config.headOfficer.name,
                position: config.headOfficer.position,
                approvalLine: '☐ เห็นควรอนุมัติ   ☐ เห็นควรส่งซ่อม/จัดซื้อ',
              },
              {
                role: 'ผู้อนุมัติ',
                name: config.director.name || DIRECTOR_NAME,
                position: config.director.position || DIRECTOR_POSITION,
                approvalLine: '☐ อนุมัติ   ☐ ไม่อนุมัติ',
              },
            ]}
          />
        </OfficialDocument>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Action Bar */}
      <div style={cardStyle}>
        <div style={cardHeaderStyle}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>
              <ClipboardList size={19} color="#0F766E" />
              คำขอเบิกพัสดุ · แจ้งซ่อมครุภัณฑ์ · ขอเสนอจัดซื้อ
              {pendingCount > 0 && (
                <span style={{ background: '#FEF3C7', color: '#B45309', padding: '2px 9px', borderRadius: 999, fontSize: '0.75rem', fontWeight: 800 }}>
                  รอดำเนินการ {pendingCount}
                </span>
              )}
            </div>
            <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: 2 }}>
              ครูทุกคนส่งใบเบิกวัสดุจากคลัง แจ้งซ่อมครุภัณฑ์ หรือเสนอขอจัดซื้อได้ — เจ้าหน้าที่พัสดุอนุมัติตัดคลังหรือแปลงเป็นชุดจัดซื้อจัดจ้างได้ทันที
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button type="button" onClick={() => setCreatingKind('material')} style={btnPrimary}>
              <Plus size={15} /> เบิกวัสดุจากคลัง
            </button>
            <button type="button" onClick={() => setCreatingKind('repair')} style={{ ...btnSecondary, borderColor: '#D97706', color: '#B45309' }}>
              <Wrench size={15} /> แจ้งซ่อมครุภัณฑ์
            </button>
            <button type="button" onClick={() => setCreatingKind('purchase_request')} style={btnSecondary}>
              <FilePlus2 size={15} /> ขอเสนอจัดซื้อ
            </button>
          </div>
        </div>

        {/* Filters */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '12px 18px', background: '#F8FAFC', borderBottom: '1px solid #F1F5F9' }}>
          <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as RequisitionKind | 'ALL')} style={{ ...inputStyle, width: 'auto', minWidth: 180 }}>
            <option value="ALL">ทุกประเภทคำขอ</option>
            <option value="material">เบิกวัสดุจากคลัง</option>
            <option value="repair">แจ้งซ่อมครุภัณฑ์</option>
            <option value="purchase_request">ขอเสนอจัดซื้อ/จัดจ้าง</option>
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as RequisitionStatus | 'ALL')} style={{ ...inputStyle, width: 'auto', minWidth: 180 }}>
            <option value="ALL">ทุกสถานะ</option>
            {(Object.keys(REQUISITION_STATUS_LABEL) as RequisitionStatus[]).map((s) => (
              <option key={s} value={s}>
                {REQUISITION_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>

        {filtered.length === 0 ? (
          <div style={{ padding: '40px 20px', textAlign: 'center', color: '#64748B' }}>
            <div style={{ fontWeight: 800, color: '#1E293B', marginBottom: 4 }}>ยังไม่มีรายการคำขอเบิกหรือแจ้งซ่อม</div>
            <p style={{ fontSize: '0.84rem' }}>กดปุ่มด้านบนเพื่อส่งใบเบิกวัสดุ แจ้งซ่อมครุภัณฑ์ หรือเสนอขอจัดซื้อ</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 880, borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569', textAlign: 'left', fontSize: '0.76rem' }}>
                  <th style={{ padding: '10px 14px' }}>เลขที่ / วันที่</th>
                  <th style={{ padding: '10px 12px' }}>ประเภท / รายละเอียด</th>
                  <th style={{ padding: '10px 12px' }}>ผู้ขอ / ห้องเรียน</th>
                  <th style={{ padding: '10px 12px' }}>สถานะ</th>
                  <th style={{ padding: '10px 14px', textAlign: 'right' }}>จัดการ</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => {
                  const st = STATUS_STYLE[r.status];
                  const isMinePending = r.status === 'pending' && (r.requesterEmail || '').toLowerCase() === myEmail;
                  return (
                    <tr key={r.id} style={{ borderBottom: '1px solid #F1F5F9', verticalAlign: 'top' }}>
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: 800, fontFamily: 'monospace' }}>{r.reqNo}</div>
                        <div style={{ fontSize: '0.74rem', color: '#64748B' }}>{formatThaiDateShort(r.requestDate) || r.requestDate}</div>
                        {r.urgency === 'urgent' && (
                          <span style={{ display: 'inline-block', marginTop: 3, background: '#FEE2E2', color: '#B91C1C', padding: '1px 6px', borderRadius: 999, fontSize: '0.68rem', fontWeight: 800 }}>
                            เร่งด่วน
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ fontWeight: 800, color: '#0F172A' }}>
                          {REQUISITION_KIND_LABEL[r.kind]} — {r.purpose || 'ไม่ระบุวัตถุประสงค์'}
                        </div>
                        {r.kind === 'repair' ? (
                          <div style={{ fontSize: '0.78rem', color: '#475569', marginTop: 2 }}>
                            ครุภัณฑ์: <b>{r.assetCode}</b> {r.assetName} · อาการ: {r.damageDetail || '-'}
                          </div>
                        ) : (
                          <ul style={{ margin: '4px 0 0', paddingLeft: 16, fontSize: '0.78rem', color: '#475569' }}>
                            {r.items.map((it) => (
                              <li key={it.id}>
                                {it.description} — <b>{it.quantity} {it.unit}</b>
                                {(r.status === 'approved' || r.status === 'issued' || (it.approvedQty !== undefined && it.approvedQty !== it.quantity)) &&
                                  it.approvedQty !== undefined && (
                                    <span style={{ marginLeft: 6, color: '#047857', fontWeight: 800 }}>
                                      (อนุมัติ {it.approvedQty} {it.unit})
                                    </span>
                                  )}
                                {it.estimatedPrice ? ` (ประมาณ ${formatMoney(it.quantity * it.estimatedPrice)} บ.)` : ''}
                              </li>
                            ))}
                          </ul>
                        )}
                        {r.approverNote && (
                          <div style={{ fontSize: '0.75rem', color: '#B45309', marginTop: 3 }}>หมายเหตุผู้พิจารณา: {r.approverNote}</div>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ fontWeight: 700 }}>{r.requesterName}</div>
                        <div style={{ fontSize: '0.74rem', color: '#64748B' }}>{r.department || r.requesterPosition || '—'}</div>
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
                          {REQUISITION_STATUS_LABEL[r.status]}
                        </span>
                        {r.approverName && (
                          <div style={{ fontSize: '0.7rem', color: '#64748B', marginTop: 3 }}>โดย: {r.approverName}</div>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <button type="button" onClick={() => setPrintingReq(r)} style={miniBtn}>
                            <Printer size={13} /> ใบเบิก A4/Word
                          </button>

                          {canManage && r.status === 'pending' && r.kind === 'material' && (
                            <button
                              type="button"
                              onClick={() => setApprovingReq(r)}
                              style={{ ...miniBtn, background: '#EFF6FF', color: '#1D4ED8', borderColor: '#BFDBFE' }}
                            >
                              <CheckCircle2 size={13} /> ขั้น 2: อนุมัติ
                            </button>
                          )}

                          {canManage && r.status === 'approved' && r.kind === 'material' && (
                            <>
                              <button
                                type="button"
                                onClick={() => setApprovingReq(r)}
                                style={{ ...miniBtn, background: '#EFF6FF', color: '#1D4ED8', borderColor: '#BFDBFE' }}
                                title="แก้ไขยอดอนุมัติก่อนส่งมอบ"
                              >
                                <CheckCircle2 size={13} /> แก้ไขยอดอนุมัติ
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeliverMaterialReq(r)}
                                style={{ ...miniBtn, background: '#ECFDF5', color: '#047857', borderColor: '#A7F3D0' }}
                              >
                                <PackageCheck size={13} /> ขั้น 3: ส่งมอบ & ตัดยอด
                              </button>
                            </>
                          )}

                          {canManage && r.status === 'pending' && r.kind === 'repair' && (
                            <button
                              type="button"
                              onClick={() => void handleRepairStep(r, 'in_repair')}
                              style={{ ...miniBtn, background: '#FFFBEB', color: '#B45309', borderColor: '#FDE68A' }}
                            >
                              <Wrench size={13} /> รับส่งซ่อม
                            </button>
                          )}

                          {canManage && r.status === 'in_repair' && r.kind === 'repair' && (
                            <button
                              type="button"
                              onClick={() => void handleRepairStep(r, 'completed')}
                              style={{ ...miniBtn, background: '#ECFDF5', color: '#047857', borderColor: '#A7F3D0' }}
                            >
                              <CheckCircle2 size={13} /> ซ่อมเสร็จสิ้น
                            </button>
                          )}

                          {canManage && (r.kind === 'purchase_request' || r.kind === 'repair') && r.status !== 'rejected' && (
                            r.linkedProcurementId ? (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  padding: '4px 8px',
                                  borderRadius: 7,
                                  fontSize: '0.73rem',
                                  fontWeight: 800,
                                  background: '#ECFDF5',
                                  color: '#047857',
                                  border: '1px solid #A7F3D0',
                                }}
                              >
                                <CheckCircle2 size={13} /> สร้างชุดจัดซื้อแล้ว
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onConvertToProcurement(r)}
                                style={{ ...miniBtn, background: '#EFF6FF', color: '#1D4ED8', borderColor: '#BFDBFE' }}
                                title="แปลงรายการนี้เป็นชุดเอกสารจัดซื้อจัดจ้าง 3 ช่วง"
                              >
                                <FilePlus2 size={13} /> ทำชุดจัดซื้อ/จ้าง
                              </button>
                            )
                          )}

                          {canManage && (r.status === 'pending' || r.status === 'approved') && (
                            <button
                              type="button"
                              onClick={() => void handleReject(r)}
                              style={{ ...miniBtn, background: '#FEF2F2', color: '#B91C1C', borderColor: '#FECACA' }}
                              title="ไม่อนุมัติ / ส่งกลับ"
                            >
                              <XCircle size={13} />
                            </button>
                          )}

                          {(canManage || isMinePending) && (
                            <button type="button" onClick={() => void handleCancel(r)} style={miniBtn} title="ลบคำขอ">
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Step 2 Approval Modal */}
      {approvingReq && (
        <ApproveRequisitionModal
          req={approvingReq}
          materials={activeMaterials}
          onCancel={() => setApprovingReq(null)}
          onApprove={(items, note) => void handleApproveMaterialReq(approvingReq, items, note)}
        />
      )}

      {/* Create Requisition Modal */}
      {creatingKind && (
        <RequisitionFormModal
          kind={creatingKind}
          existingNos={requisitions.map((r) => r.reqNo)}
          materials={activeMaterials}
          assets={activeAssets}
          currentUser={currentUser}
          onCancel={() => setCreatingKind(null)}
          onSave={async (req) => {
            await store.saveRequisition(req);
            setCreatingKind(null);
            onNotify(`ส่ง${REQUISITION_KIND_LABEL[req.kind]} (${req.reqNo}) เรียบร้อยแล้ว`);
          }}
        />
      )}
    </div>
  );
}

function RequisitionFormModal({
  kind,
  existingNos,
  materials,
  assets,
  currentUser,
  onCancel,
  onSave,
}: {
  kind: RequisitionKind;
  existingNos: string[];
  materials: Array<{ id: string; code: string; name: string; unit: string; quantityOnHand: number; unitPrice: number }>;
  assets: Array<{ id: string; assetCode: string; name: string; location: string }>;
  currentUser: { name: string; email: string };
  onCancel: () => void;
  onSave: (req: SupplyRequisition) => Promise<void>;
}) {
  const fy = currentFiscalYear();
  const [reqNo] = useState(() => nextRequisitionNo(existingNos, kind, fy));
  const [department, setDepartment] = useState('');
  const [purpose, setPurpose] = useState('');
  const [urgency, setUrgency] = useState<'normal' | 'urgent'>('normal');
  const [assetId, setAssetId] = useState(assets[0]?.id || '');
  const [damageDetail, setDamageDetail] = useState('');
  const [items, setItems] = useState<RequisitionItem[]>([
    { id: uid(), description: '', quantity: 1, unit: 'ชิ้น', estimatedPrice: 0 },
  ]);
  const [busy, setBusy] = useState(false);

  const pickMaterial = (rowId: string, matId: string) => {
    const mat = materials.find((m) => m.id === matId);
    setItems((list) =>
      list.map((it) =>
        it.id === rowId
          ? {
              ...it,
              materialId: mat?.id,
              materialCode: mat?.code,
              description: mat ? mat.name : it.description,
              unit: mat ? mat.unit : it.unit,
              estimatedPrice: mat ? mat.unitPrice : it.estimatedPrice,
            }
          : it,
      ),
    );
  };

  const canSubmit =
    kind === 'repair'
      ? !!(assetId && damageDetail.trim())
      : items.some((it) => it.description.trim() && it.quantity > 0);

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 680 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={REQUISITION_KIND_LABEL[kind]}>
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem' }}>
            {REQUISITION_KIND_LABEL[kind]} (เลขที่ {reqNo})
          </div>
          <button type="button" onClick={onCancel} style={miniBtn} aria-label="ปิด">
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: 18, maxHeight: '72vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            <label style={labelCol}>
              <span style={labelTxt}>ผู้ยื่นคำขอ</span>
              <input value={currentUser.name} disabled style={{ ...inputStyle, background: '#F1F5F9' }} />
            </label>
            <label style={labelCol}>
              <span style={labelTxt}>กลุ่มงาน / ห้องเรียน</span>
              <input value={department} onChange={(e) => setDepartment(e.target.value)} style={inputStyle} placeholder="เช่น ห้อง ป.6 / กลุ่มวิชาการ" />
            </label>
            <label style={labelCol}>
              <span style={labelTxt}>ระดับความเร่งด่วน</span>
              <select value={urgency} onChange={(e) => setUrgency(e.target.value as 'normal' | 'urgent')} style={inputStyle}>
                <option value="normal">ปกติ</option>
                <option value="urgent">เร่งด่วน</option>
              </select>
            </label>
          </div>

          <label style={labelCol}>
            <span style={labelTxt}>เพื่อใช้ในงาน / เหตุผลความจำเป็น *</span>
            <input value={purpose} onChange={(e) => setPurpose(e.target.value)} style={inputStyle} placeholder="เช่น ใช้จัดการเรียนการสอนวิชาวิทยาศาสตร์ / ซ่อมแซมเพื่อใช้งานห้องประชุม" />
          </label>

          {kind === 'repair' ? (
            <>
              <label style={labelCol}>
                <span style={labelTxt}>เลือกครุภัณฑ์ที่ชำรุด *</span>
                <select value={assetId} onChange={(e) => setAssetId(e.target.value)} style={inputStyle}>
                  <option value="">— เลือกครุภัณฑ์ในทะเบียน —</option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetCode} — {a.name} ({a.location || 'ไม่ระบุห้อง'})
                    </option>
                  ))}
                </select>
              </label>
              <label style={labelCol}>
                <span style={labelTxt}>อาการชำรุด / สิ่งที่ต้องซ่อม *</span>
                <textarea rows={3} value={damageDetail} onChange={(e) => setDamageDetail(e.target.value)} style={inputStyle} placeholder="ระบุอาการชำรุดที่พบ..." />
              </label>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#0F172A' }}>รายการที่ขอเบิก / ขอจัดซื้อ</span>
                <button
                  type="button"
                  onClick={() => setItems((l) => [...l, { id: uid(), description: '', quantity: 1, unit: 'ชิ้น', estimatedPrice: 0 }])}
                  style={miniBtn}
                >
                  <Plus size={13} /> เพิ่มแถว
                </button>
              </div>
              {items.map((it) => (
                <div
                  key={it.id}
                  style={{
                    border: '1px solid #E2E8F0',
                    borderRadius: 10,
                    padding: '10px 12px',
                    background: '#F8FAFC',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {kind === 'material' && (
                      <select value={it.materialId || ''} onChange={(e) => pickMaterial(it.id, e.target.value)} style={inputStyle}>
                        <option value="">— เลือกจากคลัง —</option>
                        {materials.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} (เหลือ {m.quantityOnHand} {m.unit})
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      value={it.description}
                      onChange={(e) => setItems((l) => l.map((x) => (x.id === it.id ? { ...x, description: e.target.value } : x)))}
                      placeholder="ชื่อรายการพัสดุ"
                      style={inputStyle}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 70px', minWidth: 68 }}>
                      <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748B' }}>จำนวน</span>
                      <input
                        type="number"
                        min={1}
                        value={it.quantity}
                        onChange={(e) => setItems((l) => l.map((x) => (x.id === it.id ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x)))}
                        style={inputStyle}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 76px', minWidth: 72 }}>
                      <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748B' }}>หน่วย</span>
                      <input
                        value={it.unit}
                        onChange={(e) => setItems((l) => l.map((x) => (x.id === it.id ? { ...x, unit: e.target.value } : x)))}
                        placeholder="หน่วย"
                        style={inputStyle}
                      />
                    </label>
                    {kind === 'purchase_request' && (
                      <label style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 95px', minWidth: 88 }}>
                        <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#64748B' }}>ราคาประมาณ/หน่วย</span>
                        <input
                          type="number"
                          min={0}
                          value={it.estimatedPrice || 0}
                          onChange={(e) => setItems((l) => l.map((x) => (x.id === it.id ? { ...x, estimatedPrice: Math.max(0, Number(e.target.value) || 0) } : x)))}
                          placeholder="0"
                          style={inputStyle}
                        />
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => setItems((l) => (l.length > 1 ? l.filter((x) => x.id !== it.id) : l))}
                      style={{ ...miniBtn, justifyContent: 'center', height: 35, padding: '0 10px' }}
                      aria-label="ลบแถว"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={!canSubmit || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const pickedAsset = assets.find((a) => a.id === assetId);
                const now = new Date().toISOString();
                await onSave({
                  id: uid(),
                  reqNo,
                  kind,
                  requestDate: todayISO(),
                  requesterName: currentUser.name,
                  requesterPosition: 'ครู',
                  requesterEmail: currentUser.email.toLowerCase(),
                  department: department.trim(),
                  purpose: purpose.trim() || (kind === 'repair' ? 'แจ้งซ่อมครุภัณฑ์' : 'ใช้ปฏิบัติราชการ'),
                  urgency,
                  items: kind === 'repair' ? [] : items.filter((it) => it.description.trim()),
                  assetId: kind === 'repair' ? pickedAsset?.id : undefined,
                  assetCode: kind === 'repair' ? pickedAsset?.assetCode : undefined,
                  assetName: kind === 'repair' ? pickedAsset?.name : undefined,
                  damageDetail: kind === 'repair' ? damageDetail.trim() : undefined,
                  status: 'pending',
                  createdAt: now,
                  updatedAt: now,
                });
              } finally {
                setBusy(false);
              }
            }}
            style={{ ...btnPrimary, opacity: !canSubmit || busy ? 0.5 : 1 }}
          >
            <Save size={15} /> ส่งคำขอ
          </button>
        </div>
      </div>
    </div>
  );
}

const labelCol: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 };

function ApproveRequisitionModal({
  req,
  materials,
  onCancel,
  onApprove,
}: {
  req: SupplyRequisition;
  materials: Array<{ id: string; name: string; quantityOnHand: number; unit: string }>;
  onCancel: () => void;
  onApprove: (items: RequisitionItem[], note: string) => void;
}) {
  const [items, setItems] = useState<RequisitionItem[]>(() =>
    req.items.map((it) => ({ ...it, approvedQty: it.approvedQty ?? it.quantity })),
  );
  const [note, setNote] = useState(req.approverNote || '');

  const totalApproved = items.reduce((sum, it) => sum + (it.approvedQty ?? it.quantity), 0);
  const qtyByMat = new Map<string, number>();
  for (const it of items) {
    if (!it.materialId) continue;
    qtyByMat.set(it.materialId, (qtyByMat.get(it.materialId) ?? 0) + (it.approvedQty ?? it.quantity));
  }
  const overStockMessages: string[] = [];
  for (const [matId, sumQty] of qtyByMat.entries()) {
    const mat = materials.find((m) => m.id === matId);
    if (mat && sumQty > mat.quantityOnHand) {
      overStockMessages.push(`${mat.name} (อนุมัติรวม ${sumQty} > คงเหลือ ${mat.quantityOnHand} ${mat.unit})`);
    }
  }
  const hasError = totalApproved <= 0 || overStockMessages.length > 0;

  return (
    <div style={modalBackdrop} onMouseDown={onCancel}>
      <div style={{ ...modalBox, maxWidth: 620 }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="อนุมัติคำขอเบิกวัสดุ">
        <div style={modalHeader}>
          <div style={{ fontWeight: 900, fontSize: '1rem' }}>ขั้นที่ 2: อนุมัติคำขอเบิกวัสดุ ({req.reqNo})</div>
          <button type="button" onClick={onCancel} style={miniBtn} aria-label="ปิด">
            <X size={15} />
          </button>
        </div>
        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '8px 12px', fontSize: '0.82rem' }}>
            ผู้ขอเบิก: <b>{req.requesterName}</b> ({req.department || '—'}) · วัตถุประสงค์: {req.purpose}
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
            <thead>
              <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', fontSize: '0.75rem', color: '#475569', textAlign: 'left' }}>
                <th style={{ padding: '7px 8px' }}>รายการ</th>
                <th style={{ padding: '7px 8px', textAlign: 'right' }}>คงเหลือ</th>
                <th style={{ padding: '7px 8px', textAlign: 'right' }}>ขอเบิก</th>
                <th style={{ padding: '7px 8px', width: 110, textAlign: 'right' }}>จำนวนที่อนุมัติ</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const mat = materials.find((m) => m.id === it.materialId);
                const val = it.approvedQty ?? it.quantity;
                const rowOver = mat ? val > mat.quantityOnHand : false;
                return (
                  <tr key={it.id} style={{ borderBottom: '1px solid #F1F5F9', background: rowOver ? '#FEF2F2' : undefined }}>
                    <td style={{ padding: '7px 8px', fontWeight: 700 }}>{it.description}</td>
                    <td style={{ padding: '7px 8px', textAlign: 'right', color: '#475569' }}>
                      {mat ? `${mat.quantityOnHand} ${mat.unit}` : '—'}
                    </td>
                    <td style={{ padding: '7px 8px', textAlign: 'right' }}>
                      {it.quantity} {it.unit}
                    </td>
                    <td style={{ padding: '7px 8px' }}>
                      <input
                        type="number"
                        min={0}
                        max={mat ? mat.quantityOnHand : undefined}
                        value={val}
                        onChange={(e) =>
                          setItems((l) =>
                            l.map((x) => (x.id === it.id ? { ...x, approvedQty: Math.max(0, Number(e.target.value) || 0) } : x)),
                          )
                        }
                        style={{ ...inputStyle, textAlign: 'right', fontWeight: 800, borderColor: rowOver ? '#DC2626' : '#CBD5E1' }}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {totalApproved <= 0 && (
            <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', borderRadius: 8, padding: '8px 12px', fontSize: '0.8rem', fontWeight: 700 }}>
              ยอดอนุมัติรวมต้องมากกว่า 0 หากต้องการไม่อนุมัติให้ใช้ปุ่ม “ไม่อนุมัติ / ส่งกลับ” แทน
            </div>
          )}
          {overStockMessages.length > 0 && (
            <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', borderRadius: 8, padding: '8px 12px', fontSize: '0.8rem', fontWeight: 700 }}>
              จำนวนที่อนุมัติเกินยอดคงเหลือในคลัง: {overStockMessages.join(', ')}
            </div>
          )}
          <label style={labelCol}>
            <span style={labelTxt}>หมายเหตุผู้อนุมัติ</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} style={inputStyle} placeholder="เช่น อนุมัติตามจำนวนที่มีในคลัง" />
          </label>
        </div>
        <div style={modalFooter}>
          <button type="button" onClick={onCancel} style={btnSecondary}>
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={hasError}
            onClick={() => onApprove(items, note)}
            style={{ ...btnPrimary, background: '#1D4ED8', opacity: hasError ? 0.5 : 1 }}
          >
            <CheckCircle2 size={15} /> ยืนยันอนุมัติ (พร้อมส่งมอบขั้น 3)
          </button>
        </div>
      </div>
    </div>
  );
}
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

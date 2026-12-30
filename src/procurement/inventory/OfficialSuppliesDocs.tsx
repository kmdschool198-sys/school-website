// ============================================================================
// ตัวเรนเดอร์แบบฟอร์มราชการพัสดุครบชุด 21 รายการ (A4 + Word .docx)
// แยก 3 หมวด: วัสดุ (6) · ครุภัณฑ์ (7) · ตรวจสอบพัสดุประจำปี (8)
// ตามมาตรฐานสกิลเอกสารราชการโรงเรียน (TH Sarabun New 16pt, ขอบซ้าย 3 ซม. ขวา 2 ซม.)
// ============================================================================

import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { DIRECTOR_NAME, DIRECTOR_POSITION, SCHOOL_ADDRESS, SCHOOL_NAME } from '../../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock } from '../../components/print/Official';
import { officialTd, officialTdLeft, officialTh } from '../../components/print/officialStyles';
import { monthLabel } from '../../utils/csvReport';
import type { SchoolConfig } from '../types/procurement.ts';
import { formatMoney, formatThaiDate, formatThaiDateShort } from '../utils/thaiFormatters.ts';
import {
  buildAssetQrPayload,
  buildFiscalYearRolloverSnapshots,
  calculateAssetDepreciation,
  computeMaterialFiscalSummary,
  fiscalYearOfDate,
  summarizeAudit,
} from './inventoryUtils.ts';
import {
  ASSET_CATEGORY_MAP,
  ASSET_STATUS_LABEL,
  AUDIT_CONDITION_LABEL,
  REPAIR_STATUS_LABEL,
  REQUISITION_STATUS_LABEL,
  STOCK_TX_LABEL,
  type AnnualAudit,
  type AssetBorrowRecord,
  type InventoryAsset,
  type InventoryMaterial,
  type StockLog,
  type SupplyRequisition,
} from './types.ts';
import type { InventoryStore } from './useInventoryStore.ts';
import { SUPPLIES_FORMS, type SuppliesFormId } from './suppliesFormsMeta.ts';

export interface OfficialSuppliesDocProps {
  formId: SuppliesFormId;
  docElementId?: string;
  fiscalYear: string;
  store: InventoryStore;
  config: SchoolConfig;
  selectedMaterialId?: string;
  selectedAssetId?: string;
  selectedReqId?: string;
  selectedBorrowId?: string;
  selectedMonthKey?: string;
  auditOverride?: AnnualAudit;
}

function MemoGarudaHead({
  docPrefix,
  memoNo,
  dateStr,
  subject,
  schoolName,
  affiliationShort,
}: {
  docPrefix: string;
  memoNo?: string;
  dateStr?: string;
  subject: string;
  schoolName: string;
  affiliationShort: string;
}) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', position: 'relative', minHeight: '1.6cm' }}>
        <img
          src={`${import.meta.env.BASE_URL}images/garuda.png`}
          alt="ตราครุฑ"
          style={{ width: '1.4cm', height: '1.5cm', objectFit: 'contain', position: 'absolute', left: 0, top: 0 }}
        />
        <div style={{ width: '100%', textAlign: 'center', fontSize: '24pt', fontWeight: 700, lineHeight: '1.6cm' }}>
          บันทึกข้อความ
        </div>
      </div>
      <div style={{ fontSize: '15.5pt', lineHeight: 1.35, marginTop: 4 }}>
        <div>
          <strong>ส่วนราชการ</strong> {schoolName} {affiliationShort}
        </div>
        <div className="official-memo-ref-row" style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
          <span>
            <strong>ที่</strong> {docPrefix}/{memoNo || '........................'}
          </span>
          {' '}
          <span>
            <strong>วันที่</strong> {formatThaiDate(dateStr || '') || '......................................................'}
          </span>
        </div>
        <div>
          <strong>เรื่อง</strong> {subject}
        </div>
      </div>
      <hr style={{ border: 0, borderTop: '1px solid #000', margin: '4pt 0 8pt' }} />
    </div>
  );
}

export default function OfficialSuppliesDoc({
  formId,
  docElementId = 'supplies-official-preview-doc',
  fiscalYear,
  store,
  config,
  selectedMaterialId,
  selectedAssetId,
  selectedReqId,
  selectedBorrowId,
  selectedMonthKey,
  auditOverride,
}: OfficialSuppliesDocProps) {
  const meta = SUPPLIES_FORMS.find((f) => f.id === formId) ?? SUPPLIES_FORMS[0];
  const schoolName = config.schoolName || SCHOOL_NAME;
  const affilShort = config.affiliationShort || 'สพป.กำแพงเพชร เขต 2';
  const directorName = config.director.name || DIRECTOR_NAME;
  const directorPos = config.director.position || DIRECTOR_POSITION;
  const docPrefix = config.docPrefix || 'ศธ.04024.137';

  const activeMaterials = useMemo(() => store.materials.filter((m) => !m.archived), [store.materials]);
  const activeAssets = useMemo(() => store.assets.filter((a) => a.status !== 'disposed'), [store.assets]);

  const material: InventoryMaterial | undefined =
    activeMaterials.find((m) => m.id === selectedMaterialId) ?? activeMaterials[0];
  const asset: InventoryAsset | undefined =
    store.assets.find((a) => a.id === selectedAssetId) ?? activeAssets[0];
  const requisition: SupplyRequisition | undefined =
    store.requisitions.find((r) => r.id === selectedReqId) ?? store.requisitions[0];
  const borrow: AssetBorrowRecord | undefined =
    store.borrows.find((b) => b.id === selectedBorrowId) ?? store.borrows[0];
  const audit: AnnualAudit = useMemo(() => {
    if (auditOverride) return auditOverride;
    const found = store.audits.find((a) => a.fiscalYear === fiscalYear || a.id === `audit_${fiscalYear}`);
    if (found) return found;
    return {
      id: `audit_${fiscalYear}`,
      fiscalYear,
      auditDate: '',
      orderNo: '',
      orderDate: '',
      committee: [
        { name: config.generalAdminHead.name || '', position: config.generalAdminHead.position || 'ครู', role: 'ประธานกรรมการ' },
        { name: config.planHead.name || '', position: config.planHead.position || 'ครู', role: 'กรรมการ' },
        { name: '', position: 'ครู', role: 'กรรมการและเลขานุการ' },
      ],
      assetChecks: {},
      materialChecks: {},
      summaryNote: '',
      status: 'in_progress',
      updatedAt: '',
    };
  }, [auditOverride, store.audits, fiscalYear, config]);

  // QR codes for asset_labels
  const [qrMap, setQrMap] = useState<Record<string, string>>({});
  useEffect(() => {
    if (formId !== 'asset_labels') return;
    let alive = true;
    (async () => {
      const next: Record<string, string> = {};
      for (const a of activeAssets) {
        try {
          next[a.id] = await QRCode.toDataURL(buildAssetQrPayload(a, schoolName), { width: 130, margin: 1 });
        } catch {
          // ignore
        }
      }
      if (alive) setQrMap(next);
    })();
    return () => {
      alive = false;
    };
  }, [formId, activeAssets, schoolName]);

  const auditStats = useMemo(
    () => summarizeAudit(store.assets, store.materials, audit, store.stockLogs, fiscalYear),
    [store.assets, store.materials, audit, store.stockLogs, fiscalYear],
  );
  const receiveLogs: StockLog[] = useMemo(
    () =>
      store.stockLogs
        .filter((l) => l.type === 'receive' && (l.fiscalYear || fiscalYearOfDate(l.date)) === fiscalYear)
        .slice(0, 50),
    [store.stockLogs, fiscalYear],
  );
  const monthKey = selectedMonthKey || new Date().toISOString().slice(0, 7);
  const monthlyDoc = useMemo(
    () => store.monthlyCounts.find((c) => c.monthKey === monthKey && c.fiscalYear === fiscalYear),
    [store.monthlyCounts, monthKey, fiscalYear],
  );

  const committeeSigners = audit.committee.map((c) => ({
    role: c.role,
    name: c.name,
    position: c.role,
  }));

  return (
    <OfficialDocument id={docElementId} landscape={meta.landscape}>
      {/* 1. บัญชีวัสดุรายตัว */}
      {formId === 'stock_card' && (
        <>
          <OfficialHeader
            title="บัญชีวัสดุ (ทะเบียนคุมรับ - จ่าย - คงเหลือ)"
            lines={
              material
                ? [
                    `ปีงบประมาณ พ.ศ. ${fiscalYear} · ประเภท: ${material.category} · ชื่อหรือชนิดวัสดุ: ${material.name}${material.spec ? ` (${material.spec})` : ''} (รหัส ${material.code})`,
                    `หน่วยนับ: ${material.unit} · ที่เก็บ: ${material.location || '-'} · จำนวนขั้นต่ำ: ${material.minStock} · สูงสุด: ${material.maxStock || '-'}`,
                  ]
                : [`ปีงบประมาณ พ.ศ. ${fiscalYear}`]
            }
          />
          {material ? (
            (() => {
              const s = computeMaterialFiscalSummary(material, store.stockLogs, fiscalYear);
              return (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5pt', marginTop: 6 }}>
                  <thead>
                    <tr>
                      <th rowSpan={2} style={{ ...officialTh, width: '10%' }}>วัน/เดือน/ปี</th>
                      <th rowSpan={2} style={{ ...officialTh, width: '24%' }}>รับจาก / จ่ายให้</th>
                      <th rowSpan={2} style={{ ...officialTh, width: '11%' }}>เลขที่เอกสาร</th>
                      <th rowSpan={2} style={{ ...officialTh, width: '9%' }}>ราคา/หน่วย</th>
                      <th colSpan={3} style={officialTh}>จำนวน ({material.unit})</th>
                      <th rowSpan={2} style={{ ...officialTh, width: '12%' }}>มูลค่าคงเหลือ</th>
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
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(material.unitPrice)}</td>
                      <td style={officialTd}></td>
                      <td style={officialTd}></td>
                      <td style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{s.openingQty}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(s.openingQty * material.unitPrice)}</td>
                      <td style={officialTdLeft}>ยอดยกมา</td>
                    </tr>
                    {s.logs.map((l) => (
                      <tr key={l.id}>
                        <td style={officialTd}>{formatThaiDateShort(l.date) || l.date}</td>
                        <td style={officialTdLeft}>{l.referenceText || (l.type === 'adjust' ? 'ปรับยอดตรวจนับ' : STOCK_TX_LABEL[l.type])}</td>
                        <td style={officialTd}>{l.docNo || '-'}</td>
                        <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(l.unitPrice)}</td>
                        <td style={{ ...officialTd, textAlign: 'right' }}>{l.type === 'receive' ? l.quantity : ''}</td>
                        <td style={{ ...officialTd, textAlign: 'right' }}>{l.type === 'issue' ? l.quantity : ''}</td>
                        <td style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{l.balanceAfter}</td>
                        <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(l.valueAfterComputed)}</td>
                        <td style={officialTdLeft}>{l.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              );
            })()
          ) : (
            <p style={{ textAlign: 'center', padding: 16 }}>ยังไม่มีรายการวัสดุคงคลัง</p>
          )}
          <SignatureBlock
            signers={[
              { role: 'เจ้าหน้าที่พัสดุ', name: config.officer.name, position: config.officer.position },
              { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position },
              { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos },
            ]}
          />
        </>
      )}

      {/* 2. ทะเบียนสรุปวัสดุคงคลัง */}
      {formId === 'stock_summary' && (
        <>
          <OfficialHeader
            title={`ทะเบียนสรุปบัญชีวัสดุคงคลัง ปีงบประมาณ พ.ศ. ${fiscalYear}`}
            lines={[`จำนวน ${activeMaterials.length} รายการ`]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt', marginTop: 6 }}>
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
              {activeMaterials.map((m, i) => {
                const s = computeMaterialFiscalSummary(m, store.stockLogs, fiscalYear);
                return (
                  <tr key={m.id}>
                    <td style={officialTd}>{i + 1}</td>
                    <td style={officialTd}>{m.code}</td>
                    <td style={officialTdLeft}>{m.name}{m.spec ? ` (${m.spec})` : ''}</td>
                    <td style={officialTdLeft}>{m.category}</td>
                    <td style={{ ...officialTd, textAlign: 'right' }}>{s.openingQty}</td>
                    <td style={{ ...officialTd, textAlign: 'right' }}>{s.receivedQty}</td>
                    <td style={{ ...officialTd, textAlign: 'right' }}>{s.issuedQty}</td>
                    <td style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{s.closingQty} {m.unit}</td>
                    <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(m.unitPrice)}</td>
                    <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(s.closingValue)}</td>
                  </tr>
                );
              })}
              <tr>
                <td colSpan={9} className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                  รวมมูลค่าวัสดุคงเหลือทั้งสิ้น (บาท)
                </td>
                <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                  {formatMoney(activeMaterials.reduce((sum, m) => sum + computeMaterialFiscalSummary(m, store.stockLogs, fiscalYear).closingValue, 0))}
                </td>
              </tr>
            </tbody>
          </table>
          <SignatureBlock
            signers={[
              { role: 'เจ้าหน้าที่พัสดุ', name: config.officer.name, position: config.officer.position },
              { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position },
              { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos },
            ]}
          />
        </>
      )}

      {/* 3. ใบเบิกพัสดุ */}
      {formId === 'requisition_form' && (
        <>
          <OfficialHeader
            title="ใบเบิกพัสดุ"
            lines={[
              `เลขที่ ${requisition?.reqNo || '............................'} · วันที่ ${formatThaiDate(requisition?.requestDate || '') || '................................................'}`,
            ]}
          />
          <div style={{ marginTop: 8, fontSize: '15.5pt', lineHeight: 1.45 }}>
            <div><strong>เรียน</strong> ผู้อำนวยการ{schoolName} (ผ่านเจ้าหน้าที่พัสดุ)</div>
            <div style={{ textIndent: '2cm', marginTop: 4 }}>
              ข้าพเจ้า <strong>{requisition?.requesterName || '..............................................'}</strong>{' '}
              กลุ่มงาน/ห้องเรียน {requisition?.department || '................................'} ขอเบิกพัสดุเพื่อใช้ในงาน/กิจกรรม{' '}
              <strong>{requisition?.purpose || '................................................................'}</strong> ดังรายการต่อไปนี้
            </div>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14.5pt', marginTop: 8 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '8%' }}>ลำดับ</th>
                <th style={{ ...officialTh, width: '46%' }}>รายการพัสดุ</th>
                <th style={{ ...officialTh, width: '14%' }}>จำนวนขอเบิก</th>
                <th style={{ ...officialTh, width: '12%' }}>หน่วย</th>
                <th style={{ ...officialTh, width: '20%' }}>จำนวนที่จ่ายจริง / หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              {(requisition?.items?.length ? requisition.items : [{ id: 'empty', description: '', quantity: 0, unit: '' }]).map((it, idx) => (
                <tr key={it.id}>
                  <td style={officialTd}>{idx + 1}</td>
                  <td style={officialTdLeft}>{it.description || '\u00A0'}</td>
                  <td style={officialTd}>{it.quantity || ''}</td>
                  <td style={officialTd}>{it.unit || ''}</td>
                  <td style={officialTd}>
                    {requisition?.status === 'issued' ? `${it.approvedQty ?? it.quantity} ${it.unit}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: 10, fontSize: '15pt' }}>
            สถานะคำขอ: {requisition ? REQUISITION_STATUS_LABEL[requisition.status] : 'แบบฟอร์มเปล่าสำหรับกรอก'}
            {requisition?.deliveryDocNo ? ` · เลขที่เอกสารจ่าย ${requisition.deliveryDocNo}` : ''}
          </div>
          <SignatureBlock
            columns={2}
            signers={[
              { role: 'ผู้ขอเบิก / ผู้รับของ', name: requisition?.requesterName || '', position: requisition?.requesterPosition || 'ครู' },
              { role: 'เจ้าหน้าที่พัสดุ / ผู้จ่าย', name: config.officer.name, position: config.officer.position },
              { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position, approvalLine: '☐ เห็นควรอนุมัติ' },
              { role: 'ผู้อนุมัติ', name: directorName, position: directorPos, approvalLine: '☐ อนุมัติ   ☐ ไม่อนุมัติ' },
            ]}
          />
        </>
      )}

      {/* 4. หลักฐานรับวัสดุเข้าคลัง */}
      {formId === 'receive_receipt' && (
        <>
          <OfficialHeader
            title="ใบรับวัสดุเข้าคลัง (หลักฐานการรับพัสดุ)"
            lines={[`ปีงบประมาณ พ.ศ. ${fiscalYear} · รวม ${receiveLogs.length} รายการล่าสุด`]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14pt', marginTop: 8 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '7%' }}>ที่</th>
                <th style={{ ...officialTh, width: '13%' }}>วันที่รับ</th>
                <th style={{ ...officialTh, width: '13%' }}>เลขที่เอกสาร</th>
                <th style={{ ...officialTh, width: '31%' }}>รายการวัสดุ / รับจาก</th>
                <th style={{ ...officialTh, width: '12%' }}>จำนวน</th>
                <th style={{ ...officialTh, width: '11%' }}>ราคา/หน่วย</th>
                <th style={{ ...officialTh, width: '13%' }}>จำนวนเงิน</th>
              </tr>
            </thead>
            <tbody>
              {receiveLogs.map((l, idx) => (
                <tr key={l.id}>
                  <td style={officialTd}>{idx + 1}</td>
                  <td style={officialTd}>{formatThaiDateShort(l.date) || l.date}</td>
                  <td style={officialTd}>{l.docNo || '-'}</td>
                  <td style={officialTdLeft}>
                    <div style={{ fontWeight: 700 }}>{l.materialCode} — {l.materialName}</div>
                    <div style={{ fontSize: '12.5pt' }}>รับจาก: {l.referenceText || '-'}</div>
                  </td>
                  <td style={officialTd}>{l.quantity} {l.unit}</td>
                  <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(l.unitPrice)}</td>
                  <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(l.totalPrice)}</td>
                </tr>
              ))}
              {receiveLogs.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ ...officialTd, padding: 14 }}>ยังไม่มีประวัติการรับวัสดุเข้าคลัง</td>
                </tr>
              )}
              <tr>
                <td colSpan={6} className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                  รวมมูลค่าการรับวัสดุเข้าคลังทั้งสิ้น (บาท)
                </td>
                <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                  {formatMoney(receiveLogs.reduce((s, l) => s + l.totalPrice, 0))}
                </td>
              </tr>
            </tbody>
          </table>
          <SignatureBlock
            columns={2}
            signers={[
              { role: 'ผู้ส่งมอบ / เจ้าหน้าที่ผู้รับเข้า', name: config.officer.name, position: config.officer.position },
              { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position },
            ]}
          />
        </>
      )}

      {/* 5. รายงานตรวจนับวัสดุรายเดือน */}
      {formId === 'monthly_count' && (
        <>
          <OfficialHeader
            title={`รายงานผลการตรวจนับวัสดุคงคลังประจำเดือน ${monthLabel(monthlyDoc?.monthKey || monthKey)}`}
            lines={[
              `ปีงบประมาณ พ.ศ. ${fiscalYear} · วันที่ตรวจนับ ${formatThaiDate(monthlyDoc?.countDate || '') || '.......................................'} · ผู้ตรวจนับ ${monthlyDoc?.counterName || config.officer.name}`,
            ]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5pt', marginTop: 8 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '5%' }}>ที่</th>
                <th style={{ ...officialTh, width: '11%' }}>รหัสวัสดุ</th>
                <th style={{ ...officialTh, width: '30%' }}>ชื่อรายการวัสดุ</th>
                <th style={{ ...officialTh, width: '12%' }}>ตามบัญชี</th>
                <th style={{ ...officialTh, width: '12%' }}>นับได้จริง</th>
                <th style={{ ...officialTh, width: '12%' }}>ผลต่าง</th>
                <th style={{ ...officialTh, width: '18%' }}>สาเหตุ / หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              {activeMaterials.map((m, idx) => {
                const e = monthlyDoc?.items?.[m.id];
                return (
                  <tr key={m.id}>
                    <td style={officialTd}>{idx + 1}</td>
                    <td style={officialTd}>{m.code}</td>
                    <td style={officialTdLeft}>{m.name}</td>
                    <td style={officialTd}>{e ? e.bookQty : m.quantityOnHand} {m.unit}</td>
                    <td style={officialTd}>{e ? `${e.actualQty} ${m.unit}` : '..................'}</td>
                    <td style={officialTd}>{e ? (e.diff === 0 ? 'ตรงกัน' : e.diff > 0 ? `+${e.diff}` : String(e.diff)) : '........'}</td>
                    <td style={officialTdLeft}>{e?.note || ''}</td>
                  </tr>
                );
              })}
              {activeMaterials.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ ...officialTd, padding: 14 }}>ยังไม่มีรายการวัสดุคงคลัง</td>
                </tr>
              )}
            </tbody>
          </table>
          <SignatureBlock
            signers={[
              { role: 'ผู้ตรวจนับวัสดุ', name: monthlyDoc?.counterName || config.officer.name, position: config.officer.position },
              { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position },
              { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos, approvalLine: '☐ ทราบ' },
            ]}
          />
        </>
      )}

      {/* 6. รายงานปิดปีงบประมาณและยกยอด */}
      {formId === 'fy_rollover' && (
        (() => {
          const nextFY = String((Number.parseInt(fiscalYear, 10) || 2570) + 1);
          const { snapshots, totalCarriedValue } = buildFiscalYearRolloverSnapshots(activeMaterials, store.stockLogs, fiscalYear);
          return (
            <>
              <OfficialHeader
                title={`รายงานปิดบัญชีวัสดุประจำปีงบประมาณ พ.ศ. ${fiscalYear} และยกยอดไปปี พ.ศ. ${nextFY}`}
                lines={[`จำนวน ${snapshots.length} รายการ · มูลค่าคงเหลือยกยอดรวม ${formatMoney(totalCarriedValue)} บาท`]}
              />
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt', marginTop: 8 }}>
                <thead>
                  <tr>
                    <th style={{ ...officialTh, width: '5%' }}>ที่</th>
                    <th style={{ ...officialTh, width: '10%' }}>รหัส</th>
                    <th style={{ ...officialTh, width: '29%' }}>ชื่อรายการวัสดุ</th>
                    <th style={{ ...officialTh, width: '9%' }}>ยกมา {fiscalYear}</th>
                    <th style={{ ...officialTh, width: '9%' }}>รับเข้า</th>
                    <th style={{ ...officialTh, width: '9%' }}>จ่ายออก</th>
                    <th style={{ ...officialTh, width: '10%' }}>ยกไป {nextFY}</th>
                    <th style={{ ...officialTh, width: '9%' }}>ราคา/หน่วย</th>
                    <th style={{ ...officialTh, width: '10%' }}>มูลค่ายกยอด</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshots.map((s, i) => (
                    <tr key={s.materialId}>
                      <td style={officialTd}>{i + 1}</td>
                      <td style={officialTd}>{s.code}</td>
                      <td style={officialTdLeft}>{s.name}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{s.openingQty}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{s.receivedQty}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{s.issuedQty}</td>
                      <td style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{s.closingQty} {s.unit}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(s.unitPrice)}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(s.closingValue)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={8} className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                      รวมมูลค่าวัสดุคงเหลือยกยอดไปปีงบประมาณ {nextFY} (บาท)
                    </td>
                    <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                      {formatMoney(totalCarriedValue)}
                    </td>
                  </tr>
                </tbody>
              </table>
              <SignatureBlock
                signers={[
                  { role: 'เจ้าหน้าที่พัสดุ', name: config.officer.name, position: config.officer.position },
                  { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position },
                  { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos, approvalLine: '☐ ทราบ   ☐ อนุมัติยกยอด' },
                ]}
              />
            </>
          );
        })()
      )}

      {/* 7. ทะเบียนคุมทรัพย์สิน (รวม) */}
      {formId === 'asset_register' && (
        <>
          <OfficialHeader
            title="ทะเบียนคุมทรัพย์สิน (ครุภัณฑ์ทั้งโรงเรียน)"
            lines={[
              `ประจำปีงบประมาณ พ.ศ. ${fiscalYear} · รวม ${activeAssets.length} รายการ · มูลค่าทุนรวม ${formatMoney(
                activeAssets.reduce((s, a) => s + a.quantity * a.unitPrice, 0),
              )} บาท`,
            ]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5pt', lineHeight: 1.2, marginTop: 6 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '4%' }}>ที่</th>
                <th style={{ ...officialTh, width: '14%' }}>เลขทะเบียนครุภัณฑ์</th>
                <th style={{ ...officialTh, width: '25%' }}>รายการ / ยี่ห้อ / รุ่น</th>
                <th style={{ ...officialTh, width: '9%' }}>วันที่ได้มา</th>
                <th style={{ ...officialTh, width: '6%' }}>จำนวน</th>
                <th style={{ ...officialTh, width: '10%' }}>ราคา/หน่วย</th>
                <th style={{ ...officialTh, width: '10%' }}>สถานที่ตั้ง</th>
                <th style={{ ...officialTh, width: '11%' }}>ผู้รับผิดชอบ</th>
                <th style={{ ...officialTh, width: '11%' }}>สภาพ</th>
              </tr>
            </thead>
            <tbody>
              {activeAssets.map((a, idx) => (
                <tr key={a.id}>
                  <td style={officialTd}>{idx + 1}</td>
                  <td style={{ ...officialTd, fontSize: '12pt' }}>{a.assetCode}</td>
                  <td style={officialTdLeft}>
                    <div style={{ fontWeight: 700 }}>{a.name}</div>
                    {a.brandModel && <div style={{ fontSize: '11.5pt' }}>{a.brandModel}</div>}
                  </td>
                  <td style={officialTd}>{formatThaiDateShort(a.acquiredDate) || '-'}</td>
                  <td style={officialTd}>{a.quantity} {a.unit}</td>
                  <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(a.unitPrice)}</td>
                  <td style={officialTdLeft}>{a.location || '-'}</td>
                  <td style={officialTdLeft}>{a.custodianName || '-'}</td>
                  <td style={officialTdLeft}>{ASSET_STATUS_LABEL[a.status]}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={5} className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                  รวมมูลค่าครุภัณฑ์ทั้งสิ้น
                </td>
                <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                  {formatMoney(activeAssets.reduce((s, a) => s + a.quantity * a.unitPrice, 0))}
                </td>
                <td colSpan={3} className="shade" style={officialTdLeft}>บาท</td>
              </tr>
            </tbody>
          </table>
          <SignatureBlock
            signers={[
              { role: 'เจ้าหน้าที่พัสดุ', name: config.officer.name, position: config.officer.position },
              { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position },
              { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos },
            ]}
          />
        </>
      )}

      {/* 8. ทะเบียนคุมทรัพย์สินรายตัว */}
      {formId === 'asset_card' && (
        (() => {
          const dep = asset ? calculateAssetDepreciation(asset, fiscalYear) : null;
          const repList = asset ? store.repairs.filter((r) => r.assetId === asset.id) : [];
          return (
            <>
              <OfficialHeader
                title="ทะเบียนคุมทรัพย์สิน (รายตัว)"
                lines={[
                  `ประเภท: ${asset ? ASSET_CATEGORY_MAP[asset.categoryCode] : '-'} · รหัสทะเบียน: ${asset?.assetCode || '-'} · GFMIS: ${asset?.gfmisCode || '-'}`,
                  `ชื่อทรัพย์สิน: ${asset?.name || '-'} · ยี่ห้อ/รุ่น: ${asset?.brandModel || '-'} · S/N: ${asset?.serialNo || '-'}`,
                ]}
              />
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt', marginTop: 6 }}>
                <thead>
                  <tr>
                    <th style={{ ...officialTh, width: '11%' }}>วัน/เดือน/ปี</th>
                    <th style={{ ...officialTh, width: '12%' }}>ที่เอกสาร</th>
                    <th style={{ ...officialTh, width: '24%' }}>รายการ / สถานที่ / ผู้ดูแล</th>
                    <th style={{ ...officialTh, width: '7%' }}>จำนวน</th>
                    <th style={{ ...officialTh, width: '10%' }}>ราคาทุน</th>
                    <th style={{ ...officialTh, width: '9%' }}>อายุ (ปี)</th>
                    <th style={{ ...officialTh, width: '9%' }}>ค่าเสื่อมปีนี้</th>
                    <th style={{ ...officialTh, width: '9%' }}>ค่าเสื่อมสะสม</th>
                    <th style={{ ...officialTh, width: '9%' }}>มูลค่าสุทธิ</th>
                  </tr>
                </thead>
                <tbody>
                  {asset && dep ? (
                    <tr>
                      <td style={officialTd}>{formatThaiDateShort(asset.acquiredDate) || '-'}</td>
                      <td style={officialTd}>{asset.docRef || '-'}</td>
                      <td style={officialTdLeft}>
                        {asset.name} (ห้อง: {asset.location || '-'} · ผู้ดูแล: {asset.custodianName || '-'})
                      </td>
                      <td style={officialTd}>{asset.quantity} {asset.unit}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(dep.cost)}</td>
                      <td style={officialTd}>{dep.usefulLifeYears}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(dep.yearlyDepreciation)}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(dep.accumulatedDepreciation)}</td>
                      <td style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{formatMoney(dep.netBookValue)}</td>
                    </tr>
                  ) : (
                    <tr>
                      <td colSpan={9} style={{ ...officialTd, padding: 12 }}>ยังไม่มีรายการครุภัณฑ์ในทะเบียน</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <div className="official-section-title">ประวัติการซ่อมบำรุงรักษาทรัพย์สิน</div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt' }}>
                <thead>
                  <tr>
                    <th style={{ ...officialTh, width: '8%' }}>ครั้งที่</th>
                    <th style={{ ...officialTh, width: '14%' }}>วัน/เดือน/ปี</th>
                    <th style={{ ...officialTh, width: '44%' }}>รายการซ่อมบำรุง / ร้านซ่อม</th>
                    <th style={{ ...officialTh, width: '16%' }}>จำนวนเงิน (บาท)</th>
                    <th style={{ ...officialTh, width: '18%' }}>หมายเหตุ</th>
                  </tr>
                </thead>
                <tbody>
                  {repList.map((r, i) => (
                    <tr key={r.id}>
                      <td style={officialTd}>{i + 1}</td>
                      <td style={officialTd}>{formatThaiDateShort(r.reportDate)}</td>
                      <td style={officialTdLeft}>{r.symptom}{r.vendorName ? ` (${r.vendorName})` : ''}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(r.cost || 0)}</td>
                      <td style={officialTdLeft}>{REPAIR_STATUS_LABEL[r.status]}</td>
                    </tr>
                  ))}
                  {repList.length === 0 && (
                    <tr>
                      <td colSpan={5} style={{ ...officialTd, padding: 10 }}>ยังไม่มีประวัติการซ่อมบำรุง</td>
                    </tr>
                  )}
                </tbody>
              </table>
              <SignatureBlock
                signers={[
                  { role: 'เจ้าหน้าที่พัสดุ', name: config.officer.name, position: config.officer.position },
                  { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position },
                  { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos },
                ]}
              />
            </>
          );
        })()
      )}

      {/* 9. ป้ายรหัส & QR ติดครุภัณฑ์ */}
      {formId === 'asset_labels' && (
        activeAssets.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '48px 16px', fontSize: '16pt', color: '#475569' }}>
            ยังไม่มีครุภัณฑ์สำหรับพิมพ์สติ๊กเกอร์ QR
          </div>
        ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '5mm' }}>
          {activeAssets.map((a) => (
            <div
              key={a.id}
              className="official-avoid-break"
              style={{ border: '1.5px solid #000', borderRadius: 4, padding: '3.5mm 4mm', display: 'flex', flexDirection: 'column', gap: 3 }}
            >
              <div style={{ fontSize: '12pt', fontWeight: 700, textAlign: 'center', borderBottom: '1px solid #000', paddingBottom: 2 }}>
                ทรัพย์สินราชการ · {schoolName}
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 2 }}>
                {qrMap[a.id] ? (
                  <img src={qrMap[a.id]} alt={a.assetCode} style={{ width: '18mm', height: '18mm', flexShrink: 0 }} />
                ) : (
                  <div style={{ width: '18mm', height: '18mm', border: '1px dashed #999', flexShrink: 0 }} />
                )}
                <div style={{ minWidth: 0, flex: 1, fontSize: '11.5pt', lineHeight: 1.25 }}>
                  <div style={{ fontWeight: 700, fontSize: '12.5pt', whiteSpace: 'nowrap' }}>{a.assetCode}</div>
                  <div style={{ fontWeight: 700 }}>{a.name}</div>
                  <div>ได้มา: {formatThaiDateShort(a.acquiredDate) || '-'} · ราคา {formatMoney(a.unitPrice)} บ.</div>
                  <div>สถานที่: {a.location || '-'} · {a.custodianName || '-'}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
        )
      )}

      {/* 10. ใบยืมพัสดุ / ครุภัณฑ์ */}
      {formId === 'borrow_form' && (
        <>
          <OfficialHeader
            title="ใบยืมพัสดุ / ครุภัณฑ์"
            lines={[`เลขที่ ${borrow?.borrowNo || '......................'} · วันที่ ${formatThaiDate(borrow?.borrowDate || '') || '........................................'}`]}
          />
          <div style={{ marginTop: 8, fontSize: '15.5pt', lineHeight: 1.5 }}>
            <div><strong>เรียน</strong> ผู้อำนวยการ{schoolName}</div>
            <div style={{ textIndent: '2cm', marginTop: 4 }}>
              ข้าพเจ้า <strong>{borrow?.borrowerName || '..............................................'}</strong> ตำแหน่ง {borrow?.borrowerPosition || 'ครู'}{' '}
              กลุ่มงาน/ห้องเรียน {borrow?.department || '...........................'} มีความประสงค์ขอยืมครุภัณฑ์ของทางราชการ เพื่อใช้ในงาน/กิจกรรม{' '}
              <strong>{borrow?.purpose || '................................................................'}</strong> ตั้งแต่วันที่{' '}
              {formatThaiDate(borrow?.borrowDate || '') || '...............................'} กำหนดส่งคืนภายในวันที่{' '}
              {formatThaiDate(borrow?.dueDate || '') || '...............................'} ดังรายการต่อไปนี้
            </div>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '15pt', marginTop: 10 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '8%' }}>ลำดับ</th>
                <th style={{ ...officialTh, width: '24%' }}>เลขทะเบียนครุภัณฑ์</th>
                <th style={{ ...officialTh, width: '44%' }}>ชื่อรายการครุภัณฑ์</th>
                <th style={{ ...officialTh, width: '10%' }}>จำนวน</th>
                <th style={{ ...officialTh, width: '14%' }}>หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={officialTd}>1</td>
                <td style={officialTd}>{borrow?.assetCode || '\u00A0'}</td>
                <td style={officialTdLeft}>{borrow?.assetName || '\u00A0'}</td>
                <td style={officialTd}>{borrow ? '1 รายการ' : ''}</td>
                <td style={officialTdLeft}>{borrow?.notes || ''}</td>
              </tr>
            </tbody>
          </table>
          <div style={{ marginTop: 10, fontSize: '15pt', textIndent: '2cm' }}>
            ข้าพเจ้าขอรับรองว่าจะดูแลรักษาพัสดุที่ยืมให้อยู่ในสภาพเรียบร้อย และส่งคืนตามกำหนดเวลา หากชำรุดเสียหายหรือสูญหาย ยินดีรับผิดชอบตามระเบียบของทางราชการ
          </div>
          <SignatureBlock
            columns={2}
            signers={[
              { role: 'ผู้ขอยืม', name: borrow?.borrowerName || '', position: borrow?.borrowerPosition || 'ครู' },
              { role: 'เจ้าหน้าที่พัสดุ / ผู้ให้ยืม', name: config.officer.name, position: config.officer.position },
              { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position, approvalLine: '☐ เห็นควรอนุญาต' },
              { role: 'ผู้อนุญาต', name: directorName, position: directorPos, approvalLine: '☐ อนุญาต   ☐ ไม่อนุญาต' },
            ]}
          />
        </>
      )}

      {/* 11. ใบส่งมอบและรับคืนครุภัณฑ์ */}
      {formId === 'handover_form' && (
        <>
          <OfficialHeader
            title="บันทึกการส่งมอบและรับคืนครุภัณฑ์"
            lines={[`อ้างอิงใบยืมเลขที่ ${borrow?.borrowNo || '......................'} · ${schoolName}`]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '15pt', marginTop: 10 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '26%', whiteSpace: 'nowrap' }}>เลขทะเบียนครุภัณฑ์</th>
                <th style={{ ...officialTh, width: '34%' }}>ชื่อรายการครุภัณฑ์</th>
                <th style={{ ...officialTh, width: '20%' }}>ผู้ยืม / ผู้ส่งคืน</th>
                <th style={{ ...officialTh, width: '20%' }}>สภาพเมื่อส่งคืน</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={{ ...officialTd, whiteSpace: 'nowrap' }}>{borrow?.assetCode || '\u00A0'}</td>
                <td style={officialTdLeft}>{borrow?.assetName || '\u00A0'}</td>
                <td style={officialTdLeft}>{borrow?.borrowerName || '\u00A0'}</td>
                <td style={officialTd}>
                  {borrow?.status === 'returned'
                    ? borrow.returnCondition === 'damaged'
                      ? 'ชำรุด'
                      : 'สภาพปกติสมบูรณ์'
                    : '☐ ปกติ  ☐ ชำรุด'}
                </td>
              </tr>
            </tbody>
          </table>
          <div style={{ marginTop: 12, fontSize: '15.5pt', lineHeight: 1.5 }}>
            <div><strong>ส่วนที่ 1 การส่งมอบครุภัณฑ์:</strong> ได้ส่งมอบครุภัณฑ์รายการข้างต้นในสภาพเรียบร้อย เมื่อวันที่ {formatThaiDate(borrow?.borrowDate || '') || '...................................'}</div>
            <div style={{ marginTop: 6 }}><strong>ส่วนที่ 2 การตรวจรับคืนครุภัณฑ์:</strong> ได้ตรวจรับคืนครุภัณฑ์เมื่อวันที่ {formatThaiDate(borrow?.returnDate || '') || '...................................'} เรียบร้อยแล้ว</div>
          </div>
          <SignatureBlock
            columns={2}
            signers={[
              { role: 'ผู้รับมอบ / ผู้ส่งคืน', name: borrow?.borrowerName || '', position: borrow?.borrowerPosition || 'ครู' },
              { role: 'เจ้าหน้าที่พัสดุผู้ส่งมอบ / ผู้รับคืน', name: config.officer.name, position: config.officer.position },
            ]}
          />
        </>
      )}

      {/* 12. ประวัติการซ่อมบำรุง */}
      {formId === 'repair_history' && (
        (() => {
          const fyList = store.repairs.filter(
            (r) => fiscalYearOfDate(r.reportDate || r.createdAt) === fiscalYear,
          );
          const list = selectedAssetId ? fyList.filter((r) => r.assetId === selectedAssetId) : fyList;
          const totalCost = list.reduce((s, r) => s + (r.cost || 0), 0);
          return (
            <>
              <OfficialHeader
                title="บันทึกประวัติการซ่อมบำรุงครุภัณฑ์และค่าใช้จ่าย"
                lines={[`ประจำปีงบประมาณ พ.ศ. ${fiscalYear} · รวม ${list.length} ครั้ง · ค่าซ่อมสะสม ${formatMoney(totalCost)} บาท`]}
              />
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5pt', marginTop: 8 }}>
                <thead>
                  <tr>
                    <th style={{ ...officialTh, width: '5%' }}>ที่</th>
                    <th style={{ ...officialTh, width: '11%' }}>เลขที่/วันที่</th>
                    <th style={{ ...officialTh, width: '15%' }}>เลขทะเบียนครุภัณฑ์</th>
                    <th style={{ ...officialTh, width: '22%' }}>ชื่อครุภัณฑ์</th>
                    <th style={{ ...officialTh, width: '21%' }}>อาการชำรุด / ร้านซ่อม</th>
                    <th style={{ ...officialTh, width: '12%' }}>ค่าซ่อม (บาท)</th>
                    <th style={{ ...officialTh, width: '14%' }}>สถานะ</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r, i) => (
                    <tr key={r.id}>
                      <td style={officialTd}>{i + 1}</td>
                      <td style={officialTd}>
                        <div>{r.repairNo}</div>
                        <div style={{ fontSize: '11.5pt' }}>{formatThaiDateShort(r.reportDate)}</div>
                      </td>
                      <td style={officialTd}>{r.assetCode}</td>
                      <td style={officialTdLeft}>{r.assetName}</td>
                      <td style={officialTdLeft}>
                        <div>{r.symptom}</div>
                        {r.vendorName && <div style={{ fontSize: '12pt' }}>ร้าน: {r.vendorName}</div>}
                      </td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(r.cost || 0)}</td>
                      <td style={officialTd}>{REPAIR_STATUS_LABEL[r.status]}</td>
                    </tr>
                  ))}
                  {list.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ ...officialTd, padding: 12 }}>ยังไม่มีประวัติการซ่อมบำรุง</td>
                    </tr>
                  )}
                  <tr>
                    <td colSpan={5} className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                      รวมค่าใช้จ่ายการซ่อมบำรุงทั้งสิ้น
                    </td>
                    <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                      {formatMoney(totalCost)}
                    </td>
                    <td className="shade" style={officialTdLeft}>บาท</td>
                  </tr>
                </tbody>
              </table>
              <SignatureBlock
                signers={[
                  { role: 'เจ้าหน้าที่พัสดุ', name: config.officer.name, position: config.officer.position },
                  { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position },
                  { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos },
                ]}
              />
            </>
          );
        })()
      )}

      {/* 13. รายงานค่าเสื่อมราคาครุภัณฑ์ */}
      {formId === 'depreciation_report' && (
        (() => {
          const rows = activeAssets
            .map((a) => ({ a, d: calculateAssetDepreciation(a, fiscalYear) }))
            .filter((x) => !x.d.notYetAcquired);
          const sumCost = rows.reduce((s, x) => s + x.d.cost, 0);
          const sumYear = rows.reduce((s, x) => s + x.d.yearlyDepreciation, 0);
          const sumAcc = rows.reduce((s, x) => s + x.d.accumulatedDepreciation, 0);
          const sumNet = rows.reduce((s, x) => s + x.d.netBookValue, 0);
          return (
            <>
              <OfficialHeader
                title={`รายงานการคำนวณค่าเสื่อมราคาครุภัณฑ์ ประจำปีงบประมาณ พ.ศ. ${fiscalYear}`}
                lines={[`คำนวณโดยวิธีเส้นตรง ณ วันที่ 30 กันยายน ${fiscalYear} (คงเหลือมูลค่าซาก 1.00 บาท) · จำนวน ${rows.length} รายการ`]}
              />
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5pt', marginTop: 6 }}>
                <thead>
                  <tr>
                    <th style={{ ...officialTh, width: '4%' }}>ที่</th>
                    <th style={{ ...officialTh, width: '14%' }}>เลขทะเบียนครุภัณฑ์</th>
                    <th style={{ ...officialTh, width: '26%' }}>ชื่อรายการครุภัณฑ์</th>
                    <th style={{ ...officialTh, width: '9%' }}>วันที่ได้มา</th>
                    <th style={{ ...officialTh, width: '7%' }}>อายุ (ปี)</th>
                    <th style={{ ...officialTh, width: '10%' }}>ราคาทุน</th>
                    <th style={{ ...officialTh, width: '10%' }}>ค่าเสื่อมปีนี้</th>
                    <th style={{ ...officialTh, width: '10%' }}>ค่าเสื่อมสะสม</th>
                    <th style={{ ...officialTh, width: '10%' }}>มูลค่าสุทธิ</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ a, d }, i) => (
                    <tr key={a.id}>
                      <td style={officialTd}>{i + 1}</td>
                      <td style={{ ...officialTd, fontSize: '11.5pt' }}>{a.assetCode}</td>
                      <td style={officialTdLeft}>{a.name}</td>
                      <td style={officialTd}>{formatThaiDateShort(a.acquiredDate) || '-'}</td>
                      <td style={officialTd}>{d.usefulLifeYears}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(d.cost)}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(d.yearlyDepreciation)}</td>
                      <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(d.accumulatedDepreciation)}</td>
                      <td style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{formatMoney(d.netBookValue)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={5} className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>
                      รวมทั้งสิ้น ({rows.length} รายการ)
                    </td>
                    <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{formatMoney(sumCost)}</td>
                    <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{formatMoney(sumYear)}</td>
                    <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{formatMoney(sumAcc)}</td>
                    <td className="shade" style={{ ...officialTd, textAlign: 'right', fontWeight: 700 }}>{formatMoney(sumNet)}</td>
                  </tr>
                </tbody>
              </table>
              <SignatureBlock
                signers={[
                  { role: 'ผู้จัดทำรายงาน', name: config.officer.name, position: config.officer.position },
                  { role: 'ผู้ตรวจสอบ', name: config.headOfficer.name, position: config.headOfficer.position },
                  { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos },
                ]}
              />
            </>
          );
        })()
      )}

      {/* 14. ตรวจสอบประจำปี ฉบับที่ 1: บันทึกข้อความเสนอแต่งตั้งกรรมการ */}
      {formId === 'audit_1_proposal' && (
        <>
          <MemoGarudaHead
            docPrefix={docPrefix}
            memoNo={audit.proposalMemoNo}
            dateStr={audit.orderDate}
            subject={`ขอแต่งตั้งคณะกรรมการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. ${fiscalYear}`}
            schoolName={schoolName}
            affiliationShort={affilShort}
          />
          <div style={{ fontSize: '15.5pt', lineHeight: 1.35 }}>
            <div><strong>เรียน</strong> ผู้อำนวยการ{schoolName}</div>
            <div style={{ textIndent: '2.5cm', marginTop: 4 }}>
              ตามระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 ข้อ 213 กำหนดให้ภายในเดือนสุดท้ายก่อนสิ้นปีงบประมาณของทุกปี ให้หัวหน้าหน่วยงานของรัฐแต่งตั้งผู้รับผิดชอบการตรวจสอบพัสดุซึ่งมิใช่เป็นเจ้าหน้าที่ เพื่อตรวจสอบการรับจ่ายพัสดุในงวดตั้งแต่วันที่ 1 ตุลาคม {Number(fiscalYear) - 1} ถึงวันที่ 30 กันยายน {fiscalYear} และตรวจนับพัสดุประเภทที่คงเหลืออยู่เพียงวันสิ้นงวดนั้น
            </div>
            <div style={{ textIndent: '2.5cm', marginTop: 4 }}>
              เพื่อให้การตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. {fiscalYear} ของ{schoolName} เป็นไปด้วยความเรียบร้อย ถูกต้องตามระเบียบฯ จึงขอเสนอแต่งตั้งคณะกรรมการตรวจสอบพัสดุประจำปี ดังรายชื่อต่อไปนี้
            </div>
            <div style={{ marginLeft: '2.5cm', marginTop: 4 }}>
              {audit.committee.map((c, i) => (
                <div key={i}>
                  {i + 1}. {c.name || '.....................................................'} &nbsp; ตำแหน่ง {c.position || 'ครู'} &nbsp;&nbsp;&nbsp; {c.role}
                </div>
              ))}
            </div>
            <div style={{ textIndent: '2.5cm', marginTop: 4 }}>
              จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติและลงนามในคำสั่งแต่งตั้งต่อไป
            </div>
          </div>
          <div style={{ marginTop: '-4mm' }}>
            <SignatureBlock
              columns={2}
              signers={[
                { role: 'เจ้าหน้าที่พัสดุ', name: config.officer.name, position: config.officer.position },
                { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position, approvalLine: '☐ เห็นควรอนุมัติ' },
              ]}
            />
          </div>
          <div style={{ marginTop: '-4mm' }}>
            <SignatureBlock
              columns={1}
              signers={[
                { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos, approvalLine: '☐ อนุมัติตามเสนอ   ☐ ลงนามคำสั่งแล้ว' },
              ]}
            />
          </div>
        </>
      )}

      {/* 15. ตรวจสอบประจำปี ฉบับที่ 2: คำสั่งแต่งตั้งกรรมการตรวจสอบพัสดุประจำปี */}
      {formId === 'audit_2_order' && (
        <>
          <div style={{ textAlign: 'center', marginBottom: 8 }}>
            <img
              src={`${import.meta.env.BASE_URL}images/garuda.png`}
              alt="ตราครุฑ"
              style={{ width: '2.8cm', height: '3.0cm', objectFit: 'contain', display: 'block', margin: '0 auto 6pt' }}
            />
            <div style={{ fontSize: '18pt', fontWeight: 700 }}>คำสั่ง{schoolName}</div>
            <div style={{ fontSize: '16pt', fontWeight: 700 }}>ที่ {audit.orderNo || '............../..............'}</div>
            <div style={{ fontSize: '16pt', fontWeight: 700 }}>เรื่อง แต่งตั้งคณะกรรมการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. {fiscalYear}</div>
            <hr style={{ border: 0, borderTop: '1px solid #000', width: '5cm', margin: '6pt auto' }} />
          </div>
          <div style={{ fontSize: '16pt', lineHeight: 1.45 }}>
            <div style={{ textIndent: '2.5cm' }}>
              อาศัยอำนาจตามระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 ข้อ 213 จึงแต่งตั้งคณะกรรมการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. {fiscalYear} ของ{schoolName} ประกอบด้วยบุคคลดังต่อไปนี้
            </div>
            <div style={{ marginLeft: '2.5cm', marginTop: 8 }}>
              {audit.committee.map((c, i) => (
                <div key={i}>
                  {i + 1}. {c.name || '.....................................................'} &nbsp; ตำแหน่ง {c.position || 'ครู'} &nbsp;&nbsp;&nbsp; {c.role}
                </div>
              ))}
            </div>
            <div style={{ textIndent: '2.5cm', marginTop: 8 }}>
              ให้คณะกรรมการฯ มีหน้าที่ตรวจสอบการรับจ่ายพัสดุในงวดตั้งแต่วันที่ 1 ตุลาคม {Number(fiscalYear) - 1} ถึงวันที่ 30 กันยายน {fiscalYear} และตรวจนับพัสดุคงเหลือทุกประเภท ณ วันสิ้นงวด รวมทั้งตรวจสอบสภาพพัสดุว่ามีรายการใดชำรุด เสื่อมสภาพ สูญหาย หรือไม่จำเป็นต้องใช้ในราชการต่อไป แล้วรายงานผลการตรวจสอบต่อผู้อำนวยการโรงเรียนภายใน 30 วันทำการ นับแต่วันเริ่มดำเนินการ
            </div>
            <div style={{ textIndent: '2.5cm', marginTop: 8 }}>
              ทั้งนี้ ตั้งแต่บัดนี้เป็นต้นไป
            </div>
            <div style={{ textIndent: '3.5cm', marginTop: 12 }}>
              สั่ง ณ วันที่ {formatThaiDate(audit.orderDate) || '..............................................................'}
            </div>
          </div>
          <SignatureBlock
            columns={1}
            signers={[{ role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos, showDate: false }]}
          />
        </>
      )}

      {/* 16. ตรวจสอบประจำปี ฉบับที่ 3: ใบตรวจนับวัสดุประจำปี */}
      {formId === 'audit_3_material_sheet' && (
        <>
          <OfficialHeader
            title={`ใบตรวจนับวัสดุคงคลังประจำปีงบประมาณ พ.ศ. ${fiscalYear}`}
            lines={[`ตามคำสั่ง${schoolName} ที่ ${audit.orderNo || '........./.........'} · วันที่ตรวจนับ ${formatThaiDate(audit.auditDate) || '..................................'}`]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt', marginTop: 6 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '5%' }}>ที่</th>
                <th style={{ ...officialTh, width: '10%' }}>รหัส</th>
                <th style={{ ...officialTh, width: '28%' }}>ชื่อรายการวัสดุ</th>
                <th style={{ ...officialTh, width: '12%' }}>ตามบัญชี</th>
                <th style={{ ...officialTh, width: '12%' }}>นับได้จริง</th>
                <th style={{ ...officialTh, width: '10%' }}>ผลต่าง</th>
                <th style={{ ...officialTh, width: '11%' }}>มูลค่าคงเหลือ</th>
                <th style={{ ...officialTh, width: '12%' }}>หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              {activeMaterials.map((m, i) => {
                const chk = audit.materialChecks[m.id];
                const diff = chk !== undefined ? Math.round((chk.countedQty - m.quantityOnHand) * 100) / 100 : null;
                return (
                  <tr key={m.id}>
                    <td style={officialTd}>{i + 1}</td>
                    <td style={officialTd}>{m.code}</td>
                    <td style={officialTdLeft}>{m.name}</td>
                    <td style={officialTd}>{m.quantityOnHand} {m.unit}</td>
                    <td style={officialTd}>{chk ? `${chk.countedQty} ${m.unit}` : '..........'}</td>
                    <td style={officialTd}>{diff === null ? '......' : diff === 0 ? 'ตรงกัน' : diff > 0 ? `+${diff}` : String(diff)}</td>
                    <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney((chk ? chk.countedQty : m.quantityOnHand) * m.unitPrice)}</td>
                    <td style={officialTdLeft}>{chk?.note || ''}</td>
                  </tr>
                );
              })}
              {activeMaterials.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ ...officialTd, padding: 14 }}>ยังไม่มีรายการวัสดุคงคลัง</td>
                </tr>
              )}
            </tbody>
          </table>
          <SignatureBlock columns={3} signers={committeeSigners} />
        </>
      )}

      {/* 17. ตรวจสอบประจำปี ฉบับที่ 4: บัญชีผลการตรวจครุภัณฑ์ */}
      {formId === 'audit_4_asset_sheet' && (
        <>
          <OfficialHeader
            title={`บัญชีผลการตรวจสอบครุภัณฑ์ประจำปีงบประมาณ พ.ศ. ${fiscalYear}`}
            lines={[`ตามคำสั่ง${schoolName} ที่ ${audit.orderNo || '........./.........'} · รวม ${activeAssets.length} รายการ`]}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5pt', marginTop: 6 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '4%' }}>ที่</th>
                <th style={{ ...officialTh, width: '14%' }}>เลขทะเบียนครุภัณฑ์</th>
                <th style={{ ...officialTh, width: '27%' }}>ชื่อรายการครุภัณฑ์</th>
                <th style={{ ...officialTh, width: '11%' }}>ราคาทุน</th>
                <th style={{ ...officialTh, width: '12%' }}>สถานที่ตั้ง</th>
                <th style={{ ...officialTh, width: '15%' }}>ผลการตรวจนับ</th>
                <th style={{ ...officialTh, width: '17%' }}>ข้อเสนอแนะ / หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              {activeAssets.map((a, i) => {
                const chk = audit.assetChecks[a.id];
                return (
                  <tr key={a.id}>
                    <td style={officialTd}>{i + 1}</td>
                    <td style={{ ...officialTd, fontSize: '11.5pt' }}>{a.assetCode}</td>
                    <td style={officialTdLeft}>{a.name}</td>
                    <td style={{ ...officialTd, textAlign: 'right' }}>{formatMoney(a.quantity * a.unitPrice)}</td>
                    <td style={officialTdLeft}>{a.location || '-'}</td>
                    <td style={officialTd}>{chk ? AUDIT_CONDITION_LABEL[chk.condition] : 'ยังไม่ตรวจ'}</td>
                    <td style={officialTdLeft}>{chk?.note || '-'}</td>
                  </tr>
                );
              })}
              {activeAssets.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ ...officialTd, padding: 14 }}>ยังไม่มีรายการครุภัณฑ์ในทะเบียน</td>
                </tr>
              )}
            </tbody>
          </table>
          <SignatureBlock columns={3} signers={committeeSigners} />
        </>
      )}

      {/* 18. ตรวจสอบประจำปี ฉบับที่ 5: รายการพัสดุผิดปกติ/ชำรุด/เสื่อมสภาพ/สูญหาย */}
      {formId === 'audit_5_abnormal' && (
        (() => {
          const abnormalAssets = activeAssets.filter((a) => {
            const cond = audit.assetChecks[a.id]?.condition;
            return cond && cond !== 'good';
          });
          const abnormalMats = activeMaterials.filter((m) => {
            const chk = audit.materialChecks[m.id];
            return chk !== undefined && Math.round((chk.countedQty - m.quantityOnHand) * 100) / 100 !== 0;
          });
          return (
            <>
              <OfficialHeader
                title={`บัญชีรายการพัสดุชำรุด เสื่อมสภาพ สูญหาย หรือไม่ตรงตามบัญชี ประจำปีงบประมาณ พ.ศ. ${fiscalYear}`}
                lines={[`ครุภัณฑ์ผิดปกติ ${abnormalAssets.length} รายการ · วัสดุพบผลต่าง ${abnormalMats.length} รายการ`]}
              />
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13pt', marginTop: 8 }}>
                <thead>
                  <tr>
                    <th style={{ ...officialTh, width: '5%' }}>ที่</th>
                    <th style={{ ...officialTh, width: '11%' }}>ประเภท</th>
                    <th style={{ ...officialTh, width: '16%' }}>รหัส / เลขทะเบียน</th>
                    <th style={{ ...officialTh, width: '28%' }}>ชื่อรายการ</th>
                    <th style={{ ...officialTh, width: '18%' }}>สภาพ / ผลต่างที่พบ</th>
                    <th style={{ ...officialTh, width: '22%' }}>ความเห็นคณะกรรมการ</th>
                  </tr>
                </thead>
                <tbody>
                  {abnormalAssets.map((a, idx) => {
                    const chk = audit.assetChecks[a.id];
                    return (
                      <tr key={a.id}>
                        <td style={officialTd}>{idx + 1}</td>
                        <td style={officialTd}>ครุภัณฑ์</td>
                        <td style={officialTd}>{a.assetCode}</td>
                        <td style={officialTdLeft}>{a.name}</td>
                        <td style={officialTd}>{AUDIT_CONDITION_LABEL[chk.condition]}</td>
                        <td style={officialTdLeft}>{chk.note || 'เห็นควรซ่อมแซม / ดำเนินการจำหน่ายตามระเบียบ'}</td>
                      </tr>
                    );
                  })}
                  {abnormalMats.map((m, idx) => {
                    const chk = audit.materialChecks[m.id];
                    const diff = Math.round((chk.countedQty - m.quantityOnHand) * 100) / 100;
                    return (
                      <tr key={m.id}>
                        <td style={officialTd}>{abnormalAssets.length + idx + 1}</td>
                        <td style={officialTd}>วัสดุ</td>
                        <td style={officialTd}>{m.code}</td>
                        <td style={officialTdLeft}>{m.name}</td>
                        <td style={officialTd}>ผลต่าง {diff > 0 ? `+${diff}` : diff} {m.unit}</td>
                        <td style={officialTdLeft}>{chk.note || 'เห็นควรตรวจสอบเอกสารรับ-จ่าย'}</td>
                      </tr>
                    );
                  })}
                  {abnormalAssets.length === 0 && abnormalMats.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ ...officialTd, padding: 14 }}>
                        ไม่พบพัสดุชำรุด เสื่อมสภาพ สูญหาย หรือผลต่างจากการตรวจนับประจำปีงบประมาณ พ.ศ. {fiscalYear}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              <SignatureBlock columns={3} signers={committeeSigners} />
            </>
          );
        })()
      )}

      {/* 19. ตรวจสอบประจำปี ฉบับที่ 6: บันทึกข้อความรายงานผลการตรวจสอบพัสดุประจำปี (มีครุฑ) */}
      {formId === 'audit_6_report_memo' && (
        <>
          <MemoGarudaHead
            docPrefix={docPrefix}
            memoNo={audit.reportMemoNo}
            dateStr={audit.auditDate}
            subject={`รายงานผลการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. ${fiscalYear}`}
            schoolName={schoolName}
            affiliationShort={affilShort}
          />
          <div style={{ fontSize: '15.5pt', lineHeight: 1.4 }}>
            <div><strong>เรียน</strong> ผู้อำนวยการ{schoolName}</div>
            <div style={{ textIndent: '2.5cm', marginTop: 4 }}>
              ตามคำสั่ง{schoolName} ที่ {audit.orderNo || '........./.........'} ลงวันที่ {formatThaiDate(audit.orderDate) || '................................'} แต่งตั้งคณะกรรมการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. {fiscalYear} นั้น บัดนี้คณะกรรมการฯ ได้ดำเนินการตรวจสอบการรับจ่ายพัสดุและตรวจนับพัสดุคงเหลือเสร็จเรียบร้อยแล้ว ขอรายงานผลการตรวจสอบดังนี้
            </div>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14pt', marginTop: 8 }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '34%' }}>ประเภทพัสดุ</th>
                <th style={{ ...officialTh, width: '16%' }}>จำนวนทั้งหมด</th>
                <th style={{ ...officialTh, width: '16%' }}>ตรวจนับแล้ว</th>
                <th style={{ ...officialTh, width: '34%' }}>สรุปผลการตรวจสอบ</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td style={officialTdLeft}>ครุภัณฑ์</td>
                <td style={officialTd}>{auditStats.assetsTotal} รายการ</td>
                <td style={officialTd}>{auditStats.assetsChecked} รายการ</td>
                <td style={officialTdLeft}>
                  ใช้งานได้ {auditStats.goodCount} · ชำรุด {auditStats.damagedCount} · เสื่อมสภาพ {auditStats.deterioratedCount} · ไม่พบ {auditStats.notFoundCount} · ไม่จำเป็นต้องใช้ {auditStats.unnecessaryCount}
                </td>
              </tr>
              <tr>
                <td style={officialTdLeft}>วัสดุคงคลัง</td>
                <td style={officialTd}>{auditStats.materialsTotal} รายการ</td>
                <td style={officialTd}>{auditStats.materialsChecked} รายการ</td>
                <td style={officialTdLeft}>
                  ตรงตามบัญชี {auditStats.materialsChecked - auditStats.materialsDiscrepancy} · พบผลต่าง {auditStats.materialsDiscrepancy} รายการ
                </td>
              </tr>
            </tbody>
          </table>
          <div style={{ fontSize: '15.5pt', marginTop: 8, textIndent: '2.5cm' }}>
            {audit.summaryNote || 'จึงเรียนมาเพื่อโปรดทราบและพิจารณาดำเนินการในส่วนที่เกี่ยวข้องตามระเบียบฯ ต่อไป'}
          </div>
          <SignatureBlock columns={3} signers={committeeSigners} />
          <SignatureBlock
            columns={1}
            signers={[
              {
                role: 'ผู้อำนวยการโรงเรียน',
                name: directorName,
                position: directorPos,
                approvalLine: '☐ ทราบ   ☐ ดำเนินการตามระเบียบฯ ข้อ 214 ต่อไป',
              },
            ]}
          />
        </>
      )}

      {/* 20. ตรวจสอบประจำปี ฉบับที่ 7: หนังสือนำส่งรายงานผลการตรวจสอบถึง สพป. */}
      {formId === 'audit_7_transmittal' && (
        <>
          <div className="official-letter-head" style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'start', marginBottom: 6 }}>
            <div style={{ fontSize: '15.5pt', paddingTop: '1.6cm' }}>
              ที่ {docPrefix}/{audit.transmittalNo || '....................'}
            </div>
            <img
              src={`${import.meta.env.BASE_URL}images/garuda.png`}
              alt="ตราครุฑ"
              style={{ width: '2.8cm', height: '3.0cm', objectFit: 'contain' }}
            />
            <div style={{ fontSize: '15pt', paddingTop: '1.3cm', paddingLeft: '0.8cm', lineHeight: 1.3 }}>
              <div>{schoolName}</div>
              <div>{config.address || SCHOOL_ADDRESS}</div>
            </div>
          </div>
          <div style={{ textAlign: 'center', fontSize: '16pt', margin: '6pt 0 10pt' }}>
            {formatThaiDate(audit.auditDate) || '..............................................................'}
          </div>
          <div style={{ fontSize: '16pt', lineHeight: 1.45 }}>
            <div><strong>เรื่อง</strong> รายงานผลการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. {fiscalYear}</div>
            <div><strong>เรียน</strong> ผู้อำนวยการ{config.affiliationFull || 'สำนักงานเขตพื้นที่การศึกษาประถมศึกษากำแพงเพชร เขต 2'}</div>
            <div><strong>สิ่งที่ส่งมาด้วย</strong> 1. สำเนารายงานผลการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. {fiscalYear} จำนวน 1 ชุด</div>
            <div style={{ paddingLeft: '2.6cm' }}>2. บัญชีรายละเอียดผลการตรวจนับวัสดุและครุภัณฑ์ จำนวน 1 ชุด</div>
            <div style={{ textIndent: '2.5cm', marginTop: 8 }}>
              ด้วย{schoolName} ได้ดำเนินการแต่งตั้งคณะกรรมการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. {fiscalYear} ตามระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 ข้อ 213 และดำเนินการตรวจสอบพัสดุประจำปีเสร็จสิ้นเรียบร้อยแล้ว รายละเอียดปรากฏตามสิ่งที่ส่งมาด้วย
            </div>
            <div style={{ textIndent: '2.5cm', marginTop: 6 }}>
              จึงเรียนมาเพื่อโปรดทราบ
            </div>
            <div style={{ textAlign: 'center', marginTop: 18 }}>ขอแสดงความนับถือ</div>
          </div>
          <SignatureBlock
            columns={1}
            signers={[{ role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos, showDate: false }]}
          />
          <div style={{ marginTop: 22, fontSize: '14pt', lineHeight: 1.3 }}>
            <div>กลุ่มงานบริหารงานพัสดุ {schoolName}</div>
            <div>ผู้ประสานงาน: {config.officer.name || 'เจ้าหน้าที่พัสดุ'}</div>
          </div>
        </>
      )}

      {/* 21. ตรวจสอบประจำปี ฉบับที่ 8: บันทึกข้อความสอบหาข้อเท็จจริง */}
      {formId === 'audit_8_investigation' && (
        <>
          <MemoGarudaHead
            docPrefix={docPrefix}
            memoNo={audit.investigationMemoNo}
            dateStr={audit.auditDate}
            subject={`ขอแต่งตั้งคณะกรรมการสอบหาข้อเท็จจริงกรณีพัสดุชำรุด/เสื่อมสภาพ/สูญหาย ประจำปีงบประมาณ พ.ศ. ${fiscalYear}`}
            schoolName={schoolName}
            affiliationShort={affilShort}
          />
          <div style={{ fontSize: '15pt', lineHeight: 1.3 }}>
            <div><strong>เรียน</strong> ผู้อำนวยการ{schoolName}</div>
            <div style={{ textIndent: '2.5cm', marginTop: 3 }}>
              ตามที่คณะกรรมการตรวจสอบพัสดุประจำปีงบประมาณ พ.ศ. {fiscalYear} ได้รายงานผลการตรวจสอบพัสดุของ{schoolName} ปรากฏว่ามีพัสดุชำรุด จำนวน {auditStats.damagedCount} รายการ เสื่อมสภาพ จำนวน {auditStats.deterioratedCount} รายการ ไม่พบ/สูญหาย จำนวน {auditStats.notFoundCount} รายการ ไม่จำเป็นต้องใช้ จำนวน {auditStats.unnecessaryCount} รายการ และวัสดุพบผลต่างจากการตรวจนับ จำนวน {auditStats.materialsDiscrepancy} รายการ
            </div>
            <div style={{ textIndent: '2.5cm', marginTop: 3 }}>
              เพื่อให้เป็นไปตามระเบียบกระทรวงการคลังว่าด้วยการจัดซื้อจัดจ้างและการบริหารพัสดุภาครัฐ พ.ศ. 2560 ข้อ 214 จึงขอเสนอแต่งตั้งคณะกรรมการสอบหาข้อเท็จจริง เพื่อพิจารณาหาสาเหตุและความรับผิดชอบ รวมทั้งเสนอแนวทางดำเนินการซ่อมแซมหรือจำหน่ายพัสดุตามระเบียบต่อไป ดังรายชื่อต่อไปนี้
            </div>
            <div style={{ marginLeft: '2.5cm', marginTop: 3 }}>
              <div>1. ................................................ ตำแหน่ง ............................ ประธานกรรมการ</div>
              <div>2. ................................................ ตำแหน่ง ............................ กรรมการ</div>
              <div>3. ................................................ ตำแหน่ง ............................ กรรมการและเลขานุการ</div>
            </div>
            <div style={{ textIndent: '2.5cm', marginTop: 3 }}>
              จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติ
            </div>
          </div>
          <div style={{ marginTop: '-6mm' }}>
            <SignatureBlock
              columns={2}
              signers={[
                { role: 'เจ้าหน้าที่พัสดุ', name: config.officer.name, position: config.officer.position },
                { role: 'หัวหน้าเจ้าหน้าที่', name: config.headOfficer.name, position: config.headOfficer.position, approvalLine: '☐ เห็นควรอนุมัติ' },
              ]}
            />
          </div>
          <div style={{ marginTop: '-6mm' }}>
            <SignatureBlock
              columns={1}
              signers={[
                { role: 'ผู้อำนวยการโรงเรียน', name: directorName, position: directorPos, approvalLine: '☐ อนุมัติ   ☐ แต่งตั้งคณะกรรมการตามเสนอ' },
              ]}
            />
          </div>
        </>
      )}
    </OfficialDocument>
  );
}

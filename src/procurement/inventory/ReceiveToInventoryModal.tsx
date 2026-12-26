// ============================================================================
// สะพานเชื่อม: รับรายการจากชุดจัดซื้อจัดจ้าง (BUY / ADVANCE_BUY)
// เข้าสู่ "บัญชีวัสดุคงคลัง" หรือ "ทะเบียนครุภัณฑ์" ในคลิกเดียว
// ============================================================================

import { useState } from 'react';
import { AlertTriangle, PackagePlus, Save, X } from 'lucide-react';
import { type ProcurementRecord, todayISO, uid } from '../types/procurement.ts';
import { formatMoney } from '../utils/thaiFormatters.ts';
import { fiscalYearOfDate, nextAssetCode, nextMaterialCode } from './inventoryUtils.ts';
import { ASSET_CATEGORIES, type AssetCategoryCode, type InventoryAsset, type InventoryMaterial } from './types.ts';
import type { InventoryStore } from './useInventoryStore.ts';

type Destination = 'material' | 'asset' | 'skip';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

interface RowDecision {
  itemId: string;
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  destination: Destination;
  assetCategory: AssetCategoryCode;
  location: string;
}

export default function ReceiveToInventoryModal({
  record,
  vendorName,
  inventoryStore,
  currentUser,
  onClose,
  onCompleted,
}: {
  record: ProcurementRecord;
  vendorName: string;
  inventoryStore: InventoryStore;
  currentUser: { name: string; email: string };
  onClose: () => void;
  onCompleted: (summary: { materialsAdded: number; assetsAdded: number }) => Promise<void>;
}) {
  const alreadySynced = !!record.syncedToInventory;
  const vatFactor = record.vatMode === 'EXCLUDED' ? 1.07 : 1;

  const [rows, setRows] = useState<RowDecision[]>(() =>
    record.items
      .filter((it) => it.description.trim())
      .map((it) => {
        const qty = Number(it.quantity) || 0;
        const unitPrice = round2((Number(it.unitPrice) || 0) * vatFactor);
        const defaultDest: Destination =
          alreadySynced || qty <= 0
            ? 'skip'
            : unitPrice >= 10000
              ? 'asset'
              : 'material';
        return {
          itemId: it.id,
          description: it.description.trim(),
          quantity: qty,
          unit: it.unit || 'ชิ้น',
          unitPrice,
          destination: defaultDest,
          assetCategory: '7110',
          location: record.location || 'ห้องพัสดุ',
        };
      }),
  );
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const date = record.deliveryDate || record.inspectionDate || todayISO();
      const fy = record.docYear?.trim() || fiscalYearOfDate(date);
      const docNo = record.orderNo || record.procurementMemoNo || '';
      const isAdvance = record.type === 'ADVANCE_BUY';
      const docRefText = docNo
        ? isAdvance
          ? `บันทึกสำรองจ่าย ${docNo}`
          : `ใบสั่งซื้อ ${docNo}`
        : record.title;
      const now = new Date().toISOString();

      const workingAssetCodes = inventoryStore.assets.map((a) => a.assetCode);
      const workingMatCodes = inventoryStore.materials.map((m) => m.code);
      const workingMatMap = new Map<string, InventoryMaterial>();
      for (const m of inventoryStore.materials) {
        if (!m.archived) {
          const key = `${m.name.trim().toLowerCase()}||${m.unit.trim().toLowerCase()}`;
          if (!workingMatMap.has(key)) workingMatMap.set(key, m);
          const nameKey = m.name.trim().toLowerCase();
          if (!workingMatMap.has(nameKey)) workingMatMap.set(nameKey, m);
        }
      }

      let materialsAdded = 0;
      let assetsAdded = 0;
      const errors: string[] = [];

      for (const r of rows) {
        if (r.destination === 'skip' || r.quantity <= 0) continue;
        if (r.destination === 'asset') {
          const code = nextAssetCode(workingAssetCodes, r.assetCategory, fy);
          workingAssetCodes.push(code);
          const asset: InventoryAsset = {
            id: uid(),
            assetCode: code,
            name: r.description,
            categoryCode: r.assetCategory,
            brandModel: '',
            serialNo: '',
            quantity: r.quantity,
            unit: r.unit,
            unitPrice: r.unitPrice,
            acquiredDate: date,
            fiscalYear: fy,
            budgetSource: 'จัดซื้อจัดจ้างตามโครงการ',
            vendorName: vendorName || '',
            docRef: docRefText,
            procurementRecordId: record.id,
            location: r.location || 'ห้องพัสดุ',
            custodianName: record.requester?.name || currentUser.name,
            status: 'active',
            usefulLifeYears: 5,
            notes: `รับเข้าจากชุดจัดซื้อ: ${record.title}`,
            createdAt: now,
            updatedAt: now,
            createdByEmail: currentUser.email.toLowerCase(),
          };
          await inventoryStore.saveAsset(asset);
          assetsAdded += 1;
        } else {
          // วัสดุ: ค้นหาจาก workingMatMap เพื่อกันสร้างวัสดุซ้ำเมื่อมีชื่อเดียวกันหลายแถวในชุดจัดซื้อเดียว
          const key = `${r.description.trim().toLowerCase()}||${r.unit.trim().toLowerCase()}`;
          const nameKey = r.description.trim().toLowerCase();
          let targetMat = workingMatMap.get(key) ?? workingMatMap.get(nameKey);
          if (!targetMat) {
            const code = nextMaterialCode(workingMatCodes);
            workingMatCodes.push(code);
            targetMat = {
              id: uid(),
              code,
              name: r.description,
              category: 'วัสดุสำนักงาน',
              unit: r.unit,
              unitPrice: r.unitPrice,
              quantityOnHand: 0,
              minStock: 2,
              location: r.location || 'ห้องพัสดุ',
              notes: '',
              createdAt: now,
              updatedAt: now,
            };
            await inventoryStore.saveMaterial(targetMat);
            workingMatMap.set(key, targetMat);
            workingMatMap.set(nameKey, targetMat);
          }
          const tx = await inventoryStore.recordStockTransaction({
            material: targetMat,
            type: 'receive',
            quantity: r.quantity,
            unitPrice: r.unitPrice,
            date,
            docNo,
            referenceText: vendorName || record.title || 'จัดซื้อจัดจ้าง',
            actorName: currentUser.name,
            actorEmail: currentUser.email.toLowerCase(),
            procurementRecordId: record.id,
            notes: `รับเข้าจากชุดจัดซื้อ: ${record.title}`,
          });
          if (!tx.ok) {
            errors.push(`${r.description}: ${tx.error || 'บันทึกไม่สำเร็จ'}`);
            continue;
          }
          targetMat = {
            ...targetMat,
            quantityOnHand: round2(targetMat.quantityOnHand + r.quantity),
            unitPrice: r.unitPrice || targetMat.unitPrice,
          };
          workingMatMap.set(key, targetMat);
          workingMatMap.set(nameKey, targetMat);
          materialsAdded += 1;
        }
      }

      if (errors.length > 0) {
        window.alert(`รับเข้าไม่สำเร็จบางรายการ:\n${errors.join('\n')}`);
      }
      await onCompleted({ materialsAdded, assetsAdded });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.5)',
        zIndex: 70,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: '20px 12px',
        overflowY: 'auto',
      }}
      onMouseDown={onClose}
    >
      <div
        style={{ width: '100%', maxWidth: 820, background: '#FFFFFF', borderRadius: 16, boxShadow: '0 20px 50px rgba(15,23,42,0.28)', overflow: 'hidden' }}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="รับรายการจัดซื้อเข้าคลังพัสดุและทะเบียนครุภัณฑ์"
      >
        <div style={{ padding: '14px 18px', borderBottom: '1px solid #E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: '1rem', color: '#0F172A' }}>
            <PackagePlus size={19} color="#0F766E" /> รับเข้าคลังวัสดุ / ลงทะเบียนครุภัณฑ์
          </div>
          <button type="button" onClick={onClose} style={{ background: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: 7, padding: 6, cursor: 'pointer', flexShrink: 0 }} aria-label="ปิด">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: 16, maxHeight: '72vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {alreadySynced && (
            <div style={{ background: '#FFFBEB', border: '1px solid #F59E0B', borderRadius: 10, padding: '10px 14px', fontSize: '0.84rem', color: '#92400E', display: 'flex', alignItems: 'flex-start', gap: 8, fontWeight: 700 }}>
              <AlertTriangle size={18} color="#D97706" style={{ flexShrink: 0, marginTop: 1 }} />
              <span>ชุดจัดซื้อนี้เคยรับเข้าคลังแล้ว — กรุณาเลือกเฉพาะรายการที่ยังไม่ได้รับ (ระบบตั้งค่าเริ่มต้นทุกรายการเป็น “ข้าม” เพื่อป้องกันการรับซ้ำ)</span>
            </div>
          )}

          <div style={{ background: '#F0FDFA', border: '1px solid #99F6E4', borderRadius: 10, padding: '10px 14px', fontSize: '0.83rem', color: '#115E59' }}>
            ชุดจัดซื้อ: <b>{record.title || 'ไม่ระบุชื่อ'}</b> {record.orderNo ? `(${record.type === 'ADVANCE_BUY' ? 'บันทึกสำรองจ่าย' : 'ใบสั่ง'} ${record.orderNo})` : ''}
            {record.vatMode === 'EXCLUDED' ? ' · ราคารวม VAT 7% แล้วสำหรับลงบัญชีคลัง' : ''}
            {' · '}เลือกปลายทางให้แต่ละรายการ (ราคา ≥ 10,000 บาท แนะนำลงทะเบียนครุภัณฑ์)
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {rows.map((r, i) => (
              <div
                key={r.itemId}
                style={{
                  border: '1px solid #E2E8F0',
                  borderRadius: 12,
                  padding: '12px 14px',
                  background: r.destination === 'skip' ? '#F8FAFC' : '#FFFFFF',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 6 }}>
                  <div style={{ fontWeight: 800, fontSize: '0.88rem', color: '#0F172A', flex: '1 1 200px' }}>
                    {r.description}
                    {r.quantity <= 0 && (
                      <span style={{ marginLeft: 6, fontSize: '0.72rem', fontWeight: 800, color: '#B45309', background: '#FEF3C7', padding: '1px 6px', borderRadius: 999 }}>
                        จำนวน 0 (ข้ามอัตโนมัติ)
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#334155', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                    {r.quantity} {r.unit} × {formatMoney(r.unitPrice)} บ.
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748B' }}>ปลายทาง</span>
                    <select
                      value={r.destination}
                      disabled={r.quantity <= 0}
                      onChange={(e) =>
                        setRows((l) => l.map((x, idx) => (idx === i ? { ...x, destination: e.target.value as Destination } : x)))
                      }
                      style={{ width: '100%', padding: '7px 9px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.82rem', background: '#FFFFFF' }}
                    >
                      <option value="material">เข้าบัญชีวัสดุคงคลัง</option>
                      <option value="asset">ลงทะเบียนครุภัณฑ์</option>
                      <option value="skip">ข้าม (ใช้หมดทันที / รับแล้ว)</option>
                    </select>
                  </label>

                  <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748B' }}>
                      {r.destination === 'asset' ? 'หมวดครุภัณฑ์' : r.destination === 'material' ? 'ที่เก็บในคลัง' : 'หมายเหตุ'}
                    </span>
                    {r.destination === 'asset' ? (
                      <select
                        value={r.assetCategory}
                        onChange={(e) =>
                          setRows((l) => l.map((x, idx) => (idx === i ? { ...x, assetCategory: e.target.value as AssetCategoryCode } : x)))
                        }
                        style={{ width: '100%', padding: '7px 9px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.8rem', background: '#FFFFFF' }}
                      >
                        {ASSET_CATEGORIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.code} — {c.label}
                          </option>
                        ))}
                      </select>
                    ) : r.destination === 'material' ? (
                      <input
                        value={r.location}
                        onChange={(e) =>
                          setRows((l) => l.map((x, idx) => (idx === i ? { ...x, location: e.target.value } : x)))
                        }
                        placeholder="ที่เก็บในคลัง"
                        style={{ width: '100%', padding: '7px 9px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.82rem', background: '#FFFFFF' }}
                      />
                    ) : (
                      <div style={{ padding: '7px 9px', color: '#94A3B8', fontSize: '0.78rem' }}>— ไม่บันทึกเข้าคลัง —</div>
                    )}
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ padding: '12px 18px', borderTop: '1px solid #E2E8F0', background: '#F8FAFC', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" onClick={onClose} style={{ background: '#FFF', color: '#1E293B', border: '1px solid #CBD5E1', borderRadius: 8, padding: '7px 14px', fontWeight: 700, fontSize: '0.82rem', cursor: 'pointer' }}>
            ยกเลิก
          </button>
          <button
            type="button"
            disabled={busy || rows.every((r) => r.destination === 'skip' || r.quantity <= 0)}
            onClick={() => void handleConfirm()}
            style={{
              background: '#0F766E',
              color: '#FFF',
              border: 'none',
              borderRadius: 8,
              padding: '8px 16px',
              fontWeight: 800,
              fontSize: '0.82rem',
              cursor: busy ? 'wait' : 'pointer',
              opacity: busy || rows.every((r) => r.destination === 'skip' || r.quantity <= 0) ? 0.55 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Save size={15} /> {busy ? 'กำลังบันทึกรับเข้า…' : 'ยืนยันรับเข้าคลัง/ทะเบียน'}
          </button>
        </div>
      </div>
    </div>
  );
}

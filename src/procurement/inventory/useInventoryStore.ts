// ============================================================================
// Firestore Real-time Store สำหรับระบบพัสดุครบวงจร:
// ทะเบียนครุภัณฑ์ · ยืม-คืน · ซ่อมบำรุง · บัญชีวัสดุ · ตรวจนับรายเดือน
// ใบเบิก/แจ้งซ่อม · ตรวจนับประจำปี · ปิดปีงบประมาณยกยอด
// - ห้ามเขียนฐานข้อมูลตอนโหลดหน้า (0 writes-on-load)
// - stripUndefined ก่อนบันทึกทุกครั้ง + ใช้ live refs (materialsRef / stockLogsRef)
//   กัน stale closure เมื่อตัด/รับสต็อกหลายแถวในลูปเดียวกัน (C4)
// - ใช้ writeBatch(db) สำหรับธุรกรรมหลายเอกสาร (ตัดสต็อก + ปิดปีงบ)
// - แจ้ง firestoreWarning เมื่อ onSnapshot error (M3) และ rollback เมื่อ write fail (C3)
// ============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, setDoc, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import { stripUndefined } from '../useProcurementStore.ts';
import {
  applyStockDelta,
  buildFiscalYearRolloverSnapshots,
  fiscalYearOfDate,
  nextStockDocNo,
} from './inventoryUtils.ts';
import type {
  AnnualAudit,
  AssetBorrowRecord,
  AssetRepairRecord,
  FiscalYearClosure,
  InventoryAsset,
  InventoryMaterial,
  MonthlyStockCount,
  StockLog,
  StockTxType,
  SupplyRequisition,
} from './types.ts';
import { currentFiscalYear, uid } from '../types/procurement.ts';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface InventoryStore {
  assets: InventoryAsset[];
  materials: InventoryMaterial[];
  stockLogs: StockLog[];
  requisitions: SupplyRequisition[];
  audits: AnnualAudit[];
  monthlyCounts: MonthlyStockCount[];
  borrows: AssetBorrowRecord[];
  repairs: AssetRepairRecord[];
  fyClosures: FiscalYearClosure[];
  loading: boolean;
  firestoreWarning: string | null;
  saveAsset: (asset: InventoryAsset) => Promise<void>;
  saveMaterial: (material: InventoryMaterial) => Promise<void>;
  recordStockTransaction: (input: {
    material: InventoryMaterial;
    type: StockTxType;
    quantity: number;
    unitPrice?: number;
    date: string;
    docNo?: string;
    referenceText: string;
    actorName: string;
    actorEmail?: string;
    requisitionId?: string;
    procurementRecordId?: string;
    notes?: string;
  }) => Promise<{ ok: boolean; docNo?: string; error?: string }>;
  saveRequisition: (req: SupplyRequisition) => Promise<void>;
  deleteRequisition: (id: string) => Promise<void>;
  saveAudit: (audit: AnnualAudit) => Promise<void>;
  saveMonthlyCount: (count: MonthlyStockCount) => Promise<void>;
  saveBorrow: (borrow: AssetBorrowRecord) => Promise<void>;
  saveRepair: (repair: AssetRepairRecord) => Promise<void>;
  closeFiscalYearAndRollover: (fromFY: string, toFY: string, actorName: string) => Promise<FiscalYearClosure>;
}

export function useInventoryStore(
  onNotify?: (msg: string) => void,
  onError?: (msg: string) => void,
): InventoryStore {
  const reportError = useCallback(
    (msg: string) => {
      if (onError) {
        onError(msg);
      } else {
        onNotify?.(msg);
      }
    },
    [onError, onNotify],
  );

  const [assets, setAssets] = useState<InventoryAsset[]>([]);
  const [materials, setMaterials] = useState<InventoryMaterial[]>([]);
  const [stockLogs, setStockLogs] = useState<StockLog[]>([]);
  const [requisitions, setRequisitions] = useState<SupplyRequisition[]>([]);
  const [audits, setAudits] = useState<AnnualAudit[]>([]);
  const [monthlyCounts, setMonthlyCounts] = useState<MonthlyStockCount[]>([]);
  const [borrows, setBorrows] = useState<AssetBorrowRecord[]>([]);
  const [repairs, setRepairs] = useState<AssetRepairRecord[]>([]);
  const [fyClosures, setFyClosures] = useState<FiscalYearClosure[]>([]);
  const [flags, setFlags] = useState({ a: false, m: false, l: false, r: false, u: false, mc: false, br: false, rp: false, fc: false });
  const [firestoreWarning, setFirestoreWarning] = useState<string | null>(null);

  const assetsRef = useRef(assets);
  const materialsRef = useRef(materials);
  const stockLogsRef = useRef(stockLogs);
  const requisitionsRef = useRef(requisitions);
  const auditsRef = useRef(audits);
  const monthlyCountsRef = useRef(monthlyCounts);
  const borrowsRef = useRef(borrows);
  const repairsRef = useRef(repairs);
  const fyClosuresRef = useRef(fyClosures);
  const flagsRef = useRef(flags);

  useEffect(() => {
    assetsRef.current = assets;
  }, [assets]);
  useEffect(() => {
    materialsRef.current = materials;
  }, [materials]);
  useEffect(() => {
    stockLogsRef.current = stockLogs;
  }, [stockLogs]);
  useEffect(() => {
    requisitionsRef.current = requisitions;
  }, [requisitions]);
  useEffect(() => {
    auditsRef.current = audits;
  }, [audits]);
  useEffect(() => {
    monthlyCountsRef.current = monthlyCounts;
  }, [monthlyCounts]);
  useEffect(() => {
    borrowsRef.current = borrows;
  }, [borrows]);
  useEffect(() => {
    repairsRef.current = repairs;
  }, [repairs]);
  useEffect(() => {
    fyClosuresRef.current = fyClosures;
  }, [fyClosures]);
  useEffect(() => {
    flagsRef.current = flags;
  }, [flags]);

  useEffect(() => {
    let alive = true;

    const handleErr = (err: unknown) => {
      if (!alive) return;
      const code = (err as { code?: string })?.code || '';
      if (code === 'permission-denied') {
        setFirestoreWarning('ยังไม่พบสิทธิ์อ่าน/เขียนฐานข้อมูลทะเบียนพัสดุใน Firestore Rules (แสดงผลโหมดชั่วคราวบนหน้าจอ)');
      } else {
        setFirestoreWarning('ไม่สามารถซิงค์ฐานข้อมูลทะเบียนพัสดุได้ในขณะนี้');
      }
    };

    const sub = <T extends { id: string }>(
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      refObj: React.MutableRefObject<T[]>,
      flagKey: keyof typeof flags,
      sorter: (x: T, y: T) => number,
    ) =>
      onSnapshot(
        collection(db, colName),
        (snap) => {
          if (!alive) return;
          const list: T[] = [];
          snap.forEach((d) => list.push({ ...(d.data() as T), id: d.id }));
          list.sort(sorter);
          refObj.current = list;
          setter(list);
          setFlags((f) => {
            const next = { ...f, [flagKey]: true };
            flagsRef.current = next;
            return next;
          });
        },
        (err) => {
          handleErr(err);
          if (alive) {
            setFlags((f) => {
              const next = { ...f, [flagKey]: true };
              flagsRef.current = next;
              return next;
            });
          }
        },
      );

    const unsubs = [
      sub<InventoryAsset>('inventory_assets', setAssets, assetsRef, 'a', (x, y) => (x.assetCode || '').localeCompare(y.assetCode || '', 'th')),
      sub<InventoryMaterial>('inventory_materials', setMaterials, materialsRef, 'm', (x, y) => (x.code || '').localeCompare(y.code || '', 'th')),
      sub<StockLog>('inventory_stock_logs', setStockLogs, stockLogsRef, 'l', (x, y) => (y.createdAt || y.date || '').localeCompare(x.createdAt || x.date || '')),
      sub<SupplyRequisition>('inventory_requisitions', setRequisitions, requisitionsRef, 'r', (x, y) => (y.createdAt || y.requestDate || '').localeCompare(x.createdAt || x.requestDate || '')),
      sub<AnnualAudit>('inventory_audits', setAudits, auditsRef, 'u', (x, y) => (y.fiscalYear || '').localeCompare(x.fiscalYear || '')),
      sub<MonthlyStockCount>('inventory_monthly_counts', setMonthlyCounts, monthlyCountsRef, 'mc', (x, y) => (y.monthKey || '').localeCompare(x.monthKey || '')),
      sub<AssetBorrowRecord>('inventory_borrows', setBorrows, borrowsRef, 'br', (x, y) => (y.createdAt || y.borrowDate || '').localeCompare(x.createdAt || x.borrowDate || '')),
      sub<AssetRepairRecord>('inventory_repairs', setRepairs, repairsRef, 'rp', (x, y) => (y.createdAt || y.reportDate || '').localeCompare(x.createdAt || x.reportDate || '')),
      sub<FiscalYearClosure>('inventory_fy_closures', setFyClosures, fyClosuresRef, 'fc', (x, y) => (y.closedAt || '').localeCompare(x.closedAt || '')),
    ];

    return () => {
      alive = false;
      for (const u of unsubs) u();
    };
  }, []);

  const loading = !(flags.a && flags.m && flags.l && flags.r && flags.u && flags.mc && flags.br && flags.rp && flags.fc);

  const saveAsset = useCallback(
    async (asset: InventoryAsset) => {
      const prev = assetsRef.current;
      const clean = stripUndefined({ ...asset, updatedAt: new Date().toISOString() });
      const next = (prev.some((x) => x.id === clean.id) ? prev.map((x) => (x.id === clean.id ? clean : x)) : [...prev, clean]).sort((x, y) =>
        (x.assetCode || '').localeCompare(y.assetCode || '', 'th'),
      );
      assetsRef.current = next;
      setAssets(next);
      try {
        void setDoc(doc(db, 'inventory_assets', clean.id), clean).catch((err) => {
          console.error('saveAsset error', err);
          assetsRef.current = prev;
          setAssets(prev);
          reportError('บันทึกครุภัณฑ์ลงฐานข้อมูลไม่สำเร็จ (ระบบคืนค่าเดิมแล้ว)');
        });
      } catch (err) {
        console.error('saveAsset sync error', err);
        assetsRef.current = prev;
        setAssets(prev);
        reportError('บันทึกครุภัณฑ์ลงฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const saveMaterial = useCallback(
    async (material: InventoryMaterial) => {
      const prev = materialsRef.current;
      const clean = stripUndefined({ ...material, updatedAt: new Date().toISOString() });
      const next = (prev.some((x) => x.id === clean.id) ? prev.map((x) => (x.id === clean.id ? clean : x)) : [...prev, clean]).sort((x, y) =>
        (x.code || '').localeCompare(y.code || '', 'th'),
      );
      materialsRef.current = next;
      setMaterials(next);
      try {
        void setDoc(doc(db, 'inventory_materials', clean.id), clean).catch((err) => {
          console.error('saveMaterial error', err);
          materialsRef.current = prev;
          setMaterials(prev);
          reportError('บันทึกข้อมูลวัสดุลงฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('saveMaterial sync error', err);
        materialsRef.current = prev;
        setMaterials(prev);
        reportError('บันทึกข้อมูลวัสดุลงฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const recordStockTransaction = useCallback(
    async (input: {
      material: InventoryMaterial;
      type: StockTxType;
      quantity: number;
      unitPrice?: number;
      date: string;
      docNo?: string;
      referenceText: string;
      actorName: string;
      actorEmail?: string;
      requisitionId?: string;
      procurementRecordId?: string;
      notes?: string;
    }): Promise<{ ok: boolean; docNo?: string; error?: string }> => {
      // C4: ใช้ข้อมูลล่าสุดจาก refs เสมอ กัน stale closure เวลารันในลูปเดียวกัน
      const curMat = materialsRef.current.find((m) => m.id === input.material.id) ?? input.material;
      const res = applyStockDelta(curMat.quantityOnHand, input.type, input.quantity);
      if (!res.valid) return { ok: false, error: res.error };

      const now = new Date().toISOString();
      const txFY = fiscalYearOfDate(input.date);
      const curFY = currentFiscalYear();
      const price = input.unitPrice !== undefined && input.unitPrice >= 0 ? input.unitPrice : curMat.unitPrice;
      const finalDocNo =
        input.docNo && input.docNo.trim()
          ? input.docNo.trim()
          : nextStockDocNo(
              stockLogsRef.current.map((l) => l.docNo),
              input.type,
              txFY,
            );
      const nextPrice = input.type === 'receive' && price > 0 ? price : curMat.unitPrice;

      // C7: ไม่นำ quantityOnHand ปัจจุบันไปเป็น openingBalances ของปีงบประมาณเก่า
      const shouldSeedOpening = Number(txFY) >= Number(curFY) && curMat.openingBalances?.[txFY] === undefined;
      const updatedMat: InventoryMaterial = stripUndefined({
        ...curMat,
        quantityOnHand: res.nextQty,
        unitPrice: nextPrice,
        openingBalances: {
          ...(curMat.openingBalances ?? {}),
          ...(shouldSeedOpening ? { [txFY]: curMat.quantityOnHand } : {}),
        },
        updatedAt: now,
      });

      const logPayload: StockLog & { previousBalance?: number; adjustDelta?: number } = {
        id: uid(),
        materialId: curMat.id,
        materialCode: curMat.code,
        materialName: curMat.name,
        unit: curMat.unit,
        type: input.type,
        date: input.date,
        fiscalYear: txFY,
        docNo: finalDocNo,
        referenceText: input.referenceText.trim(),
        quantity: input.quantity,
        unitPrice: price,
        totalPrice: round2(input.quantity * price),
        balanceAfter: res.nextQty,
        valueAfter: round2(res.nextQty * nextPrice),
        actorName: input.actorName,
        actorEmail: input.actorEmail,
        requisitionId: input.requisitionId,
        procurementRecordId: input.procurementRecordId,
        notes: (input.notes || '').trim(),
        createdAt: now,
        ...(input.type === 'adjust'
          ? {
              previousBalance: curMat.quantityOnHand,
              adjustDelta: round2(res.nextQty - curMat.quantityOnHand),
            }
          : {}),
      };
      const logEntry = stripUndefined(logPayload);

      const prevMats = materialsRef.current;
      const prevLogs = stockLogsRef.current;
      const nextMats = (
        prevMats.some((x) => x.id === updatedMat.id)
          ? prevMats.map((x) => (x.id === updatedMat.id ? updatedMat : x))
          : [...prevMats, updatedMat]
      ).sort((x, y) => (x.code || '').localeCompare(y.code || '', 'th'));
      const nextLogs = [logEntry, ...prevLogs];

      // อัปเดต ref ทันทีก่อน return เพื่อให้การเรียกครั้งถัดไปในลูปเดียวกันเห็นยอดใหม่และเลขเอกสารล่าสุด
      materialsRef.current = nextMats;
      stockLogsRef.current = nextLogs;
      setMaterials(nextMats);
      setStockLogs(nextLogs);

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'inventory_materials', updatedMat.id), updatedMat);
        batch.set(doc(db, 'inventory_stock_logs', logEntry.id), logEntry);
        void batch.commit().catch((err) => {
          console.error('recordStockTransaction error', err);
          materialsRef.current = prevMats;
          stockLogsRef.current = prevLogs;
          setMaterials(prevMats);
          setStockLogs(prevLogs);
          reportError('บันทึกรายการรับ-จ่ายลงฐานข้อมูลไม่สำเร็จ (ระบบคืนค่าเดิมแล้ว)');
        });
      } catch (err) {
        console.error('recordStockTransaction sync error', err);
        materialsRef.current = prevMats;
        stockLogsRef.current = prevLogs;
        setMaterials(prevMats);
        setStockLogs(prevLogs);
        reportError('บันทึกรายการรับ-จ่ายลงฐานข้อมูลไม่สำเร็จ');
        return { ok: false, error: 'บันทึกรายการรับ-จ่ายไม่สำเร็จ' };
      }

      return { ok: true, docNo: finalDocNo };
    },
    [reportError],
  );

  const saveRequisition = useCallback(
    async (req: SupplyRequisition) => {
      const prev = requisitionsRef.current;
      const clean = stripUndefined({ ...req, updatedAt: new Date().toISOString() });
      const next = (prev.some((x) => x.id === clean.id) ? prev.map((x) => (x.id === clean.id ? clean : x)) : [clean, ...prev]).sort((x, y) =>
        (y.createdAt || y.requestDate || '').localeCompare(x.createdAt || x.requestDate || ''),
      );
      requisitionsRef.current = next;
      setRequisitions(next);
      try {
        void setDoc(doc(db, 'inventory_requisitions', clean.id), clean).catch((err) => {
          console.error('saveRequisition error', err);
          requisitionsRef.current = prev;
          setRequisitions(prev);
          reportError('บันทึกใบเบิก/แจ้งซ่อมลงฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('saveRequisition sync error', err);
        requisitionsRef.current = prev;
        setRequisitions(prev);
        reportError('บันทึกใบเบิก/แจ้งซ่อมลงฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const deleteRequisition = useCallback(
    async (id: string) => {
      const prev = requisitionsRef.current;
      const next = prev.filter((x) => x.id !== id);
      requisitionsRef.current = next;
      setRequisitions(next);
      try {
        void deleteDoc(doc(db, 'inventory_requisitions', id)).catch((err) => {
          console.error('deleteRequisition error', err);
          requisitionsRef.current = prev;
          setRequisitions(prev);
          reportError('ลบคำขอไม่สำเร็จ');
        });
      } catch (err) {
        console.error('deleteRequisition sync error', err);
        requisitionsRef.current = prev;
        setRequisitions(prev);
        reportError('ลบคำขอไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const saveAudit = useCallback(
    async (audit: AnnualAudit) => {
      if (!flagsRef.current.u) {
        reportError('กำลังโหลดข้อมูลตรวจนับประจำปีเดิม กรุณารอสักครู่แล้วลองใหม่อีกครั้ง');
        return;
      }
      const prev = auditsRef.current;
      const clean = stripUndefined({ ...audit, updatedAt: new Date().toISOString() });
      const next = (prev.some((x) => x.id === clean.id) ? prev.map((x) => (x.id === clean.id ? clean : x)) : [...prev, clean]).sort((x, y) =>
        (y.fiscalYear || '').localeCompare(x.fiscalYear || ''),
      );
      auditsRef.current = next;
      setAudits(next);
      try {
        void setDoc(doc(db, 'inventory_audits', clean.id), clean).catch((err) => {
          console.error('saveAudit error', err);
          auditsRef.current = prev;
          setAudits(prev);
          reportError('บันทึกผลตรวจนับประจำปีไม่สำเร็จ');
        });
      } catch (err) {
        console.error('saveAudit sync error', err);
        auditsRef.current = prev;
        setAudits(prev);
        reportError('บันทึกผลตรวจนับประจำปีไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const saveMonthlyCount = useCallback(
    async (count: MonthlyStockCount) => {
      if (!flagsRef.current.mc) {
        reportError('กำลังโหลดข้อมูลตรวจนับรายเดือนเดิม กรุณารอสักครู่แล้วลองใหม่อีกครั้ง');
        return;
      }
      const prev = monthlyCountsRef.current;
      const clean = stripUndefined({ ...count, updatedAt: new Date().toISOString() });
      const next = (prev.some((x) => x.id === clean.id) ? prev.map((x) => (x.id === clean.id ? clean : x)) : [...prev, clean]).sort((x, y) =>
        (y.monthKey || '').localeCompare(x.monthKey || ''),
      );
      monthlyCountsRef.current = next;
      setMonthlyCounts(next);
      try {
        void setDoc(doc(db, 'inventory_monthly_counts', clean.id), clean).catch((err) => {
          console.error('saveMonthlyCount error', err);
          monthlyCountsRef.current = prev;
          setMonthlyCounts(prev);
          reportError('บันทึกผลตรวจนับรายเดือนลงฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('saveMonthlyCount sync error', err);
        monthlyCountsRef.current = prev;
        setMonthlyCounts(prev);
        reportError('บันทึกผลตรวจนับรายเดือนลงฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const saveBorrow = useCallback(
    async (borrow: AssetBorrowRecord) => {
      const prev = borrowsRef.current;
      const clean = stripUndefined({ ...borrow, updatedAt: new Date().toISOString() });
      const next = (prev.some((x) => x.id === clean.id) ? prev.map((x) => (x.id === clean.id ? clean : x)) : [clean, ...prev]).sort((x, y) =>
        (y.createdAt || y.borrowDate || '').localeCompare(x.createdAt || x.borrowDate || ''),
      );
      borrowsRef.current = next;
      setBorrows(next);
      try {
        void setDoc(doc(db, 'inventory_borrows', clean.id), clean).catch((err) => {
          console.error('saveBorrow error', err);
          borrowsRef.current = prev;
          setBorrows(prev);
          reportError('บันทึกยืม-คืนครุภัณฑ์ลงฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('saveBorrow sync error', err);
        borrowsRef.current = prev;
        setBorrows(prev);
        reportError('บันทึกยืม-คืนครุภัณฑ์ลงฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const saveRepair = useCallback(
    async (repair: AssetRepairRecord) => {
      const prev = repairsRef.current;
      const clean = stripUndefined({ ...repair, updatedAt: new Date().toISOString() });
      const next = (prev.some((x) => x.id === clean.id) ? prev.map((x) => (x.id === clean.id ? clean : x)) : [clean, ...prev]).sort((x, y) =>
        (y.createdAt || y.reportDate || '').localeCompare(x.createdAt || x.reportDate || ''),
      );
      repairsRef.current = next;
      setRepairs(next);
      try {
        void setDoc(doc(db, 'inventory_repairs', clean.id), clean).catch((err) => {
          console.error('saveRepair error', err);
          repairsRef.current = prev;
          setRepairs(prev);
          reportError('บันทึกประวัติซ่อมบำรุงลงฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('saveRepair sync error', err);
        repairsRef.current = prev;
        setRepairs(prev);
        reportError('บันทึกประวัติซ่อมบำรุงลงฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const closeFiscalYearAndRollover = useCallback(
    async (fromFY: string, toFY: string, actorName: string): Promise<FiscalYearClosure> => {
      if (!flagsRef.current.m || !flagsRef.current.l || !flagsRef.current.fc) {
        const msg = 'กำลังโหลดข้อมูลวัสดุและประวัติรับ-จ่ายเดิม กรุณารอสักครู่ก่อนปิดปีงบประมาณ';
        reportError(msg);
        throw new Error(msg);
      }

      const prevMaterials = materialsRef.current;
      const prevClosures = fyClosuresRef.current;
      const { snapshots, totalCarriedValue } = buildFiscalYearRolloverSnapshots(prevMaterials, stockLogsRef.current, fromFY);
      const now = new Date().toISOString();
      const closure: FiscalYearClosure = stripUndefined({
        id: `close_${fromFY}_to_${toFY}`,
        fromFiscalYear: fromFY,
        toFiscalYear: toFY,
        closedAt: now,
        closedBy: actorName,
        materialCount: snapshots.length,
        totalCarriedValue,
        snapshots,
      });

      const snapMap = new Map(snapshots.map((s) => [s.materialId, s.closingQty]));
      const updatedMaterials = prevMaterials.map((m) => {
        if (!snapMap.has(m.id)) return m;
        const closingQty = snapMap.get(m.id) ?? m.quantityOnHand;
        return stripUndefined({
          ...m,
          openingBalances: {
            ...(m.openingBalances ?? {}),
            [toFY]: closingQty,
          },
          updatedAt: now,
        });
      });

      const nextClosures = (
        prevClosures.some((x) => x.id === closure.id)
          ? prevClosures.map((x) => (x.id === closure.id ? closure : x))
          : [closure, ...prevClosures]
      ).sort((x, y) => (y.closedAt || '').localeCompare(x.closedAt || ''));

      materialsRef.current = updatedMaterials;
      fyClosuresRef.current = nextClosures;
      setMaterials(updatedMaterials);
      setFyClosures(nextClosures);

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'inventory_fy_closures', closure.id), closure);
        for (const m of updatedMaterials) {
          if (snapMap.has(m.id)) {
            batch.set(doc(db, 'inventory_materials', m.id), m);
          }
        }
        void batch.commit().catch((err) => {
          console.error('closeFiscalYearAndRollover error', err);
          materialsRef.current = prevMaterials;
          fyClosuresRef.current = prevClosures;
          setMaterials(prevMaterials);
          setFyClosures(prevClosures);
          reportError('บันทึกปิดปีงบประมาณลงฐานข้อมูลไม่สำเร็จ (ระบบคืนค่าเดิมแล้ว)');
        });
      } catch (err) {
        console.error('closeFiscalYearAndRollover sync error', err);
        materialsRef.current = prevMaterials;
        fyClosuresRef.current = prevClosures;
        setMaterials(prevMaterials);
        setFyClosures(prevClosures);
        reportError('บันทึกปิดปีงบประมาณลงฐานข้อมูลไม่สำเร็จ');
      }

      return closure;
    },
    [reportError],
  );

  return {
    assets,
    materials,
    stockLogs,
    requisitions,
    audits,
    monthlyCounts,
    borrows,
    repairs,
    fyClosures,
    loading,
    firestoreWarning,
    saveAsset,
    saveMaterial,
    recordStockTransaction,
    saveRequisition,
    deleteRequisition,
    saveAudit,
    saveMonthlyCount,
    saveBorrow,
    saveRepair,
    closeFiscalYearAndRollover,
  };
}

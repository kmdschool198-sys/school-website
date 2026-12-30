// ============================================================================
// ระบบงานพัสดุและจัดซื้อจัดจ้างครบวงจร — โรงเรียนบ้านคลองมดแดง
// รวม 7 งานหลักในหน้าเดียว (เชื่อม Firestore กลาง):
//   1. แดชบอร์ดภาพรวม (กราฟ Donut สถานะครุภัณฑ์ · กราฟรับ-จ่าย · % ตรวจประจำปี · แจ้งเตือน)
//   2. จัดซื้อจัดจ้าง & เบิกจ่าย 3 ช่วง (4 ประเภท · แยก 3 ไฟล์ Word)
//   3. ทะเบียนครุภัณฑ์ (QR สติ๊กเกอร์ · ยืม-คืน · ซ่อมบำรุง+ค่าซ่อม · ค่าเสื่อมราคา · จำหน่าย)
//   4. บัญชีวัสดุคงคลัง (ยกมา/รับ/จ่าย/คงเหลือ · ตรวจนับรายเดือน · ปิดปีงบยกยอด)
//   5. คำขอเบิกพัสดุ 3 ขั้น / แจ้งซ่อม / ขอเสนอจัดซื้อ (สำหรับครูทุกคน)
//   6. ตรวจนับพัสดุประจำปี (5 ขั้นตอน · เอกสารครบชุด 8 ฉบับตามระเบียบฯ)
//   7. ศูนย์พิมพ์เอกสารพัสดุ (21 แบบฟอร์มและรายงาน — พรีวิว · Word .docx · PDF)
// ============================================================================

import { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  FileText,
  Gauge,
  Package,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import SmartSchoolLayout from '../components/SmartSchoolLayout';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { toast } from '../components/GlobalToast';
import { canManageStaffUsers, useTeacherAuth } from '../utils/teacherAuth';
import { namesInclude } from '../utils/staffScope';
import { SCHOOL_NAME } from '../config/siteLinks';
import ProcurementModule from '../procurement/ProcurementModule.tsx';
import { useProcurementStore } from '../procurement/useProcurementStore.ts';
import { newRecordFromHistory } from '../procurement/utils/convenience.ts';
import { currentFiscalYear, emptyLineItem, type ProcurementRecord, uid } from '../procurement/types/procurement.ts';
import { formatMoney } from '../procurement/utils/thaiFormatters.ts';
import { useInventoryStore } from '../procurement/inventory/useInventoryStore.ts';
import { isLowStock, summarizeAssets } from '../procurement/inventory/inventoryUtils.ts';
import SuppliesDashboardTab, { type DashboardJumpTarget } from '../procurement/inventory/SuppliesDashboardTab.tsx';
import AssetsRegisterTab, { type AssetSubView } from '../procurement/inventory/AssetsRegisterTab.tsx';
import StockLedgerTab, { type StockSubView } from '../procurement/inventory/StockLedgerTab.tsx';
import RequisitionsTab from '../procurement/inventory/RequisitionsTab.tsx';
import AnnualAuditTab from '../procurement/inventory/AnnualAuditTab.tsx';
import DocumentPrintCenterTab from '../procurement/inventory/DocumentPrintCenterTab.tsx';
import type { SuppliesFormId } from '../procurement/inventory/suppliesFormsMeta.ts';
import ReceiveToInventoryModal from '../procurement/inventory/ReceiveToInventoryModal.tsx';
import type { SupplyRequisition } from '../procurement/inventory/types.ts';

type MainTab = 'dashboard' | 'procurement' | 'assets' | 'stock' | 'requisitions' | 'audit' | 'print_center';

export default function ProcurementPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) {
    return (
      <TeacherLoginGate
        title="📦 ระบบงานพัสดุและจัดซื้อจัดจ้างครบวงจร"
        subtitle={`แดชบอร์ด · จัดซื้อ 3 ช่วง · ครุภัณฑ์ QR/ยืม-คืน/ค่าเสื่อม · บัญชีวัสดุ/ปิดปียกยอด · ศูนย์พิมพ์ 21 ฟอร์ม (${SCHOOL_NAME})`}
      />
    );
  }
  return <ProcurementWorkspace auth={auth} />;
}

function ProcurementWorkspace({
  auth,
}: {
  auth: {
    name: string;
    email: string;
    role: 'owner' | 'admin' | 'editor' | 'teacher' | 'super';
    suppliesOfficer?: boolean;
  };
}) {
  const notify = useCallback((msg: string) => {
    toast.success(msg);
  }, []);
  const notifyError = useCallback((msg: string) => {
    toast.error(msg);
  }, []);

  const procurementStore = useProcurementStore(notify, notifyError);
  const inventoryStore = useInventoryStore(notify, notifyError);

  const [fiscalYear, setFiscalYear] = useState<string>(() => currentFiscalYear());
  const [mainTab, setMainTab] = useState<MainTab>('dashboard');
  const [assetSubInit, setAssetSubInit] = useState<{ view: AssetSubView; seq: number }>({ view: 'list', seq: 0 });
  const [stockSubInit, setStockSubInit] = useState<{ view: StockSubView; seq: number }>({ view: 'list', seq: 0 });
  const [printInit, setPrintInit] = useState<{ formId: SuppliesFormId | null; refId?: string; seq: number }>({ formId: null, seq: 0 });
  const [convertedDraft, setConvertedDraft] = useState<ProcurementRecord | null>(null);
  const [convertedFromReqId, setConvertedFromReqId] = useState<string | null>(null);
  const [receiveTarget, setReceiveTarget] = useState<ProcurementRecord | null>(null);

  const isAdmin = canManageStaffUsers(auth.role);
  const myEmail = (auth.email || '').trim().toLowerCase();

  // ซิงค์กติกาสิทธิ์ให้ตรงกับ firestore.rules 100% (C2)
  const canManageSupplies = useMemo(() => {
    if (isAdmin) return true;
    if (auth.suppliesOfficer) return true;
    const cfg = procurementStore.config;
    if (myEmail && (cfg.officerEmails ?? []).some((e) => e.trim().toLowerCase() === myEmail)) {
      return true;
    }
    return false;
  }, [isAdmin, auth.suppliesOfficer, procurementStore.config, myEmail]);

  const nameMatchedWithoutEmail = useMemo(() => {
    if (canManageSupplies) return false;
    const cfg = procurementStore.config;
    return namesInclude(
      [cfg.director.name, cfg.deputyDirector.name, cfg.headOfficer.name, cfg.officer.name],
      auth.name,
    );
  }, [canManageSupplies, procurementStore.config, auth.name]);

  const kpi = useMemo(() => {
    const assetStats = summarizeAssets(inventoryStore.assets, inventoryStore.borrows);
    const activeMats = inventoryStore.materials.filter((m) => !m.archived);
    const lowStockCount = activeMats.filter((m) => isLowStock(m)).length;
    const pendingReqs = inventoryStore.requisitions.filter((r) => r.status === 'pending' || r.status === 'approved').length;
    const pendingProc = procurementStore.records.filter((r) => r.approvalStatus === 'pending').length;
    return {
      procCount: procurementStore.records.length,
      pendingProc,
      assetItems: assetStats.totalItems,
      assetValue: assetStats.totalValue,
      assetIssue: assetStats.repairingCount + assetStats.damagedCount,
      materialCount: activeMats.length,
      lowStockCount,
      pendingReqs,
    };
  }, [procurementStore.records, inventoryStore.assets, inventoryStore.borrows, inventoryStore.materials, inventoryStore.requisitions]);

  const handleJump = useCallback((target: DashboardJumpTarget) => {
    if (target.tab === 'assets' && target.subView) {
      setAssetSubInit((p) => ({ view: target.subView as AssetSubView, seq: p.seq + 1 }));
    } else if (target.tab === 'stock' && target.subView) {
      setStockSubInit((p) => ({ view: target.subView as StockSubView, seq: p.seq + 1 }));
    } else if (target.tab === 'print_center') {
      setPrintInit((p) => ({ formId: null, seq: p.seq + 1 }));
    }
    setMainTab(target.tab);
  }, []);

  const handleOpenPrintForm = useCallback((formId: string, refId?: string) => {
    setPrintInit((p) => ({ formId: formId as SuppliesFormId, refId, seq: p.seq + 1 }));
    setMainTab('print_center');
  }, []);

  const handleConvertReqToProcurement = useCallback(
    (req: SupplyRequisition) => {
      const cfg = procurementStore.config;
      const type = req.kind === 'repair' ? 'HIRE' : 'BUY';
      const base = newRecordFromHistory(cfg, type, procurementStore.records);
      const items =
        req.kind === 'repair'
          ? [
              {
                ...emptyLineItem('SERVICE'),
                id: uid(),
                description: `ค่าซ่อมแซม${req.assetName || 'ครุภัณฑ์'} (${req.assetCode || '-'}) — ${req.damageDetail || req.purpose}`,
                quantity: 1,
                unit: 'งาน',
                unitPrice: 0,
              },
            ]
          : req.items.map((it) => ({
              ...emptyLineItem('MATERIAL'),
              id: uid(),
              description: it.description,
              quantity: it.quantity,
              unit: it.unit || 'ชิ้น',
              unitPrice: it.estimatedPrice || 0,
            }));

      const draft: ProcurementRecord = {
        ...base,
        title: req.kind === 'repair' ? `ซ่อมแซม${req.assetName || 'ครุภัณฑ์'}` : req.purpose || `วัสดุตามใบขอ ${req.reqNo}`,
        reason: req.purpose || 'ใช้ปฏิบัติราชการ',
        requester: { name: req.requesterName, position: req.requesterPosition || `ครู${cfg.schoolName}` },
        items: items.length > 0 ? items : base.items,
        note: `สร้างจากคำขอเลขที่ ${req.reqNo}`,
        approvalStatus: 'draft',
        createdByEmail: myEmail,
        createdByName: auth.name,
      };
      setConvertedDraft(draft);
      setConvertedFromReqId(req.id);
      setMainTab('procurement');
      toast.info(`สร้างร่างชุดจัดซื้อจัดจ้างจาก ${req.reqNo} แล้ว กรุณาตรวจสอบรายละเอียดและบันทึก`);
    },
    [procurementStore.config, procurementStore.records, myEmail, auth.name],
  );

  // H12: เมื่อบันทึกชุดจัดซื้อที่แปลงมาจากคำขอซื้อ/แจ้งซ่อม ให้อัปเดตคำขอต้นทางด้วย linkedProcurementId + status: 'approved'
  const handleRecordSaved = useCallback(
    (rec: ProcurementRecord) => {
      if (!convertedFromReqId) return;
      const target = inventoryStore.requisitions.find((r) => r.id === convertedFromReqId);
      if (target) {
        void inventoryStore.saveRequisition({
          ...target,
          linkedProcurementId: rec.id,
          status: target.status === 'pending' ? 'approved' : target.status,
          approverName: target.approverName || auth.name,
          approvedAt: target.approvedAt || new Date().toISOString(),
        });
      }
      setConvertedFromReqId(null);
    },
    [convertedFromReqId, inventoryStore, auth.name],
  );

  const tabs: Array<{ id: MainTab; label: string; icon: React.ReactNode; badge?: number; badgeColor?: string }> = [
    { id: 'dashboard', label: 'แดชบอร์ดภาพรวม', icon: <Gauge size={16} /> },
    {
      id: 'procurement',
      label: 'จัดซื้อจัดจ้าง (3 ช่วง)',
      icon: <FileText size={16} />,
      badge: kpi.pendingProc || undefined,
      badgeColor: '#D97706',
    },
    {
      id: 'assets',
      label: 'ทะเบียนครุภัณฑ์ & ยืม/เสื่อม',
      icon: <Package size={16} />,
      badge: kpi.assetIssue || undefined,
      badgeColor: '#B45309',
    },
    {
      id: 'stock',
      label: 'บัญชีวัสดุ & ปิดปียกยอด',
      icon: <Boxes size={16} />,
      badge: kpi.lowStockCount || undefined,
      badgeColor: '#DC2626',
    },
    {
      id: 'requisitions',
      label: 'ใบเบิก 3 ขั้น / แจ้งซ่อม',
      icon: <ClipboardList size={16} />,
      badge: kpi.pendingReqs || undefined,
      badgeColor: '#EA580C',
    },
    {
      id: 'audit',
      label: 'ตรวจประจำปี (8 เอกสาร)',
      icon: <ClipboardCheck size={16} />,
    },
    {
      id: 'print_center',
      label: 'ศูนย์พิมพ์ 21 ฟอร์ม',
      icon: <Printer size={16} />,
    },
  ];

  const receiveVendorName = receiveTarget
    ? procurementStore.vendors.find((v) => v.id === receiveTarget.vendorId)?.name ||
      receiveTarget.advancePayer?.name ||
      ''
    : '';

  return (
    <SmartSchoolLayout pageTitle="ระบบงานพัสดุและจัดซื้อจัดจ้างครบวงจร">
      {/* Top Executive Banner */}
      <div
        className="no-print"
        style={{
          background: 'linear-gradient(135deg, #0F766E 0%, #115E59 55%, #1E293B 100%)',
          borderRadius: 18,
          padding: '18px 22px',
          color: '#FFFFFF',
          marginBottom: 14,
          boxShadow: '0 8px 22px rgba(15,118,110,0.2)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: '1.16rem', fontWeight: 900, display: 'flex', alignItems: 'center', gap: 8 }}>
              📦 ระบบทะเบียนคุมวัสดุ ครุภัณฑ์ และจัดซื้อจัดจ้างครบวงจร
            </div>
            <div style={{ fontSize: '0.81rem', opacity: 0.92, marginTop: 3 }}>
              {procurementStore.config.schoolName} · จัดซื้อ 3 ช่วง · บัญชีวัสดุ/ตรวจนับรายเดือน/ปิดปียกยอด · ยืม-คืน/ซ่อม/ค่าเสื่อม · ศูนย์พิมพ์ 21 ฟอร์ม
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(255,255,255,0.14)', border: '1px solid rgba(255,255,255,0.28)', borderRadius: 999, padding: '4px 10px', fontSize: '0.78rem', fontWeight: 800 }}>
              <span>ปีงบประมาณ</span>
              <select
                value={fiscalYear}
                onChange={(e) => setFiscalYear(e.target.value)}
                aria-label="เลือกปีงบประมาณ"
                style={{ background: '#FFFFFF', color: '#0F172A', border: 'none', borderRadius: 999, padding: '2px 8px', fontWeight: 900, fontSize: '0.78rem', cursor: 'pointer' }}
              >
                {['2568', '2569', '2570', '2571'].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <span
              style={{
                background: canManageSupplies ? 'rgba(16,185,129,0.22)' : 'rgba(255,255,255,0.16)',
                border: '1px solid rgba(255,255,255,0.32)',
                borderRadius: 999,
                padding: '5px 12px',
                fontSize: '0.75rem',
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <ShieldCheck size={14} />
              {canManageSupplies ? 'สิทธิ์ผู้ดูแล/เจ้าหน้าที่พัสดุ' : 'สิทธิ์ครูผู้สอน (เบิกพัสดุ · แจ้งซ่อม · ร่างจัดซื้อ)'}
            </span>
          </div>
        </div>

        {/* Executive KPI Strip */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: 10,
            marginTop: 14,
          }}
        >
          <BannerStat label="ชุดจัดซื้อจัดจ้าง" value={`${kpi.procCount} ชุด`} sub={kpi.pendingProc ? `รออนุมัติ ${kpi.pendingProc} ชุด` : 'พร้อมพิมพ์ 3 ช่วง'} />
          <BannerStat label="ครุภัณฑ์ในทะเบียน" value={`${kpi.assetItems} รายการ`} sub={`มูลค่า ${formatMoney(kpi.assetValue)} บ.`} />
          <BannerStat label="วัสดุคงคลัง" value={`${kpi.materialCount} รายการ`} sub={kpi.lowStockCount ? `ใกล้หมด ${kpi.lowStockCount} รายการ` : 'สต็อกปกติ'} />
          <BannerStat label="ใบเบิก/แจ้งซ่อมรอทำ" value={`${kpi.pendingReqs} รายการ`} sub={kpi.assetIssue ? `ครุภัณฑ์ซ่อม/ชำรุด ${kpi.assetIssue}` : 'ไม่มีงานค้าง'} />
        </div>
      </div>

      {/* Firestore rules notice (shown if read/sync returned error in either store) */}
      {(procurementStore.firestoreWarning || inventoryStore.firestoreWarning) && (
        <div
          className="no-print"
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 12,
            background: '#FFFBEB',
            border: '1px solid #FDE68A',
            color: '#92400E',
            fontSize: '0.82rem',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <AlertTriangle size={16} color="#D97706" style={{ flexShrink: 0 }} />
          <span>{procurementStore.firestoreWarning || inventoryStore.firestoreWarning}</span>
        </div>
      )}

      {/* Informative notice when user's name matches officer/director in config but email is not yet in officerEmails */}
      {nameMatchedWithoutEmail && (
        <div
          className="no-print"
          style={{
            marginBottom: 14,
            padding: '10px 14px',
            borderRadius: 12,
            background: '#EFF6FF',
            border: '1px solid #BFDBFE',
            color: '#1E40AF',
            fontSize: '0.82rem',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <ShieldCheck size={16} color="#2563EB" style={{ flexShrink: 0 }} />
          <span>
            ชื่อของคุณตรงกับรายชื่อกรรมการ/เจ้าหน้าที่พัสดุ แต่ยังไม่ได้เพิ่มอีเมล{' '}
            <strong>{auth.email || '(ไม่มีอีเมล)'}</strong> ใน <code>officerEmails</code> หรือเปิดสิทธิ์ <code>suppliesOfficer</code>{' '}
            กรุณาแจ้งผู้ดูแลระบบ (Admin) เพิ่มอีเมลในหน้าตั้งค่าเพื่อให้สิทธิ์บันทึกข้อมูลตรงกับ Firestore Rules
          </span>
        </div>
      )}

      {/* Main 7-Tab Bar */}
      <nav
        className="no-print"
        aria-label="หมวดหมู่งานพัสดุ"
        style={{
          display: 'flex',
          gap: 5,
          overflowX: 'auto',
          padding: 6,
          marginBottom: 16,
          background: '#FFFFFF',
          borderRadius: 14,
          border: '1px solid #E2E8F0',
          boxShadow: '0 2px 8px rgba(15,23,42,0.04)',
        }}
      >
        {tabs.map((t) => {
          const active = mainTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                if (t.id === 'print_center') {
                  setPrintInit((p) => ({ formId: null, seq: p.seq + 1 }));
                }
                setMainTab(t.id);
              }}
              style={{
                flexShrink: 0,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '8px 12px',
                borderRadius: 10,
                border: 'none',
                background: active ? '#0F766E' : 'transparent',
                color: active ? '#FFFFFF' : '#334155',
                fontWeight: active ? 800 : 700,
                fontSize: '0.82rem',
                cursor: 'pointer',
                transition: 'background 0.15s, color 0.15s',
              }}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.badge !== undefined && t.badge > 0 && (
                <span
                  style={{
                    background: active ? 'rgba(255,255,255,0.24)' : t.badgeColor || '#DC2626',
                    color: '#FFFFFF',
                    fontSize: '0.68rem',
                    fontWeight: 900,
                    padding: '1px 6px',
                    borderRadius: 999,
                  }}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Active Tab Content */}
      {mainTab === 'dashboard' && (
        <SuppliesDashboardTab
          fiscalYear={fiscalYear}
          inventoryStore={inventoryStore}
          procurementRecords={procurementStore.records}
          canManage={canManageSupplies}
          onJump={handleJump}
        />
      )}

      {mainTab === 'procurement' && (
        <div className="proc-scope">
          <ProcurementModule
            store={procurementStore}
            canManage={canManageSupplies}
            isAdmin={isAdmin}
            currentUser={{ name: auth.name, email: auth.email }}
            initialDraft={convertedDraft}
            onClearInitialDraft={() => setConvertedDraft(null)}
            onRecordSaved={handleRecordSaved}
            onReceiveToInventory={(record) => setReceiveTarget(record)}
            onNotify={notify}
          />
        </div>
      )}

      {mainTab === 'assets' && (
        <AssetsRegisterTab
          key={`assets-${assetSubInit.seq}`}
          store={inventoryStore}
          config={procurementStore.config}
          fiscalYear={fiscalYear}
          initialSubView={assetSubInit.view}
          canManage={canManageSupplies}
          currentUser={{ name: auth.name, email: auth.email }}
          onOpenPrintForm={handleOpenPrintForm}
          onNotify={notify}
        />
      )}

      {mainTab === 'stock' && (
        <StockLedgerTab
          key={`stock-${stockSubInit.seq}`}
          store={inventoryStore}
          config={procurementStore.config}
          fiscalYear={fiscalYear}
          initialSubView={stockSubInit.view}
          canManage={canManageSupplies}
          currentUser={{ name: auth.name, email: auth.email }}
          onNotify={notify}
        />
      )}

      {mainTab === 'requisitions' && (
        <RequisitionsTab
          store={inventoryStore}
          config={procurementStore.config}
          canManage={canManageSupplies}
          currentUser={{ name: auth.name, email: auth.email }}
          onConvertToProcurement={handleConvertReqToProcurement}
          onNotify={notify}
        />
      )}

      {mainTab === 'audit' && (
        <AnnualAuditTab
          key={fiscalYear}
          store={inventoryStore}
          config={procurementStore.config}
          fiscalYear={fiscalYear}
          onChangeFiscalYear={setFiscalYear}
          canManage={canManageSupplies}
          currentUser={{ name: auth.name, email: auth.email }}
          onNotify={notify}
        />
      )}

      {mainTab === 'print_center' && (
        <DocumentPrintCenterTab
          key={`print-${printInit.seq}`}
          store={inventoryStore}
          config={procurementStore.config}
          fiscalYear={fiscalYear}
          initialFormId={printInit.formId}
          initialRefId={printInit.refId}
          onJumpProcurement={() => setMainTab('procurement')}
        />
      )}

      {/* Bridge Modal: Receive purchased items into Stock or Assets */}
      {receiveTarget && (
        <ReceiveToInventoryModal
          record={receiveTarget}
          vendorName={receiveVendorName}
          inventoryStore={inventoryStore}
          currentUser={{ name: auth.name, email: auth.email }}
          onClose={() => setReceiveTarget(null)}
          onCompleted={async ({ materialsAdded, assetsAdded }) => {
            await procurementStore.saveRecord({ ...receiveTarget, syncedToInventory: true });
            setReceiveTarget(null);
            toast.success(
              `รับเข้าคลังเรียบร้อยแล้ว (วัสดุ ${materialsAdded} รายการ, ครุภัณฑ์ ${assetsAdded} รายการ)`,
            );
          }}
        />
      )}
    </SmartSchoolLayout>
  );
}

function BannerStat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div
      style={{
        background: 'rgba(255,255,255,0.12)',
        border: '1px solid rgba(255,255,255,0.18)',
        borderRadius: 12,
        padding: '10px 14px',
      }}
    >
      <div style={{ fontSize: '0.73rem', opacity: 0.88, fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: '1.16rem', fontWeight: 900, marginTop: 2 }}>{value}</div>
      <div style={{ fontSize: '0.7rem', opacity: 0.85, marginTop: 1 }}>{sub}</div>
    </div>
  );
}

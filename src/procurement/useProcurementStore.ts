// ============================================================================
// Firestore Real-time Store สำหรับระบบจัดซื้อจัดจ้าง (3 ช่วง)
// - อ่านอย่างเดียวตอนเปิดหน้า (ห้ามเขียนตอนโหลด)
// - stripUndefined ก่อนบันทึกทุกครั้ง (รวมทั้งสมาชิก undefined ใน Array)
// - กันเอกสารเกิน 1 MiB (Firestore limit)
// - Rollback state เมื่อ Firestore ปฏิเสธการเขียน (permission-denied / invalid-argument)
// - ผสานรายชื่อครูจากทะเบียนบุคลากร (personnel) อัตโนมัติ
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { usePersonnel } from '../utils/usePersonnel';
import {
  DEFAULT_SCHOOL_CONFIG,
  type Person,
  type ProcurementRecord,
  type Project,
  type SchoolConfig,
  type Vendor,
} from './types/procurement.ts';

const MAX_DOC_BYTES = 950_000;

/**
 * ลบค่า undefined แบบ recursive เพื่อให้ Firestore setDoc ไม่โยน error
 * - สำหรับ Array: แปลงสมาชิกที่เป็น undefined เป็น '' (string ว่าง) เพื่อรักษาดัชนีของ Array แบบ evalMeans
 *   โดยไม่มีทางเหลือ undefined อยู่ใน Array ให้ Firebase SDK v12 throw synchronous error
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    const out = new Array(value.length);
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      out[i] = item === undefined ? '' : stripUndefined(item);
    }
    return out as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

function estimateBytes(data: unknown): number {
  try {
    return new Blob([JSON.stringify(data)]).size;
  } catch {
    return JSON.stringify(data).length * 2;
  }
}

export interface ProcurementStore {
  config: SchoolConfig;
  records: ProcurementRecord[];
  projects: Project[];
  vendors: Vendor[];
  loading: boolean;
  firestoreWarning: string;
  saveConfig: (next: SchoolConfig) => Promise<void>;
  saveRecord: (record: ProcurementRecord) => Promise<ProcurementRecord>;
  deleteRecord: (id: string) => Promise<void>;
  saveProject: (project: Project) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  saveVendor: (vendor: Vendor) => Promise<void>;
  deleteVendor: (id: string) => Promise<void>;
  importBundle: (bundle: {
    config?: Partial<SchoolConfig>;
    projects: Project[];
    vendors: Vendor[];
    records: ProcurementRecord[];
  }) => Promise<void>;
}

export function useProcurementStore(
  onNotify?: (msg: string) => void,
  onError?: (msg: string) => void,
): ProcurementStore {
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

  const personnel = usePersonnel();
  const [rawConfig, setRawConfig] = useState<SchoolConfig>(DEFAULT_SCHOOL_CONFIG);
  const [records, setRecords] = useState<ProcurementRecord[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loadedFlags, setLoadedFlags] = useState({ config: false, records: false, projects: false, vendors: false });
  const [firestoreWarning, setFirestoreWarning] = useState('');

  const rawConfigRef = useRef(rawConfig);
  const recordsRef = useRef(records);
  const projectsRef = useRef(projects);
  const vendorsRef = useRef(vendors);
  const loadedFlagsRef = useRef(loadedFlags);

  useEffect(() => {
    rawConfigRef.current = rawConfig;
  }, [rawConfig]);
  useEffect(() => {
    recordsRef.current = records;
  }, [records]);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  useEffect(() => {
    vendorsRef.current = vendors;
  }, [vendors]);
  useEffect(() => {
    loadedFlagsRef.current = loadedFlags;
  }, [loadedFlags]);

  // ผสานรายชื่อครูจากทะเบียนบุคลากร (personnel) เข้ากับ config.teachers โดยไม่ซ้ำ
  const config = useMemo<SchoolConfig>(() => {
    const base = { ...DEFAULT_SCHOOL_CONFIG, ...rawConfig };
    const seen = new Set<string>();
    const mergedTeachers: Person[] = [];
    const addPerson = (p: Person) => {
      const key = p.name.trim();
      if (!key || seen.has(key)) return;
      seen.add(key);
      mergedTeachers.push({ name: key, position: p.position || 'ครู' });
    };
    for (const p of personnel) {
      if (p.category !== 'support' && p.name) {
        addPerson({ name: p.name, position: p.position || 'ครู' });
      }
    }
    for (const t of base.teachers ?? []) addPerson(t);
    return { ...base, teachers: mergedTeachers };
  }, [rawConfig, personnel]);

  useEffect(() => {
    let alive = true;
    const handleErr = (err: unknown) => {
      if (!alive) return;
      const code = (err as { code?: string })?.code || '';
      if (code === 'permission-denied') {
        setFirestoreWarning('ยังไม่พบสิทธิ์อ่าน/เขียนฐานข้อมูลพัสดุใน Firestore Rules (แสดงผลโหมดชั่วคราวบนหน้าจอ)');
      } else {
        setFirestoreWarning('ไม่สามารถซิงค์ฐานข้อมูลพัสดุได้ในขณะนี้');
      }
    };

    const unsubConfig = onSnapshot(
      doc(db, 'config', 'procurement_settings'),
      (snap) => {
        if (!alive) return;
        if (snap.exists()) {
          const next = { ...DEFAULT_SCHOOL_CONFIG, ...(snap.data() as Partial<SchoolConfig>) };
          rawConfigRef.current = next;
          setRawConfig(next);
        }
        setLoadedFlags((f) => {
          const next = { ...f, config: true };
          loadedFlagsRef.current = next;
          return next;
        });
      },
      (err) => {
        handleErr(err);
        if (alive) {
          setLoadedFlags((f) => {
            const next = { ...f, config: true };
            loadedFlagsRef.current = next;
            return next;
          });
        }
      },
    );

    const unsubRecords = onSnapshot(
      collection(db, 'procurement_records'),
      (snap) => {
        if (!alive) return;
        const list: ProcurementRecord[] = [];
        snap.forEach((d) => list.push({ ...(d.data() as ProcurementRecord), id: d.id }));
        list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        recordsRef.current = list;
        setRecords(list);
        setLoadedFlags((f) => {
          const next = { ...f, records: true };
          loadedFlagsRef.current = next;
          return next;
        });
      },
      (err) => {
        handleErr(err);
        if (alive) {
          setLoadedFlags((f) => {
            const next = { ...f, records: true };
            loadedFlagsRef.current = next;
            return next;
          });
        }
      },
    );

    const unsubProjects = onSnapshot(
      collection(db, 'procurement_projects'),
      (snap) => {
        if (!alive) return;
        const list: Project[] = [];
        snap.forEach((d) => list.push({ ...(d.data() as Project), id: d.id }));
        list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'th'));
        projectsRef.current = list;
        setProjects(list);
        setLoadedFlags((f) => {
          const next = { ...f, projects: true };
          loadedFlagsRef.current = next;
          return next;
        });
      },
      (err) => {
        handleErr(err);
        if (alive) {
          setLoadedFlags((f) => {
            const next = { ...f, projects: true };
            loadedFlagsRef.current = next;
            return next;
          });
        }
      },
    );

    const unsubVendors = onSnapshot(
      collection(db, 'procurement_vendors'),
      (snap) => {
        if (!alive) return;
        const list: Vendor[] = [];
        snap.forEach((d) => list.push({ ...(d.data() as Vendor), id: d.id }));
        list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'th'));
        vendorsRef.current = list;
        setVendors(list);
        setLoadedFlags((f) => {
          const next = { ...f, vendors: true };
          loadedFlagsRef.current = next;
          return next;
        });
      },
      (err) => {
        handleErr(err);
        if (alive) {
          setLoadedFlags((f) => {
            const next = { ...f, vendors: true };
            loadedFlagsRef.current = next;
            return next;
          });
        }
      },
    );

    return () => {
      alive = false;
      unsubConfig();
      unsubRecords();
      unsubProjects();
      unsubVendors();
    };
  }, []);

  const loading = !(loadedFlags.config && loadedFlags.records && loadedFlags.projects && loadedFlags.vendors);

  const saveConfig = useCallback(
    async (next: SchoolConfig) => {
      if (!loadedFlagsRef.current.config) {
        reportError('กำลังโหลดข้อมูลการตั้งค่าเดิม กรุณารอสักครู่แล้วลองใหม่อีกครั้ง');
        return;
      }
      const prev = rawConfigRef.current;
      const clean = stripUndefined(next);
      rawConfigRef.current = clean;
      setRawConfig(clean);
      try {
        void setDoc(doc(db, 'config', 'procurement_settings'), clean, { merge: true }).catch((err) => {
          console.error('saveConfig error', err);
          rawConfigRef.current = prev;
          setRawConfig(prev);
          reportError('บันทึกการตั้งค่าลงฐานข้อมูลไม่สำเร็จ (ตรวจสอบสิทธิ์แอดมิน/กฎ Firestore)');
        });
      } catch (err) {
        console.error('saveConfig sync error', err);
        rawConfigRef.current = prev;
        setRawConfig(prev);
        reportError('บันทึกการตั้งค่าลงฐานข้อมูลไม่สำเร็จ (ข้อมูลไม่ถูกต้อง)');
      }
    },
    [reportError],
  );

  const saveRecord = useCallback(
    async (record: ProcurementRecord): Promise<ProcurementRecord> => {
      const next: ProcurementRecord = stripUndefined({ ...record, updatedAt: new Date().toISOString() });
      const size = estimateBytes(next);
      if (size > MAX_DOC_BYTES) {
        reportError(`ไฟล์แนบในชุดเอกสารนี้ใหญ่เกินขีดจำกัดฐานข้อมูล (${Math.round(size / 1024)} KB / 950 KB) กรุณาลดจำนวนภาพ`);
        throw new Error('Document exceeds Firestore 1 MiB size limit');
      }
      const prev = recordsRef.current;
      const updated = prev.some((x) => x.id === next.id)
        ? prev.map((x) => (x.id === next.id ? next : x))
        : [next, ...prev];
      recordsRef.current = updated;
      setRecords(updated);
      try {
        void setDoc(doc(db, 'procurement_records', next.id), next).catch((err) => {
          console.error('saveRecord error', err);
          recordsRef.current = prev;
          setRecords(prev);
          reportError('บันทึกชุดเอกสารลงฐานข้อมูลไม่สำเร็จ (ระบบคืนค่าเดิมแล้ว)');
        });
      } catch (err) {
        console.error('saveRecord sync error', err);
        recordsRef.current = prev;
        setRecords(prev);
        reportError('บันทึกชุดเอกสารลงฐานข้อมูลไม่สำเร็จ (พบข้อมูลที่ไม่รองรับ)');
        throw err;
      }
      return next;
    },
    [reportError],
  );

  const deleteRecord = useCallback(
    async (id: string) => {
      const prev = recordsRef.current;
      const updated = prev.filter((x) => x.id !== id);
      recordsRef.current = updated;
      setRecords(updated);
      try {
        void deleteDoc(doc(db, 'procurement_records', id)).catch((err) => {
          console.error('deleteRecord error', err);
          recordsRef.current = prev;
          setRecords(prev);
          reportError('ลบชุดเอกสารจากฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('deleteRecord sync error', err);
        recordsRef.current = prev;
        setRecords(prev);
        reportError('ลบชุดเอกสารจากฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const saveProject = useCallback(
    async (project: Project) => {
      const prev = projectsRef.current;
      const clean = stripUndefined(project);
      const updated = prev.some((x) => x.id === clean.id)
        ? prev.map((x) => (x.id === clean.id ? clean : x))
        : [...prev, clean];
      projectsRef.current = updated;
      setProjects(updated);
      try {
        void setDoc(doc(db, 'procurement_projects', clean.id), clean).catch((err) => {
          console.error('saveProject error', err);
          projectsRef.current = prev;
          setProjects(prev);
          reportError('บันทึกโครงการลงฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('saveProject sync error', err);
        projectsRef.current = prev;
        setProjects(prev);
        reportError('บันทึกโครงการลงฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const deleteProject = useCallback(
    async (id: string) => {
      const prev = projectsRef.current;
      const updated = prev.filter((x) => x.id !== id);
      projectsRef.current = updated;
      setProjects(updated);
      try {
        void deleteDoc(doc(db, 'procurement_projects', id)).catch((err) => {
          console.error('deleteProject error', err);
          projectsRef.current = prev;
          setProjects(prev);
          reportError('ลบโครงการจากฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('deleteProject sync error', err);
        projectsRef.current = prev;
        setProjects(prev);
        reportError('ลบโครงการจากฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const saveVendor = useCallback(
    async (vendor: Vendor) => {
      const prev = vendorsRef.current;
      const clean = stripUndefined(vendor);
      const updated = prev.some((x) => x.id === clean.id)
        ? prev.map((x) => (x.id === clean.id ? clean : x))
        : [...prev, clean];
      vendorsRef.current = updated;
      setVendors(updated);
      try {
        void setDoc(doc(db, 'procurement_vendors', clean.id), clean).catch((err) => {
          console.error('saveVendor error', err);
          vendorsRef.current = prev;
          setVendors(prev);
          reportError('บันทึกข้อมูลผู้ขายลงฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('saveVendor sync error', err);
        vendorsRef.current = prev;
        setVendors(prev);
        reportError('บันทึกข้อมูลผู้ขายลงฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const deleteVendor = useCallback(
    async (id: string) => {
      const prev = vendorsRef.current;
      const updated = prev.filter((x) => x.id !== id);
      vendorsRef.current = updated;
      setVendors(updated);
      try {
        void deleteDoc(doc(db, 'procurement_vendors', id)).catch((err) => {
          console.error('deleteVendor error', err);
          vendorsRef.current = prev;
          setVendors(prev);
          reportError('ลบข้อมูลผู้ขายจากฐานข้อมูลไม่สำเร็จ');
        });
      } catch (err) {
        console.error('deleteVendor sync error', err);
        vendorsRef.current = prev;
        setVendors(prev);
        reportError('ลบข้อมูลผู้ขายจากฐานข้อมูลไม่สำเร็จ');
      }
    },
    [reportError],
  );

  const importBundle = useCallback(
    async (bundle: { config?: Partial<SchoolConfig>; projects: Project[]; vendors: Vendor[]; records: ProcurementRecord[] }) => {
      if (bundle.config) {
        await saveConfig({ ...DEFAULT_SCHOOL_CONFIG, ...bundle.config });
      }
      for (const p of bundle.projects) await saveProject(p);
      for (const v of bundle.vendors) await saveVendor(v);
      for (const r of bundle.records) await saveRecord(r);
    },
    [saveConfig, saveProject, saveVendor, saveRecord],
  );

  return {
    config,
    records,
    projects,
    vendors,
    loading,
    firestoreWarning,
    saveConfig,
    saveRecord,
    deleteRecord,
    saveProject,
    deleteProject,
    saveVendor,
    deleteVendor,
    importBundle,
  };
}

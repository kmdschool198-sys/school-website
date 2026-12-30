// ============================================================================
// Firestore Real-time Store สำหรับระบบจัดซื้อจัดจ้าง (3 ช่วง)
// - อ่านอย่างเดียวตอนเปิดหน้า (ห้ามเขียนตอนโหลด)
// - stripUndefined ก่อนบันทึกทุกครั้ง (รวมทั้งสมาชิก undefined ใน Array)
// - กันเอกสารเกิน 1 MiB (Firestore limit)
// - Rollback state เมื่อ Firestore ปฏิเสธการเขียน (permission-denied / invalid-argument)
// - ผสานรายชื่อครูจากทะเบียนบุคลากร (personnel) อัตโนมัติ
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, deleteDoc, doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { usePersonnel } from '../utils/usePersonnel';
import { normalizePersonName } from '../utils/staffScope';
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
  loadPrivateIdCard: (recordId: string) => Promise<string>;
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

  // ผสานรายชื่อครูจากทะเบียนบุคลากร (personnel) เข้ากับ config.teachers โดยไม่ซ้ำ (normalize คำนำหน้า/ช่องว่าง)
  const config = useMemo<SchoolConfig>(() => {
    const base = { ...DEFAULT_SCHOOL_CONFIG, ...rawConfig };
    const seen = new Set<string>();
    const mergedTeachers: Person[] = [];
    const addPerson = (p: Person) => {
      const displayName = p.name.trim().replace(/\s+/g, ' ');
      const normKey = normalizePersonName(displayName);
      if (!displayName || !normKey || seen.has(normKey)) return;
      seen.add(normKey);
      mergedTeachers.push({ name: displayName, position: p.position || 'ครู' });
    };
    for (const p of personnel) {
      if (p.category !== 'support' && p.name) {
        addPerson({ name: p.name, position: p.position || 'ครู' });
      }
    }
    for (const t of base.teachers ?? []) addPerson(t);
    return { ...base, teachers: mergedTeachers };
  }, [rawConfig, personnel]);

  const firestoreAuthed = useFirestoreAuthed();

  useEffect(() => {
    if (!firestoreAuthed) {
      const done = { config: true, records: true, projects: true, vendors: true };
      loadedFlagsRef.current = done;
      return;
    }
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
  }, [firestoreAuthed]);

  const loading = firestoreAuthed && !(loadedFlags.config && loadedFlags.records && loadedFlags.projects && loadedFlags.vendors);

  const saveConfig = useCallback(
    async (next: SchoolConfig) => {
      if (!loadedFlagsRef.current.config) {
        reportError('กำลังโหลดข้อมูลการตั้งค่าเดิม กรุณารอสักครู่แล้วลองใหม่อีกครั้ง');
        return;
      }
      const prev = rawConfigRef.current;
      const clean = stripUndefined(next);
      // คงค่า officerEmails เดิมไว้ใน state ท้องถิ่นเมื่อเจ้าหน้าที่พัสดุบันทึก (ไม่ได้แก้ officerEmails) เพื่อไม่ให้หลุดสิทธิ์ชั่วคราว
      const localMerged: SchoolConfig =
        'officerEmails' in clean
          ? clean
          : { ...clean, ...(prev.officerEmails !== undefined ? { officerEmails: prev.officerEmails } : {}) };
      rawConfigRef.current = localMerged;
      setRawConfig(localMerged);
      try {
        await setDoc(doc(db, 'config', 'procurement_settings'), clean, { merge: true });
      } catch (err) {
        console.error('saveConfig error', err);
        rawConfigRef.current = prev;
        setRawConfig(prev);
        reportError('บันทึกการตั้งค่าลงฐานข้อมูลไม่สำเร็จ (ตรวจสอบสิทธิ์แอดมิน/กฎ Firestore)');
        throw err;
      }
    },
    [reportError],
  );

  const loadPrivateIdCard = useCallback(async (recordId: string): Promise<string> => {
    try {
      const snap = await getDoc(doc(db, 'procurement_records', recordId, 'private', 'id_card'));
      if (snap.exists()) {
        const img = (snap.data() as { image?: string }).image;
        return typeof img === 'string' ? img : '';
      }
    } catch {
      // ผู้ใช้ที่ไม่มีสิทธิ์อ่าน subcollection /private จะได้รับค่าว่างตามกฎ Firestore
    }
    return '';
  }, []);

  const saveRecord = useCallback(
    async (record: ProcurementRecord): Promise<ProcurementRecord> => {
      const next: ProcurementRecord = stripUndefined({ ...record, updatedAt: new Date().toISOString() });
      const privateIdCard = next.idCardImage || '';
      // แยกสำเนาบัตร ปชช. ออกจากเอกสารหลัก (เก็บใน /private/id_card) เพื่อไม่ให้ครูท่านอื่นดึง base64 ผ่าน onSnapshot ได้
      const publicDoc: ProcurementRecord = { ...next, idCardImage: '' };
      const size = estimateBytes(publicDoc);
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
        await setDoc(doc(db, 'procurement_records', next.id), publicDoc);
        if (privateIdCard) {
          await setDoc(doc(db, 'procurement_records', next.id, 'private', 'id_card'), {
            image: privateIdCard,
            updatedAt: next.updatedAt,
          });
        } else {
          await deleteDoc(doc(db, 'procurement_records', next.id, 'private', 'id_card')).catch(() => {});
        }
      } catch (err) {
        console.error('saveRecord error', err);
        recordsRef.current = prev;
        setRecords(prev);
        reportError('บันทึกชุดเอกสารลงฐานข้อมูลไม่สำเร็จ (ระบบคืนค่าเดิมแล้ว)');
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
        await deleteDoc(doc(db, 'procurement_records', id, 'private', 'id_card')).catch(() => {});
        await deleteDoc(doc(db, 'procurement_records', id));
      } catch (err) {
        console.error('deleteRecord error', err);
        recordsRef.current = prev;
        setRecords(prev);
        reportError('ลบชุดเอกสารจากฐานข้อมูลไม่สำเร็จ');
        throw err;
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
        await setDoc(doc(db, 'procurement_projects', clean.id), clean);
      } catch (err) {
        console.error('saveProject error', err);
        projectsRef.current = prev;
        setProjects(prev);
        reportError('บันทึกโครงการลงฐานข้อมูลไม่สำเร็จ');
        throw err;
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
        await deleteDoc(doc(db, 'procurement_projects', id));
      } catch (err) {
        console.error('deleteProject error', err);
        projectsRef.current = prev;
        setProjects(prev);
        reportError('ลบโครงการจากฐานข้อมูลไม่สำเร็จ');
        throw err;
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
        await setDoc(doc(db, 'procurement_vendors', clean.id), clean);
      } catch (err) {
        console.error('saveVendor error', err);
        vendorsRef.current = prev;
        setVendors(prev);
        reportError('บันทึกข้อมูลผู้ขายลงฐานข้อมูลไม่สำเร็จ');
        throw err;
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
        await deleteDoc(doc(db, 'procurement_vendors', id));
      } catch (err) {
        console.error('deleteVendor error', err);
        vendorsRef.current = prev;
        setVendors(prev);
        reportError('ลบข้อมูลผู้ขายจากฐานข้อมูลไม่สำเร็จ');
        throw err;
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
    loadPrivateIdCard,
    deleteRecord,
    saveProject,
    deleteProject,
    saveVendor,
    deleteVendor,
    importBundle,
  };
}

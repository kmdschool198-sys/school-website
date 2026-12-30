import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { collection, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  Wrench, Sun, Sunset, CheckCircle2, AlertTriangle, XCircle,
  Star, Plus, Trash2, Printer, Download, ExternalLink, Image as ImageIcon,
  ClipboardCheck, Calendar as CalendarIcon, Lock, CheckCheck,
} from 'lucide-react';
import SmartSchoolLayout from '../components/SmartSchoolLayout';
import TeacherLoginGate from '../components/TeacherLoginGate';
import QuickDate from '../components/QuickDate';
import DriveImage from '../components/DriveImage';
import { toast } from '../components/GlobalToast';
import { canManageStaffUsers, useTeacherAuth } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { downloadCsvReport } from '../utils/csvReport';
import { SCHOOL_NAME, DIRECTOR_NAME } from '../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, officialTh, officialTd, officialTdLeft } from '../components/print/officialStyles';
import { janitorDocId } from '../data/janitor';
import { usePersonnel, personnelIdByName, isJanitor } from '../utils/usePersonnel';
import { normalizeThaiName } from '../utils/studentKey';
import { thaiWeekLabel, todayIso, weekDates } from '../utils/dates';
const STORAGE_JANITOR_KEY = 'kmd_janitor_tasks_v1';

export type ComplianceStatus = 'ตามคำสั่งครบถ้วน' | 'ทำได้บางส่วน' | 'ไม่ตรงตามคำสั่ง' | 'รอตรวจประเมิน';

export interface JanitorDailyRecord {
  id: string;
  date: string;
  staffName: string;
  staffId?: string;        // personnel doc id (older records have only the name)
  assignedBy: string;
  morningOrder: string;
  morningChecklist: string[];
  morningDetail: string;
  morningPhotos: string[];
  afternoonOrder: string;
  afternoonChecklist: string[];
  afternoonDetail: string;
  afternoonPhotos: string[];
  complianceStatus: ComplianceStatus;
  qualityStars: number;
  evaluatorName: string;
  evaluatorComment: string;
  updatedAt: number;
}

const MORNING_PRESETS = [
  '🔓 เปิดประตูรั้วโรงเรียนและเปิดอาคารเรียนทุกหลัง',
  '🚩 เตรียมเสาธงและดูแลความสะอาดลานหน้าเสาธง',
  '🧹 กวาดใบไม้และเก็บขยะรอบบริเวณโรงเรียน',
  '💧 รดน้ำต้นไม้ สวนหย่อม และแปลงเกษตร',
  '🔌 ตรวจเช็กระบบน้ำประปา ปั๊มน้ำ และไฟฟ้าส่องสว่าง',
  '🌿 ตัดหญ้าและตัดแต่งกิ่งไม้บริเวณแนวรั้ว/สนาม',
];

const AFTERNOON_PRESETS = [
  '🚽 ล้างทำความสะอาดห้องน้ำนักเรียนและห้องน้ำครู',
  '🍱 ดูแลความสะอาดโรงอาหารและจัดการคัดแยกขยะหลังมื้อเที่ยง',
  '🛠️ ซ่อมแซมโต๊ะ-เก้าอี้ ประตู หน้าต่าง หรืออุปกรณ์ชำรุด',
  '🪑 จัดเตรียมสถานที่/ห้องประชุม/อาคารอเนกประสงค์',
  '🔒 ปิดหน้าต่าง ปิดไฟ-พัดลม และล็อกอาคารเรียนหลังเลิกเรียน',
];

const EVAL_PRESET_COMMENTS: Record<'ตามคำสั่งครบถ้วน' | 'ทำได้บางส่วน' | 'ไม่ตรงตามคำสั่ง', string> = {
  'ตามคำสั่งครบถ้วน': 'ปฏิบัติงานได้เรียบร้อย รวดเร็ว และครบถ้วนตามคำสั่งที่มอบหมายดีมาก',
  'ทำได้บางส่วน': 'ปฏิบัติงานได้ตามคำสั่งบางส่วน ควรเก็บรายละเอียดเพิ่มเติมในจุดที่มอบหมาย',
  'ไม่ตรงตามคำสั่ง': 'ยังปฏิบัติงานไม่ตรงตามคำสั่งที่มอบหมาย ให้ดำเนินการแก้ไขโดยด่วน',
};
const EVAL_PRESET_SET = new Set(Object.values(EVAL_PRESET_COMMENTS));

export default function JanitorTaskPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) {
    return (
      <TeacherLoginGate
        title="🛠️ ระบบตรวจสอบการปฏิบัติงานนักการภารโรง (เช้า-บ่าย)"
        subtitle="บันทึกภารกิจเช้า-บ่าย แนบลิงก์รูปภาพหลักฐาน และประเมินผลการปฏิบัติงานตามคำสั่ง ผอ."
      />
    );
  }
  return <JanitorTaskContent userName={auth.name} canEvaluate={canManageStaffUsers(auth.role)} />;
}

function normalizeJanitorRecord(id: string, raw: Partial<JanitorDailyRecord> | undefined): JanitorDailyRecord {
  return {
    id,
    date: raw?.date || '',
    staffName: raw?.staffName || '',
    staffId: raw?.staffId || '',
    assignedBy: raw?.assignedBy || DIRECTOR_NAME,
    morningOrder: raw?.morningOrder || '',
    morningChecklist: Array.isArray(raw?.morningChecklist) ? raw.morningChecklist : [],
    morningDetail: raw?.morningDetail || '',
    morningPhotos: Array.isArray(raw?.morningPhotos) ? raw.morningPhotos : [],
    afternoonOrder: raw?.afternoonOrder || '',
    afternoonChecklist: Array.isArray(raw?.afternoonChecklist) ? raw.afternoonChecklist : [],
    afternoonDetail: raw?.afternoonDetail || '',
    afternoonPhotos: Array.isArray(raw?.afternoonPhotos) ? raw.afternoonPhotos : [],
    complianceStatus: raw?.complianceStatus || 'รอตรวจประเมิน',
    qualityStars: typeof raw?.qualityStars === 'number' ? raw.qualityStars : 0,
    evaluatorName: raw?.evaluatorName || '',
    evaluatorComment: raw?.evaluatorComment || '',
    updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : 0,
  };
}

function JanitorTaskContent({ userName, canEvaluate }: { userName: string; canEvaluate: boolean }) {
  const [date, setDate] = useState<string>(todayIso());
  const [activeTab, setActiveTab] = useState<'daily' | 'history'>('daily');
  const supportPeople = usePersonnel('support');
  const staffList = useMemo(() => {
    const names = supportPeople.filter(isJanitor).map(p => p.name).filter(Boolean);
    return names.length > 0 ? names : ['นักการภารโรงประจำโรงเรียน'];
  }, [supportPeople]);
  const staffLoaded = useMemo(() => supportPeople.some(p => isJanitor(p) && !!p.name), [supportPeople]);
  const [selectedStaff, setSelectedStaff] = useState<string>('');
  const activeSelectedStaff = staffList.includes(selectedStaff) ? selectedStaff : staffList[0];
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const tasksLoadedRef = useRef(false);
  const staffLoadedRef = useRef(false);
  useEffect(() => { staffLoadedRef.current = staffLoaded; }, [staffLoaded]);
  const [weeklyStaffFilter, setWeeklyStaffFilter] = useState<'selected' | 'all'>('selected');
  const [morningPhotoInput, setMorningPhotoInput] = useState<string>('');
  const [afternoonPhotoInput, setAfternoonPhotoInput] = useState<string>('');
  const [toastMsg, setToastMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [recordsMap, setRecordsMap] = useState<Record<string, JanitorDailyRecord>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_JANITOR_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, Partial<JanitorDailyRecord>>;
        const norm: Record<string, JanitorDailyRecord> = {};
        for (const [k, v] of Object.entries(parsed)) norm[k] = normalizeJanitorRecord(k, v);
        return norm;
      }
    } catch { /* ignore */ }
    return {};
  });
  const recordsMapRef = useRef(recordsMap);
  useEffect(() => {
    recordsMapRef.current = recordsMap;
  }, [recordsMap]);

  const firestoreAuthed = useFirestoreAuthed();
  // ซิงค์ข้อมูลจาก Firestore คอลเลกชัน janitor_tasks (แทนที่ทั้ง map จาก snapshot เพื่อให้รายการที่ลบใน DB หลุดออกด้วย)
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      collection(db, 'janitor_tasks'),
      snap => {
        const nextMap: Record<string, JanitorDailyRecord> = {};
        snap.forEach(d => {
          nextMap[d.id] = normalizeJanitorRecord(d.id, d.data() as Partial<JanitorDailyRecord>);
        });
        recordsMapRef.current = nextMap;
        tasksLoadedRef.current = true;
        setRecordsMap(nextMap);
        setTasksLoaded(true);
        try {
          localStorage.setItem(STORAGE_JANITOR_KEY, JSON.stringify(nextMap));
        } catch { /* ignore */ }
      },
      err => {
        console.error('Failed to watch janitor_tasks:', err);
      },
    );
  }, [firestoreAuthed]);

  // One record per staff member per day. Records saved before this change used
  // `janitor_<date>` for whoever was selected; they stay where they are and are still
  // read and updated for that staff member, so no existing data moves or is lost.
  const legacyDocId = `janitor_${date}`;
  const docId =
    normalizeThaiName(recordsMap[legacyDocId]?.staffName) !== '' &&
    normalizeThaiName(recordsMap[legacyDocId]?.staffName) === normalizeThaiName(activeSelectedStaff)
      ? legacyDocId
      : janitorDocId(date, activeSelectedStaff);

  // A day nobody has recorded yet starts blank and "รอตรวจประเมิน", so printed reports never
  // show work or ratings that did not happen. The orders are the usual assignment and can be edited.
  const currentRecord: JanitorDailyRecord = useMemo(() => {
    if (recordsMap[docId]) return recordsMap[docId];
    return {
      id: docId,
      date,
      staffName: activeSelectedStaff,
      assignedBy: DIRECTOR_NAME,
      morningOrder: 'ดูแลความสะอาดรอบอาคารเรียน ตัดแต่งกิ่งไม้ และตรวจเช็กระบบน้ำประปา',
      morningChecklist: [],
      morningDetail: '',
      morningPhotos: [],
      afternoonOrder: 'ดูแลความสะอาดห้องน้ำ โรงอาหารหลังมื้อเที่ยง และสำรวจซ่อมแซมอุปกรณ์ชำรุด',
      afternoonChecklist: [],
      afternoonDetail: '',
      afternoonPhotos: [],
      complianceStatus: 'รอตรวจประเมิน',
      qualityStars: 0,
      evaluatorName: '',
      evaluatorComment: '',
      updatedAt: 0,
    };
  }, [recordsMap, docId, date, activeSelectedStaff]);

  type TextField = 'morningOrder' | 'morningDetail' | 'afternoonOrder' | 'afternoonDetail' | 'evaluatorComment' | 'evaluatorName';
  const [textDraft, setTextDraft] = useState<Partial<Pick<JanitorDailyRecord, TextField>>>({});
  const mountedRef = useRef(true);
  const supportPeopleRef = useRef(supportPeople);
  useEffect(() => {
    supportPeopleRef.current = supportPeople;
  }, [supportPeople]);
  const pendingRef = useRef<{
    docId: string;
    date: string;
    staffName: string;
    baseRecord: JanitorDailyRecord;
    patch: Partial<Pick<JanitorDailyRecord, TextField>>;
  } | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const persistRecord = useCallback(async (
    targetDocId: string,
    targetDate: string,
    targetStaffName: string,
    baseRecord: JanitorDailyRecord,
    patch: Partial<JanitorDailyRecord>,
  ) => {
    if (!tasksLoadedRef.current || !staffLoadedRef.current) {
      toast.warn('กำลังโหลดข้อมูลเดิมจากฐานข้อมูล กรุณารอสักครู่ก่อนบันทึก');
      return;
    }
    const nextStaffName = patch.staffName || targetStaffName || baseRecord.staffName;
    if (!nextStaffName.trim() || nextStaffName === 'นักการภารโรงประจำโรงเรียน') return;
    const existing = recordsMapRef.current[targetDocId] || baseRecord;
    const next: JanitorDailyRecord = {
      ...existing,
      ...patch,
      id: targetDocId,
      date: targetDate,
      staffName: nextStaffName,
      staffId: personnelIdByName(supportPeopleRef.current, nextStaffName) || existing.staffId || '',
      updatedAt: Date.now(),
    };
    const prevMap = recordsMapRef.current;
    const updatedMap = { ...prevMap, [targetDocId]: next };
    recordsMapRef.current = updatedMap;
    if (mountedRef.current) setRecordsMap(updatedMap);
    try {
      localStorage.setItem(STORAGE_JANITOR_KEY, JSON.stringify(updatedMap));
    } catch { /* ignore */ }
    try {
      await setDoc(doc(db, 'janitor_tasks', targetDocId), next, { merge: true });
      if (mountedRef.current) setToastMsg({ ok: true, text: 'บันทึกข้อมูลการปฏิบัติงานลงระบบแล้ว' });
    } catch (err) {
      console.error('Failed to save janitor task to Firestore:', err);
      recordsMapRef.current = prevMap;
      if (mountedRef.current) setRecordsMap(prevMap);
      toast.error('บันทึกข้อมูลลงฐานข้อมูลไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตหรือสิทธิ์การใช้งาน');
      if (mountedRef.current) setToastMsg({ ok: false, text: 'บันทึกข้อมูลลงระบบไม่สำเร็จ' });
    }
    if (mountedRef.current) {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setToastMsg(null);
      }, 2800);
    }
  }, []);

  const flushPendingText = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    if (mountedRef.current) setTextDraft({});
    void persistRecord(pending.docId, pending.date, pending.staffName, pending.baseRecord, pending.patch);
  }, [persistRecord]);

  // Flush unsaved text edits when switching date/staff or unmounting
  useEffect(() => {
    return () => {
      flushPendingText();
    };
  }, [docId, flushPendingText]);

  const updateTextField = (field: TextField, value: string) => {
    if (!tasksLoaded || !staffLoaded) return;
    if (!canEvaluate && (field === 'evaluatorComment' || field === 'evaluatorName')) return;
    if (pendingRef.current && pendingRef.current.docId !== docId) {
      flushPendingText();
    }
    setTextDraft(prev => ({ ...prev, [field]: value }));
    pendingRef.current = {
      docId,
      date,
      staffName: activeSelectedStaff,
      baseRecord: currentRecord,
      patch: { ...(pendingRef.current?.patch || {}), [field]: value },
    };
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      flushPendingText();
    }, 600);
  };

  const displayRecord: JanitorDailyRecord = useMemo(
    () => ({ ...currentRecord, ...textDraft }),
    [currentRecord, textDraft],
  );

  const saveRecord = async (patch: Partial<JanitorDailyRecord>) => {
    if (!tasksLoaded || !staffLoaded) {
      toast.warn('กำลังโหลดข้อมูลเดิมจากฐานข้อมูล กรุณารอสักครู่');
      return;
    }
    let mergedPatch: Partial<JanitorDailyRecord> = patch;
    if (pendingRef.current) {
      if (pendingRef.current.docId === docId) {
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        mergedPatch = { ...pendingRef.current.patch, ...patch };
        pendingRef.current = null;
        setTextDraft({});
      } else {
        flushPendingText();
      }
    }
    await persistRecord(docId, date, activeSelectedStaff, currentRecord, mergedPatch);
  };

  const toggleChecklist = (period: 'morning' | 'afternoon', item: string) => {
    const field = period === 'morning' ? 'morningChecklist' : 'afternoonChecklist';
    const curList = currentRecord[field] || [];
    const nextList = curList.includes(item)
      ? curList.filter(x => x !== item)
      : [...curList, item];
    saveRecord({ [field]: nextList });
  };

  const checkAllDailyPresets = () => {
    void saveRecord({
      morningChecklist: [...MORNING_PRESETS],
      afternoonChecklist: [...AFTERNOON_PRESETS],
    });
  };

  const applyEvalQuickStatus = (status: 'ตามคำสั่งครบถ้วน' | 'ทำได้บางส่วน' | 'ไม่ตรงตามคำสั่ง', stars: number) => {
    if (!canEvaluate) return;
    const currentComment = (displayRecord.evaluatorComment || '').trim();
    const shouldReplaceComment = !currentComment || EVAL_PRESET_SET.has(currentComment);
    const patch: Partial<JanitorDailyRecord> = {
      complianceStatus: status,
      qualityStars: stars,
      evaluatorName: displayRecord.evaluatorName || userName,
    };
    if (shouldReplaceComment) {
      patch.evaluatorComment = EVAL_PRESET_COMMENTS[status];
    }
    void saveRecord(patch);
  };

  const addPhotoUrl = (period: 'morning' | 'afternoon') => {
    const raw = (period === 'morning' ? morningPhotoInput : afternoonPhotoInput).trim();
    if (!raw) return;
    if (!/^https?:\/\//i.test(raw)) {
      toast.error('กรุณากรอกลิงก์รูปภาพที่ขึ้นต้นด้วย http:// หรือ https:// เท่านั้น');
      return;
    }
    if (period === 'morning') {
      void saveRecord({ morningPhotos: [...(currentRecord.morningPhotos || []), raw] });
      setMorningPhotoInput('');
    } else {
      void saveRecord({ afternoonPhotos: [...(currentRecord.afternoonPhotos || []), raw] });
      setAfternoonPhotoInput('');
    }
  };

  const removePhotoUrl = (period: 'morning' | 'afternoon', idx: number) => {
    if (period === 'morning') {
      void saveRecord({ morningPhotos: (currentRecord.morningPhotos || []).filter((_, i) => i !== idx) });
    } else {
      void saveRecord({ afternoonPhotos: (currentRecord.afternoonPhotos || []).filter((_, i) => i !== idx) });
    }
  };

  // สรุปเป็นรายสัปดาห์ (จันทร์ - อาทิตย์ ของวันที่เลือก) ไม่ใช่รายเดือน
  // กรองเฉพาะเอกสารของนักการภารโรงที่อยู่ใน staffList และมีการบันทึกงานหรือประเมินผลจริง (ไม่รวมเอกสารพิมพ์ค้าง/ธุรการ/วันว่าง)
  const week = useMemo(() => weekDates(date), [date]);
  const weekLabel = thaiWeekLabel(week);
  const validStaffNorms = useMemo(
    () => new Set(staffList.map(s => normalizeThaiName(s)).filter(Boolean)),
    [staffList]
  );
  const weekRecords = useMemo(() => {
    const selectedNorm = normalizeThaiName(activeSelectedStaff);
    const isValidStaff = (staffName?: string) => {
      if (!staffName) return false;
      if (weeklyStaffFilter === 'selected') {
        if (staffName === activeSelectedStaff) return true;
        const norm = normalizeThaiName(staffName);
        return selectedNorm !== '' && norm === selectedNorm;
      }
      if (staffList.includes(staffName)) return true;
      const norm = normalizeThaiName(staffName);
      return norm !== '' && validStaffNorms.has(norm);
    };
    const hasActivity = (r: JanitorDailyRecord) =>
      (r.morningChecklist?.length || 0) > 0 ||
      (r.afternoonChecklist?.length || 0) > 0 ||
      !!r.morningDetail?.trim() ||
      !!r.afternoonDetail?.trim() ||
      (r.morningPhotos?.length || 0) > 0 ||
      (r.afternoonPhotos?.length || 0) > 0 ||
      (!!r.complianceStatus && r.complianceStatus !== 'รอตรวจประเมิน') ||
      (typeof r.qualityStars === 'number' && r.qualityStars > 0) ||
      !!r.evaluatorComment?.trim();

    return Object.values(recordsMap)
      .filter(r => week.includes(r.date) && isValidStaff(r.staffName) && hasActivity(r))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [recordsMap, week, staffList, validStaffNorms, activeSelectedStaff, weeklyStaffFilter]);

  const weekStats = useMemo(() => {
    const total = weekRecords.length;
    const fullPass = weekRecords.filter(r => r.complianceStatus === 'ตามคำสั่งครบถ้วน').length;
    const partial = weekRecords.filter(r => r.complianceStatus === 'ทำได้บางส่วน').length;
    const ratedRecords = weekRecords.filter(r => typeof r.qualityStars === 'number' && r.qualityStars > 0);
    const avgStars = ratedRecords.length > 0
      ? ratedRecords.reduce((s, r) => s + r.qualityStars, 0) / ratedRecords.length
      : null;
    const totalPhotos = weekRecords.reduce(
      (s, r) => s + (r.morningPhotos?.length || 0) + (r.afternoonPhotos?.length || 0),
      0
    );
    return { total, fullPass, partial, avgStars, ratedCount: ratedRecords.length, totalPhotos };
  }, [weekRecords]);

  const exportWeeklyCsv = () => {
    const rows: Array<Array<string | number>> = [
      [`รายงานสรุปการปฏิบัติงาน นักการภารโรง ${SCHOOL_NAME}`],
      [`ประจำสัปดาห์: ${weekLabel}`, `ผู้ตรวจประเมิน: ${DIRECTOR_NAME}`],
      [],
      ['วันที่', 'ผู้ปฏิบัติงาน', 'คำสั่งงานเช้า', 'งานเช้าที่ทำ', 'จำนวนรูปเช้า', 'คำสั่งงานบ่าย', 'งานบ่ายที่ทำ', 'จำนวนรูปบ่าย', 'ผลการประเมินตามคำสั่ง', 'คะแนนดาว (เต็ม 5)', 'ความเห็น ผอ.'],
      ...weekRecords.map(r => [
        r.date,
        r.staffName,
        r.morningOrder,
        r.morningChecklist.join(' / ') + (r.morningDetail ? ` (${r.morningDetail})` : ''),
        r.morningPhotos.length,
        r.afternoonOrder,
        r.afternoonChecklist.join(' / ') + (r.afternoonDetail ? ` (${r.afternoonDetail})` : ''),
        r.afternoonPhotos.length,
        r.complianceStatus,
        r.qualityStars,
        r.evaluatorComment,
      ]),
    ];
    downloadCsvReport(`รายงานนักการภารโรง_สัปดาห์_${week[0]}`, rows);
  };

  return (
    <SmartSchoolLayout pageTitle="ตรวจงานนักการภารโรง (เช้า-บ่าย)">
      <div className="no-print">
        {/* Top Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Wrench size={24} color="#EA580C" /> ระบบบันทึกและประเมินการปฏิบัติงาน นักการภารโรง (เช้า - บ่าย)
            </h1>
            <div style={{ fontSize: '0.82rem', color: '#64748B', marginTop: 2 }}>
              สั่งงานประจำวัน · แนบลิงก์รูปภาพผลงานเช้า-บ่าย · ผอ. ติ๊กประเมินว่าปฏิบัติงานได้ตามคำสั่งหรือไม่ พร้อมพิมพ์รายงาน A4
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {toastMsg && (
              <span style={{
                background: toastMsg.ok ? '#DCFCE7' : '#FEE2E2',
                color: toastMsg.ok ? '#15803D' : '#B91C1C',
                padding: '8px 14px',
                borderRadius: 999, fontSize: '0.8rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 6,
              }}>
                {toastMsg.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />} {toastMsg.text}
              </span>
            )}
            <WordExportButton
              fileName={activeTab === 'history' ? `สรุปงานนักการรายสัปดาห์_${date}` : `ใบตรวจงานนักการ_${date}`}
              selector=".only-print-janitor"
              label="ดาวน์โหลด Word (.docx)"
              onBeforeExport={() => flushPendingText()}
              style={{ borderRadius: 999, padding: '9px 18px', fontSize: '0.84rem', background: '#0369A1' }}
            />
            <button
              type="button"
              onClick={() => {
                flushPendingText();
                window.print();
              }}
              style={{
                background: '#1E293B', color: 'white', border: 'none',
                borderRadius: 999, padding: '9px 18px', fontWeight: 800, fontSize: '0.84rem',
                cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Printer size={15} /> {activeTab === 'history' ? 'พิมพ์สรุปรายสัปดาห์ (A4)' : 'พิมพ์ใบตรวจงานนักการ (A4)'}
            </button>
            <button
              type="button"
              onClick={exportWeeklyCsv}
              style={{
                background: '#15803D', color: 'white', border: 'none',
                borderRadius: 999, padding: '9px 18px', fontWeight: 800, fontSize: '0.84rem',
                cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Download size={15} /> ส่งออก Excel (CSV)
            </button>
          </div>
        </div>

        {/* KPI Summary Strip */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14, marginBottom: 16 }}>
          <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 16px', border: '1px solid #E2E8F0', borderLeft: '5px solid #0284C7' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748B' }}>บันทึกงานสัปดาห์นี้ ({weekLabel})</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#0F172A', marginTop: 4 }}>{weekStats.total} วัน</div>
            <div style={{ fontSize: '0.73rem', color: '#0284C7', fontWeight: 700 }}>
              ผู้ปฏิบัติงาน: {weeklyStaffFilter === 'all' ? 'นักการทุกคน' : activeSelectedStaff}
            </div>
          </div>
          <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 16px', border: '1px solid #E2E8F0', borderLeft: '5px solid #16A34A' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748B' }}>✅ ปฏิบัติได้ตามคำสั่งครบถ้วน</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#15803D', marginTop: 4 }}>
              {weekStats.fullPass} / {weekStats.total} วัน
            </div>
            <div style={{ fontSize: '0.73rem', color: '#16A34A', fontWeight: 700 }}>
              คิดเป็น {weekStats.total ? `${Math.round((weekStats.fullPass / weekStats.total) * 100)}%` : '-'}
            </div>
          </div>
          <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 16px', border: '1px solid #E2E8F0', borderLeft: '5px solid #F59E0B' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748B' }}>⭐ คะแนนความเรียบร้อยเฉลี่ย</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#D97706', marginTop: 4 }}>
              {weekStats.avgStars !== null ? `${weekStats.avgStars.toFixed(1)} / 5.0 ดาว` : 'ยังไม่ประเมิน'}
            </div>
            <div style={{ fontSize: '0.73rem', color: '#B45309', fontWeight: 700 }}>
              {weekStats.ratedCount > 0 ? `เฉลี่ยจาก ${weekStats.ratedCount} วันที่ประเมินแล้ว` : 'รอผู้บริหารประเมินผล'}
            </div>
          </div>
          <div style={{ background: '#FFFFFF', borderRadius: 14, padding: '14px 16px', border: '1px solid #E2E8F0', borderLeft: '5px solid #8B5CF6' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748B' }}>📸 รูปภาพหลักฐานที่แนบสัปดาห์นี้</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#6D28D9', marginTop: 4 }}>
              {weekStats.totalPhotos} รูป
            </div>
            <div style={{ fontSize: '0.73rem', color: '#7C3AED', fontWeight: 700 }}>ลิงก์รูปภาพ เช้า + บ่าย</div>
          </div>
        </div>

        {/* Date & Staff Selector Bar */}
        <div style={{
          background: '#FFFFFF', borderRadius: 14, padding: '14px 18px',
          marginBottom: 16, border: '1px solid #E2E8F0',
          display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14,
        }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap' }}>
            <QuickDate value={date} onChange={setDate} color="#EA580C" label="วันที่ปฏิบัติงาน" />
            <div>
              <label style={lbl}>👷 ชื่อนักการภารโรง / ผู้ปฏิบัติงาน</label>
              <select
                value={activeSelectedStaff}
                onChange={e => setSelectedStaff(e.target.value)}
                style={{ ...inp, minWidth: 230, fontWeight: 800, background: '#FFFFFF' }}
              >
                {staffList.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={() => setActiveTab('daily')}
              style={{
                padding: '9px 16px', borderRadius: 10, border: '1px solid #CBD5E1',
                background: activeTab === 'daily' ? '#EA580C' : '#FFFFFF',
                color: activeTab === 'daily' ? '#FFFFFF' : '#334155',
                fontWeight: 800, fontSize: '0.84rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <ClipboardCheck size={16} /> บันทึก & ประเมินรายวัน ({fmtThai(date)})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              style={{
                padding: '9px 16px', borderRadius: 10, border: '1px solid #CBD5E1',
                background: activeTab === 'history' ? '#0284C7' : '#FFFFFF',
                color: activeTab === 'history' ? '#FFFFFF' : '#334155',
                fontWeight: 800, fontSize: '0.84rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <CalendarIcon size={16} /> สรุปรายสัปดาห์ ({weekRecords.length} วัน)
            </button>
          </div>
        </div>

        {activeTab === 'daily' && (
          <>
            <div style={{
              background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: 12,
              padding: '10px 14px', marginBottom: 14,
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
            }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 800, color: '#166534' }}>
                ⚡ ทางลัดบันทึกงานประจำวัน (เช้า {currentRecord.morningChecklist.length}/{MORNING_PRESETS.length} · บ่าย {currentRecord.afternoonChecklist.length}/{AFTERNOON_PRESETS.length} รายการ)
              </div>
              <button
                type="button"
                onClick={checkAllDailyPresets}
                style={{
                  background: '#16A34A', color: 'white', border: 'none',
                  borderRadius: 999, padding: '7px 14px', fontWeight: 800, fontSize: '0.82rem',
                  cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
                }}
              >
                <CheckCheck size={15} /> ✓ ทำตามรายการประจำครบทั้งหมด
              </button>
            </div>

            {/* Morning & Afternoon Two-Column Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 18, marginBottom: 18 }}>
              {/* ================= MORNING CARD (ช่วงเช้า) ================= */}
              <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1.5px solid #FED7AA', overflow: 'hidden', boxShadow: '0 4px 14px rgba(234,88,12,0.05)' }}>
                <div style={{ background: 'linear-gradient(135deg,#F97316,#FB923C)', color: 'white', padding: '14px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: '1rem' }}>
                    <Sun size={20} /> ☀️ ภารกิจช่วงเช้า (07:00 – 12:00 น.)
                  </div>
                  <span style={{ background: 'rgba(255,255,255,0.22)', padding: '3px 10px', borderRadius: 999, fontSize: '0.75rem', fontWeight: 800 }}>
                    แนบรูปแล้ว {currentRecord.morningPhotos.length} รูป
                  </span>
                </div>

                <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div>
                    <label style={{ ...lbl, color: '#C2410C' }}>📌 คำสั่งงานช่วงเช้า (โดย ผอ. / หัวหน้างานอาคารสถานที่)</label>
                    <input
                      value={displayRecord.morningOrder}
                      onChange={e => updateTextField('morningOrder', e.target.value)}
                      onBlur={flushPendingText}
                      placeholder="ระบุงานที่มอบหมายเป็นพิเศษในช่วงเช้า..."
                      style={{ ...inp, width: '100%', background: '#FFF7ED', borderColor: '#FDBA74', fontWeight: 700 }}
                    />
                  </div>

                  <div>
                    <label style={lbl}>☑️ ติ๊กงานประจำช่วงเช้าที่ปฏิบัติแล้ว (คลิกเลือกได้หลายข้อ)</label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {MORNING_PRESETS.map(item => {
                        const checked = currentRecord.morningChecklist.includes(item);
                        return (
                          <button
                            key={item}
                            type="button"
                            onClick={() => toggleChecklist('morning', item)}
                            style={{
                              textAlign: 'left', padding: '8px 12px', borderRadius: 10,
                              border: checked ? '1.5px solid #16A34A' : '1px solid #E2E8F0',
                              background: checked ? '#F0FDF4' : '#F8FAFC',
                              color: checked ? '#166534' : '#475569',
                              fontWeight: checked ? 800 : 600, fontSize: '0.82rem', cursor: 'pointer',
                              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            }}
                          >
                            <span>{item}</span>
                            <span>{checked ? '✅ ทำแล้ว' : '⬜'}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label style={lbl}>📝 รายละเอียดการปฏิบัติงานช่วงเช้าเพิ่มเติม</label>
                    <textarea
                      rows={2}
                      value={displayRecord.morningDetail}
                      onChange={e => updateTextField('morningDetail', e.target.value)}
                      onBlur={flushPendingText}
                      placeholder="สรุปผลการปฏิบัติงานช่วงเช้า..."
                      style={{ ...inp, width: '100%', resize: 'vertical' }}
                    />
                  </div>

                  {/* Morning Photo Link Uploader */}
                  <div style={{ borderTop: '1px dashed #CBD5E1', paddingTop: 12 }}>
                    <label style={{ ...lbl, color: '#0284C7' }}>
                      📸 อัปโหลดลิงก์รูปภาพผลงานช่วงเช้า (วางลิงก์ Google Drive / Google Photos / URL รูป)
                    </label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        type="url"
                        value={morningPhotoInput}
                        onChange={e => setMorningPhotoInput(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && addPhotoUrl('morning')}
                        placeholder="วางลิงก์รูปภาพ เช่น https://drive.google.com/file/d/..."
                        style={{ ...inp, flex: 1 }}
                      />
                      <button
                        type="button"
                        onClick={() => addPhotoUrl('morning')}
                        style={{
                          background: '#0284C7', color: 'white', border: 'none',
                          borderRadius: 8, padding: '8px 14px', fontWeight: 800, cursor: 'pointer',
                          display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.82rem',
                        }}
                      >
                        <Plus size={15} /> เพิ่มรูป
                      </button>
                    </div>

                    {currentRecord.morningPhotos.length > 0 && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 10, marginTop: 12 }}>
                        {currentRecord.morningPhotos.map((url, idx) => (
                          <div key={idx} style={{ border: '1px solid #E2E8F0', borderRadius: 10, overflow: 'hidden', background: '#F8FAFC', position: 'relative' }}>
                            <div style={{ height: 90, background: '#E2E8F0' }}>
                              <DriveImage src={url} alt={`งานเช้า ${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            </div>
                            <div style={{ padding: '4px 6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.7rem' }}>
                              <a href={url} target="_blank" rel="noreferrer" style={{ color: '#0284C7', fontWeight: 800, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                                <ExternalLink size={11} /> ดูรูปเต็ม
                              </a>
                              <button
                                type="button"
                                onClick={() => removePhotoUrl('morning', idx)}
                                style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', padding: 2 }}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* ================= AFTERNOON CARD (ช่วงบ่าย) ================= */}
              <div style={{ background: '#FFFFFF', borderRadius: 16, border: '1.5px solid #BAE6FD', overflow: 'hidden', boxShadow: '0 4px 14px rgba(2,132,199,0.05)' }}>
                <div style={{ background: 'linear-gradient(135deg,#0284C7,#38BDF8)', color: 'white', padding: '14px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: '1rem' }}>
                    <Sunset size={20} /> 🌇 ภารกิจช่วงบ่าย (13:00 – 16:30 น.)
                  </div>
                  <span style={{ background: 'rgba(255,255,255,0.22)', padding: '3px 10px', borderRadius: 999, fontSize: '0.75rem', fontWeight: 800 }}>
                    แนบรูปแล้ว {currentRecord.afternoonPhotos.length} รูป
                  </span>
                </div>

                <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div>
                    <label style={{ ...lbl, color: '#0369A1' }}>📌 คำสั่งงานช่วงบ่าย (โดย ผอ. / หัวหน้างานอาคารสถานที่)</label>
                    <input
                      value={displayRecord.afternoonOrder}
                      onChange={e => updateTextField('afternoonOrder', e.target.value)}
                      onBlur={flushPendingText}
                      placeholder="ระบุงานที่มอบหมายเป็นพิเศษในช่วงบ่าย..."
                      style={{ ...inp, width: '100%', background: '#F0F9FF', borderColor: '#7DD3FC', fontWeight: 700 }}
                    />
                  </div>

                  <div>
                    <label style={lbl}>☑️ ติ๊กงานประจำช่วงบ่ายที่ปฏิบัติแล้ว (คลิกเลือกได้หลายข้อ)</label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {AFTERNOON_PRESETS.map(item => {
                        const checked = currentRecord.afternoonChecklist.includes(item);
                        return (
                          <button
                            key={item}
                            type="button"
                            onClick={() => toggleChecklist('afternoon', item)}
                            style={{
                              textAlign: 'left', padding: '8px 12px', borderRadius: 10,
                              border: checked ? '1.5px solid #16A34A' : '1px solid #E2E8F0',
                              background: checked ? '#F0FDF4' : '#F8FAFC',
                              color: checked ? '#166534' : '#475569',
                              fontWeight: checked ? 800 : 600, fontSize: '0.82rem', cursor: 'pointer',
                              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            }}
                          >
                            <span>{item}</span>
                            <span>{checked ? '✅ ทำแล้ว' : '⬜'}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label style={lbl}>📝 รายละเอียดการปฏิบัติงานช่วงบ่ายเพิ่มเติม</label>
                    <textarea
                      rows={2}
                      value={displayRecord.afternoonDetail}
                      onChange={e => updateTextField('afternoonDetail', e.target.value)}
                      onBlur={flushPendingText}
                      placeholder="สรุปผลการปฏิบัติงานช่วงบ่าย..."
                      style={{ ...inp, width: '100%', resize: 'vertical' }}
                    />
                  </div>

                  {/* Afternoon Photo Link Uploader */}
                  <div style={{ borderTop: '1px dashed #CBD5E1', paddingTop: 12 }}>
                    <label style={{ ...lbl, color: '#0284C7' }}>
                      📸 อัปโหลดลิงก์รูปภาพผลงานช่วงบ่าย (วางลิงก์ Google Drive / Google Photos / URL รูป)
                    </label>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        type="url"
                        value={afternoonPhotoInput}
                        onChange={e => setAfternoonPhotoInput(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && addPhotoUrl('afternoon')}
                        placeholder="วางลิงก์รูปภาพ เช่น https://drive.google.com/file/d/..."
                        style={{ ...inp, flex: 1 }}
                      />
                      <button
                        type="button"
                        onClick={() => addPhotoUrl('afternoon')}
                        style={{
                          background: '#0284C7', color: 'white', border: 'none',
                          borderRadius: 8, padding: '8px 14px', fontWeight: 800, cursor: 'pointer',
                          display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.82rem',
                        }}
                      >
                        <Plus size={15} /> เพิ่มรูป
                      </button>
                    </div>

                    {currentRecord.afternoonPhotos.length > 0 && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 10, marginTop: 12 }}>
                        {currentRecord.afternoonPhotos.map((url, idx) => (
                          <div key={idx} style={{ border: '1px solid #E2E8F0', borderRadius: 10, overflow: 'hidden', background: '#F8FAFC', position: 'relative' }}>
                            <div style={{ height: 90, background: '#E2E8F0' }}>
                              <DriveImage src={url} alt={`งานบ่าย ${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            </div>
                            <div style={{ padding: '4px 6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.7rem' }}>
                              <a href={url} target="_blank" rel="noreferrer" style={{ color: '#0284C7', fontWeight: 800, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                                <ExternalLink size={11} /> ดูรูปเต็ม
                              </a>
                              <button
                                type="button"
                                onClick={() => removePhotoUrl('afternoon', idx)}
                                style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', padding: 2 }}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* ================= DIRECTOR'S EVALUATION PANEL ================= */}
            <div style={{
              background: '#FFFFFF',
              borderRadius: 18,
              border: '2px solid #0F172A',
              padding: 22,
              boxShadow: '0 8px 24px rgba(15,23,42,0.06)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
                    📋 ส่วนการตรวจรับงานและประเมินผลตามคำสั่ง (สำหรับผู้อำนวยการ / ผู้ตรวจงาน)
                  </h3>
                  <div style={{ fontSize: '0.8rem', color: '#64748B', marginTop: 2 }}>
                    คลิกติ๊กประเมินว่านักการภารโรงปฏิบัติงานได้ตรงตามคำสั่งหรือไม่ พร้อมให้ดาวความเรียบร้อย
                  </div>
                  {!canEvaluate && (
                    <div style={{
                      marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 6,
                      background: '#FEF3C7', color: '#92400E', padding: '4px 10px',
                      borderRadius: 999, fontSize: '0.75rem', fontWeight: 800,
                    }}>
                      <Lock size={13} /> เฉพาะผู้บริหาร/ผู้ดูแลระบบเท่านั้นที่ให้ดาวและประเมินผลได้ (อ่านได้อย่างเดียว)
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#334155' }}>ระดับความเรียบร้อย:</span>
                  {[1, 2, 3, 4, 5].map(star => (
                    <button
                      key={star}
                      type="button"
                      disabled={!canEvaluate}
                      onClick={() => canEvaluate && saveRecord({ qualityStars: star })}
                      style={{
                        background: 'none', border: 'none',
                        cursor: canEvaluate ? 'pointer' : 'not-allowed',
                        padding: 2,
                        opacity: canEvaluate ? 1 : 0.75,
                        color: star <= currentRecord.qualityStars ? '#F59E0B' : '#CBD5E1',
                      }}
                    >
                      <Star size={24} fill={star <= currentRecord.qualityStars ? '#F59E0B' : 'none'} />
                    </button>
                  ))}
                  <span style={{ fontWeight: 900, color: '#D97706', marginLeft: 4 }}>
                    ({currentRecord.qualityStars}/5)
                  </span>
                </div>
              </div>

              {/* 3 Big Evaluation Tick Buttons */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12, marginBottom: 16 }}>
                <button
                  type="button"
                  disabled={!canEvaluate}
                  onClick={() => applyEvalQuickStatus('ตามคำสั่งครบถ้วน', 5)}
                  style={{
                    padding: '14px 16px',
                    borderRadius: 14,
                    border: currentRecord.complianceStatus === 'ตามคำสั่งครบถ้วน' ? '2.5px solid #15803D' : '1px solid #CBD5E1',
                    background: currentRecord.complianceStatus === 'ตามคำสั่งครบถ้วน' ? '#DCFCE7' : '#F8FAFC',
                    color: '#166534',
                    fontWeight: 900,
                    fontSize: '0.92rem',
                    cursor: canEvaluate ? 'pointer' : 'not-allowed',
                    opacity: canEvaluate || currentRecord.complianceStatus === 'ตามคำสั่งครบถ้วน' ? 1 : 0.6,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <CheckCircle2 size={22} color="#15803D" />
                  <div style={{ textAlign: 'left' }}>
                    <div>✅ ปฏิบัติได้ตามคำสั่งครบถ้วน</div>
                    <div style={{ fontSize: '0.73rem', fontWeight: 700, opacity: 0.85 }}>งานเช้าและบ่ายเรียบร้อย 100%</div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!canEvaluate}
                  onClick={() => applyEvalQuickStatus('ทำได้บางส่วน', 3)}
                  style={{
                    padding: '14px 16px',
                    borderRadius: 14,
                    border: currentRecord.complianceStatus === 'ทำได้บางส่วน' ? '2.5px solid #D97706' : '1px solid #CBD5E1',
                    background: currentRecord.complianceStatus === 'ทำได้บางส่วน' ? '#FEF3C7' : '#F8FAFC',
                    color: '#92400E',
                    fontWeight: 900,
                    fontSize: '0.92rem',
                    cursor: canEvaluate ? 'pointer' : 'not-allowed',
                    opacity: canEvaluate || currentRecord.complianceStatus === 'ทำได้บางส่วน' ? 1 : 0.6,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <AlertTriangle size={22} color="#D97706" />
                  <div style={{ textAlign: 'left' }}>
                    <div>⚠️ ปฏิบัติได้บางส่วน / แก้ไขเพิ่ม</div>
                    <div style={{ fontSize: '0.73rem', fontWeight: 700, opacity: 0.85 }}>ต้องเก็บงานต่อให้ครบตามสั่ง</div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!canEvaluate}
                  onClick={() => applyEvalQuickStatus('ไม่ตรงตามคำสั่ง', 1)}
                  style={{
                    padding: '14px 16px',
                    borderRadius: 14,
                    border: currentRecord.complianceStatus === 'ไม่ตรงตามคำสั่ง' ? '2.5px solid #DC2626' : '1px solid #CBD5E1',
                    background: currentRecord.complianceStatus === 'ไม่ตรงตามคำสั่ง' ? '#FEE2E2' : '#F8FAFC',
                    color: '#991B1B',
                    fontWeight: 900,
                    fontSize: '0.92rem',
                    cursor: canEvaluate ? 'pointer' : 'not-allowed',
                    opacity: canEvaluate || currentRecord.complianceStatus === 'ไม่ตรงตามคำสั่ง' ? 1 : 0.6,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <XCircle size={22} color="#DC2626" />
                  <div style={{ textAlign: 'left' }}>
                    <div>❌ ไม่ตรงตามคำสั่ง / ยังไม่เสร็จ</div>
                    <div style={{ fontSize: '0.73rem', fontWeight: 700, opacity: 0.85 }}>แจ้งเตือนให้ปฏิบัติใหม่</div>
                  </div>
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
                <div>
                  <label style={lbl}>💬 ข้อเสนอแนะ / คำสั่งการเพิ่มเติมจาก ผู้อำนวยการ</label>
                  <input
                    value={displayRecord.evaluatorComment}
                    readOnly={!canEvaluate}
                    disabled={!canEvaluate}
                    onChange={e => updateTextField('evaluatorComment', e.target.value)}
                    onBlur={flushPendingText}
                    style={{ ...inp, width: '100%', background: canEvaluate ? '#FFFFFF' : '#F8FAFC' }}
                  />
                </div>
                <div>
                  <label style={lbl}>👤 ผู้ตรวจประเมิน</label>
                  <input
                    value={'evaluatorName' in textDraft ? (textDraft.evaluatorName ?? '') : (currentRecord.evaluatorName || (canEvaluate ? userName : ''))}
                    readOnly={!canEvaluate}
                    disabled={!canEvaluate}
                    onChange={e => updateTextField('evaluatorName', e.target.value)}
                    onBlur={flushPendingText}
                    style={{ ...inp, width: '100%', fontWeight: 800, background: canEvaluate ? '#FFFFFF' : '#F8FAFC' }}
                  />
                </div>
              </div>
            </div>
          </>
        )}

        {/* ================= TAB 2: WEEKLY SUMMARY TABLE ================= */}
        {activeTab === 'history' && (
          <div style={{ background: '#FFFFFF', borderRadius: 16, padding: 20, border: '1px solid #E2E8F0' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#0F172A' }}>
                📅 สรุปการปฏิบัติงาน นักการภารโรง ประจำสัปดาห์ {weekLabel}
              </h3>
              {staffList.length > 1 && (
                <div style={{ display: 'inline-flex', gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => setWeeklyStaffFilter('selected')}
                    style={{
                      padding: '5px 12px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer',
                      border: weeklyStaffFilter === 'selected' ? '1.5px solid #0284C7' : '1px solid #CBD5E1',
                      background: weeklyStaffFilter === 'selected' ? '#E0F2FE' : '#F8FAFC',
                      color: weeklyStaffFilter === 'selected' ? '#0369A1' : '#475569',
                    }}
                  >
                    เฉพาะ {activeSelectedStaff}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeeklyStaffFilter('all')}
                    style={{
                      padding: '5px 12px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer',
                      border: weeklyStaffFilter === 'all' ? '1.5px solid #0284C7' : '1px solid #CBD5E1',
                      background: weeklyStaffFilter === 'all' ? '#E0F2FE' : '#F8FAFC',
                      color: weeklyStaffFilter === 'all' ? '#0369A1' : '#475569',
                    }}
                  >
                    นักการทุกคน
                  </button>
                </div>
              )}
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                <thead>
                  <tr style={{ background: '#0F172A', color: 'white' }}>
                    <th style={{ padding: 10, textAlign: 'center' }}>วันที่</th>
                    <th style={{ padding: 10, textAlign: 'left' }}>ภารกิจช่วงเช้า</th>
                    <th style={{ padding: 10, textAlign: 'left' }}>ภารกิจช่วงบ่าย</th>
                    <th style={{ padding: 10, textAlign: 'center' }}>รูปหลักฐาน</th>
                    <th style={{ padding: 10, textAlign: 'center' }}>ผลการประเมินตามคำสั่ง</th>
                    <th style={{ padding: 10, textAlign: 'center' }}>คะแนนดาว</th>
                    <th style={{ padding: 10, textAlign: 'center' }}>เปิดดู</th>
                  </tr>
                </thead>
                <tbody>
                  {weekRecords.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ padding: 20, textAlign: 'center', color: '#94A3B8' }}>
                        ยังไม่มีบันทึกการปฏิบัติงานของนักการภารโรงในสัปดาห์นี้
                      </td>
                    </tr>
                  )}
                  {weekRecords.map(r => (
                    <tr key={r.id} style={{ borderBottom: '1px solid #E2E8F0' }}>
                      <td style={{ padding: 10, textAlign: 'center', fontWeight: 800 }}>{fmtThai(r.date)}</td>
                      <td style={{ padding: 10 }}>
                        <div style={{ fontWeight: 800, color: '#C2410C' }}>คำสั่ง: {r.morningOrder}</div>
                        <div style={{ fontSize: '0.76rem', color: '#475569' }}>
                          ทำแล้ว {r.morningChecklist.length} รายการ · {r.morningDetail}
                        </div>
                      </td>
                      <td style={{ padding: 10 }}>
                        <div style={{ fontWeight: 800, color: '#0369A1' }}>คำสั่ง: {r.afternoonOrder}</div>
                        <div style={{ fontSize: '0.76rem', color: '#475569' }}>
                          ทำแล้ว {r.afternoonChecklist.length} รายการ · {r.afternoonDetail}
                        </div>
                      </td>
                      <td style={{ padding: 10, textAlign: 'center', fontWeight: 800, color: '#6D28D9' }}>
                        <ImageIcon size={14} style={{ verticalAlign: 'middle' }} /> {(r.morningPhotos?.length || 0) + (r.afternoonPhotos?.length || 0)} รูป
                      </td>
                      <td style={{ padding: 10, textAlign: 'center' }}>
                        <span style={{
                          padding: '4px 10px', borderRadius: 999, fontWeight: 800, fontSize: '0.75rem',
                          background: r.complianceStatus === 'ตามคำสั่งครบถ้วน' ? '#DCFCE7' : r.complianceStatus === 'ทำได้บางส่วน' ? '#FEF3C7' : r.complianceStatus === 'รอตรวจประเมิน' ? '#F1F5F9' : '#FEE2E2',
                          color: r.complianceStatus === 'ตามคำสั่งครบถ้วน' ? '#166534' : r.complianceStatus === 'ทำได้บางส่วน' ? '#92400E' : r.complianceStatus === 'รอตรวจประเมิน' ? '#475569' : '#991B1B',
                        }}>
                          {r.complianceStatus}
                        </span>
                      </td>
                      <td style={{ padding: 10, textAlign: 'center', fontWeight: 900, color: '#D97706' }}>
                        {r.qualityStars > 0 ? `⭐ ${r.qualityStars} / 5` : 'รอประเมิน'}
                      </td>
                      <td style={{ padding: 10, textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setDate(r.date);
                            if (staffList.includes(r.staffName)) setSelectedStaff(r.staffName);
                            setActiveTab('daily');
                          }}
                          style={{
                            background: '#F1F5F9', border: '1px solid #CBD5E1',
                            borderRadius: 6, padding: '5px 10px', fontWeight: 800, fontSize: '0.75rem', cursor: 'pointer',
                          }}
                        >
                          เปิดตรวจ
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* ================= OFFICIAL A4 PRINT SHEET (DAILY OR WEEKLY BASED ON ACTIVE TAB) ================= */}
      <OfficialDocument className="only-print-janitor">
        {activeTab === 'history' ? (
          <>
            <OfficialHeader
              title="แบบรายงานสรุปการปฏิบัติงานของนักการภารโรงประจำสัปดาห์"
              lines={[
                `ประจำสัปดาห์ ${weekLabel}${weeklyStaffFilter === 'selected' ? `   ผู้ปฏิบัติงาน ${activeSelectedStaff}` : ''}`,
              ]}
            />

            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5pt', marginBottom: 10 }}>
              <thead>
                <tr>
                  <th style={{ ...officialTh, width: '11%' }}>วันที่</th>
                  <th style={{ ...officialTh, width: '14%' }}>ผู้ปฏิบัติงาน</th>
                  <th style={{ ...officialTh, width: '24%' }}>ภารกิจช่วงเช้า</th>
                  <th style={{ ...officialTh, width: '24%' }}>ภารกิจช่วงบ่าย</th>
                  <th style={{ ...officialTh, width: '6%' }}>รูป</th>
                  <th style={{ ...officialTh, width: '10%' }}>ผลการตรวจ</th>
                  <th style={{ ...officialTh, width: '11%' }}>คะแนน/ความเห็น</th>
                </tr>
              </thead>
              <tbody>
                {weekRecords.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ ...officialTd, padding: 14 }}>
                      ยังไม่มีบันทึกการปฏิบัติงานของนักการภารโรงในสัปดาห์นี้
                    </td>
                  </tr>
                ) : (
                  [...weekRecords]
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map(r => (
                      <tr key={r.id}>
                        <td style={{ ...officialTd, fontWeight: 700 }}>{fmtThai(r.date)}</td>
                        <td style={officialTdLeft}>{r.staffName}</td>
                        <td style={officialTdLeft}>
                          <div><b>คำสั่ง:</b> {r.morningOrder || '-'}</div>
                          <div>
                            ทำแล้ว {r.morningChecklist?.length || 0} รายการ
                            {r.morningDetail ? ` · ${r.morningDetail}` : ''}
                          </div>
                        </td>
                        <td style={officialTdLeft}>
                          <div><b>คำสั่ง:</b> {r.afternoonOrder || '-'}</div>
                          <div>
                            ทำแล้ว {r.afternoonChecklist?.length || 0} รายการ
                            {r.afternoonDetail ? ` · ${r.afternoonDetail}` : ''}
                          </div>
                        </td>
                        <td style={officialTd}>
                          {(r.morningPhotos?.length || 0) + (r.afternoonPhotos?.length || 0)}
                        </td>
                        <td style={officialTd}>{r.complianceStatus}</td>
                        <td style={officialTd}>
                          <div style={{ fontWeight: 700 }}>
                            {r.qualityStars > 0 ? `${r.qualityStars}/5 ดาว` : 'รอประเมิน'}
                          </div>
                          {r.evaluatorComment && <div style={{ fontSize: '12pt' }}>{r.evaluatorComment}</div>}
                        </td>
                      </tr>
                    ))
                )}
              </tbody>
            </table>

            <div style={{ border: '1px solid #000', padding: '6px 10px', marginBottom: 14, fontSize: '15pt', lineHeight: 1.45 }}>
              <b>สรุปประจำสัปดาห์:</b> บันทึกงาน {weekStats.total} วัน &nbsp;|&nbsp;
              ปฏิบัติได้ตามคำสั่งครบถ้วน {weekStats.fullPass} วัน &nbsp;|&nbsp;
              ทำได้บางส่วน {weekStats.partial} วัน &nbsp;|&nbsp;
              คะแนนเฉลี่ย {weekStats.avgStars !== null ? `${weekStats.avgStars.toFixed(1)} / 5.0 ดาว` : 'ยังไม่ประเมิน'} &nbsp;|&nbsp;
              รูปภาพหลักฐาน {weekStats.totalPhotos} รูป
            </div>

            <SignatureBlock signers={[
              { role: 'ผู้ปฏิบัติงาน', name: weeklyStaffFilter === 'selected' ? activeSelectedStaff : '', position: 'นักการภารโรง' },
              DIRECTOR_SIGNER,
            ]} />
          </>
        ) : (
          <>
            <OfficialHeader
              title="แบบรายงานและประเมินผลการปฏิบัติงานของนักการภารโรงประจำวัน (เช้า - บ่าย)"
              lines={[`ประจำวันที่ ${fmtThai(date)}   ผู้ปฏิบัติงาน ${displayRecord.staffName}`]}
            />

            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14pt', marginBottom: 12 }}>
              <thead>
                <tr>
                  <th style={{ ...officialTh, width: '16%' }}>ช่วงเวลา</th>
                  <th style={{ ...officialTh, width: '30%' }}>คำสั่งงานที่ได้รับมอบหมาย</th>
                  <th style={{ ...officialTh, width: '38%' }}>รายการปฏิบัติงานจริง</th>
                  <th style={{ ...officialTh, width: '16%' }}>หลักฐานรูปภาพ</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={{ ...officialTd, fontWeight: 700 }}>
                    ช่วงเช้า<br />(07:00 - 12:00 น.)
                  </td>
                  <td style={officialTdLeft}>{displayRecord.morningOrder}</td>
                  <td style={officialTdLeft}>
                    <ul style={{ margin: '0 0 4px 16px', padding: 0 }}>
                      {displayRecord.morningChecklist.map(c => <li key={c}>{c}</li>)}
                    </ul>
                    <div><b>สรุป:</b> {displayRecord.morningDetail}</div>
                  </td>
                  <td style={officialTd}>
                    แนบลิงก์รูปภาพ<br /><b>{displayRecord.morningPhotos.length} รูป</b>
                  </td>
                </tr>
                <tr>
                  <td style={{ ...officialTd, fontWeight: 700 }}>
                    ช่วงบ่าย<br />(13:00 - 16:30 น.)
                  </td>
                  <td style={officialTdLeft}>{displayRecord.afternoonOrder}</td>
                  <td style={officialTdLeft}>
                    <ul style={{ margin: '0 0 4px 16px', padding: 0 }}>
                      {displayRecord.afternoonChecklist.map(c => <li key={c}>{c}</li>)}
                    </ul>
                    <div><b>สรุป:</b> {displayRecord.afternoonDetail}</div>
                  </td>
                  <td style={officialTd}>
                    แนบลิงก์รูปภาพ<br /><b>{displayRecord.afternoonPhotos.length} รูป</b>
                  </td>
                </tr>
              </tbody>
            </table>

            {/* Evaluation Result Box */}
            <div style={{ border: '1px solid #000', padding: '8px 12px', marginBottom: 14, fontSize: '15pt', lineHeight: 1.5 }}>
              <div style={{ fontWeight: 700, textDecoration: 'underline', marginBottom: 4 }}>
                ผลการตรวจประเมินการปฏิบัติงานตามคำสั่ง (โดยผู้บริหารสถานศึกษา)
              </div>
              <div>
                <b>ผลการประเมิน:</b> &nbsp;
                [ {displayRecord.complianceStatus === 'ตามคำสั่งครบถ้วน' ? '✓' : ' '} ] ปฏิบัติงานได้ตามคำสั่งครบถ้วน &nbsp;&nbsp;
                [ {displayRecord.complianceStatus === 'ทำได้บางส่วน' ? '✓' : ' '} ] ปฏิบัติได้บางส่วน &nbsp;&nbsp;
                [ {displayRecord.complianceStatus === 'ไม่ตรงตามคำสั่ง' ? '✓' : ' '} ] ไม่ตรงตามคำสั่ง
              </div>
              <div>
                <b>ระดับคุณภาพความเรียบร้อย:</b> {displayRecord.qualityStars} / 5 ดาว
              </div>
              <div>
                <b>ข้อเสนอแนะ / คำสั่งการของผู้อำนวยการ:</b> {displayRecord.evaluatorComment}
              </div>
            </div>

            <SignatureBlock signers={[
              { role: 'ผู้ปฏิบัติงาน', name: displayRecord.staffName, position: 'นักการภารโรง' },
              DIRECTOR_SIGNER,
            ]} />
          </>
        )}
      </OfficialDocument>

      <style>{`
        .only-print-janitor { display: none; }
        @media print {
          @page { size: A4 portrait; margin: 20mm 20mm 20mm 30mm; }
          .no-print { display: none !important; }
          .only-print-janitor { display: block !important; }
        }
      `}</style>
    </SmartSchoolLayout>
  );
}

const fmtThai = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[(m || 1) - 1]} ${(y || 2026) + 543}`;
};

const lbl: React.CSSProperties = {
  display: 'block',
  fontSize: '0.76rem',
  fontWeight: 800,
  color: '#334155',
  marginBottom: 4,
};

const inp: React.CSSProperties = {
  padding: '8px 12px',
  borderRadius: 8,
  border: '1px solid #CBD5E1',
  fontSize: '0.86rem',
  color: '#0F172A',
};

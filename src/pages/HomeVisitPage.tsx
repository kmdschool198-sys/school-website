import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type { InputHTMLAttributes } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster, type UnifiedStudent } from '../utils/useSchoolRoster';
import { sameStudent } from '../utils/studentKey';
import {
  Home, Printer, Download, CheckCircle2, HeartHandshake, ExternalLink,
  MapPin, Navigation, Search, AlertCircle, ArrowLeft,
} from 'lucide-react';
import SmartSchoolLayout from '../components/SmartSchoolLayout';
import TeacherLoginGate from '../components/TeacherLoginGate';
import DriveImage from '../components/DriveImage';
import { useTeacherAuth, type Role } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { downloadCsvReport } from '../utils/csvReport';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, officialTh, officialTd, officialTdLeft } from '../components/print/officialStyles';
import { useStaffScope } from '../utils/staffScope';
import { todayIso } from '../utils/dates';

const STORAGE_HOME_VISIT_KEY = 'kmd_home_visits_v1';

export type EconomicStatus = 'ปกติ' | 'ยากจน' | 'ยากจนพิเศษ (กสศ.)';
export type LivingWith = 'บิดา-มารดา' | 'บิดาหรือมารดาเลี้ยงเดี่ยว' | 'ปู่ย่าตายาย/ญาติ';
type VisitFilter = 'all' | 'unvisited' | 'eef' | 'scholarship';

export interface HomeVisitRecord {
  studentCode: string;
  studentId?: string;      // student_xxxx (records saved before this field have only studentCode)
  visited: boolean;
  visitDate: string;
  economicStatus: EconomicStatus;
  livingWith: LivingWith;
  scholarshipNeed: boolean;
  photoUrl: string;
  note: string;
  gpsLat?: number;
  gpsLng?: number;
  updatedAt: number;
}

const isValidHttpUrl = (url: string): boolean => /^https?:\/\/.+/i.test(url.trim());

const fmtThaiDate = (iso?: string): string => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[(m || 1) - 1]} ${y + 543}`;
};

function findVisitForStudent(
  recordsMap: Record<string, HomeVisitRecord>,
  st: { id: string; code: string; name: string },
): { key: string; rec?: HomeVisitRecord } {
  for (const [key, val] of Object.entries(recordsMap)) {
    if (sameStudent({ ...val, studentCode: val.studentCode || key }, st)) {
      return { key, rec: val };
    }
  }
  if (recordsMap[st.code]) return { key: st.code, rec: recordsMap[st.code] };
  if (recordsMap[st.id]) return { key: st.id, rec: recordsMap[st.id] };
  return { key: st.code, rec: undefined };
}

function mapsUrlForStudent(st: UnifiedStudent, rec?: HomeVisitRecord): string | null {
  if (typeof rec?.gpsLat === 'number' && typeof rec?.gpsLng === 'number') {
    return `https://www.google.com/maps/search/?api=1&query=${rec.gpsLat},${rec.gpsLng}`;
  }
  const addr = (st.address || '').trim();
  if (addr && addr !== '-') {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`;
  }
  return null;
}

/**
 * A text input that keeps what the teacher types locally and saves it 600 ms after typing stops,
 * on blur, or when it unmounts, instead of writing Firestore on every keystroke.
 */
function DebouncedInput({ value, onCommit, delay = 600, ...rest }: {
  value: string;
  onCommit: (v: string) => void;
  delay?: number;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const commitRef = useRef(onCommit);
  const valueRef = useRef(value);

  useEffect(() => {
    commitRef.current = onCommit;
    valueRef.current = value;
  }, [onCommit, value]);

  const flush = useCallback((clearDraft: boolean) => {
    if (timer.current !== undefined) { window.clearTimeout(timer.current); timer.current = undefined; }
    const v = pending.current;
    pending.current = null;
    if (clearDraft) setDraft(null);
    if (v !== null && v !== valueRef.current) commitRef.current(v);
  }, []);

  useEffect(() => () => flush(false), [flush]);

  return (
    <input
      {...rest}
      value={draft ?? value}
      onChange={e => {
        setDraft(e.target.value);
        pending.current = e.target.value;
        if (timer.current !== undefined) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => flush(true), delay);
      }}
      onBlur={e => { flush(true); rest.onBlur?.(e); }}
    />
  );
}

export default function HomeVisitPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) {
    return <TeacherLoginGate title="🏠 ระบบบันทึกการเยี่ยมบ้านนักเรียน & คัดกรองทุน กสศ." />;
  }
  return <HomeVisitContent role={auth.role} userName={auth.name} />;
}

function HomeVisitContent({ role, userName }: { role: Role; userName: string }) {
  const { classes: allRosterClasses, loaded: rosterLoaded } = useSchoolRoster();
  // a teacher sees and changes only the classes they are homeroom teacher of; admins see every class
  const staffScope = useStaffScope({ role, name: userName, authed: true }, allRosterClasses);
  const rosters = useMemo(() => allRosterClasses.filter(c => staffScope.canManageClass(c)), [allRosterClasses, staffScope]);
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [filterMode, setFilterMode] = useState<VisitFilter>('all');
  const [search, setSearch] = useState('');
  const [individualPrintStudent, setIndividualPrintStudent] = useState<UnifiedStudent | null>(null);
  const [gpsBusyCode, setGpsBusyCode] = useState<string | null>(null);
  const [records, setRecords] = useState<Record<string, HomeVisitRecord>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_HOME_VISIT_KEY);
      if (raw) return JSON.parse(raw) as Record<string, HomeVisitRecord>;
    } catch { /* ignore */ }
    return {};
  });
  const [toastState, setToastState] = useState<{ text: string; error?: boolean } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [visitsLoaded, setVisitsLoaded] = useState(false);
  const toastTimerRef = useRef<number | undefined>(undefined);
  // latest records for writes that fire later (debounced inputs flushing on unmount)
  const recordsRef = useRef(records);

  useEffect(() => {
    recordsRef.current = records;
  }, [records]);

  const showToast = useCallback((text: string, error = false) => {
    setToastState({ text, error });
    if (toastTimerRef.current !== undefined) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastState(null), error ? 4500 : 2500);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current !== undefined) window.clearTimeout(toastTimerRef.current);
  }, []);

  const firestoreAuthed = useFirestoreAuthed();
  // Subscribe to Firestore: prefer remote snapshot as authoritative source of truth
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      doc(db, 'config', 'home_visits'),
      snap => {
        setSyncError(null);
        if (snap.exists() && snap.data()?.records) {
          const remote = snap.data().records as Record<string, HomeVisitRecord>;
          recordsRef.current = remote;
          setRecords(remote);
          try { localStorage.setItem(STORAGE_HOME_VISIT_KEY, JSON.stringify(remote)); } catch { /* ignore */ }
        }
        setVisitsLoaded(true);
      },
      err => {
        console.error('HomeVisitPage: failed to load home_visits', err);
        const msg = '⚠️ โหลดข้อมูลเยี่ยมบ้านจากระบบไม่สำเร็จ (กำลังแสดงข้อมูลแคชในเครื่อง)';
        setSyncError(msg);
        showToast(msg, true);
        setVisitsLoaded(true);
      },
    );
  }, [firestoreAuthed, showToast]);

  const currentClass = useMemo(
    () => rosters.find(c => c.classId === selectedClassId) || rosters[0],
    [rosters, selectedClassId]
  );

  // A student nobody has visited yet starts as not visited with an empty note, so the
  // printed report and the executive dashboard never count visits that did not happen
  const updateVisit = useCallback(async (
    st: UnifiedStudent,
    patch: Partial<HomeVisitRecord>,
  ): Promise<boolean> => {
    if (!visitsLoaded || !rosterLoaded) {
      showToast('⏳ กำลังโหลดข้อมูลเยี่ยมบ้านจากระบบ กรุณารอสักครู่', true);
      return false;
    }
    if ('photoUrl' in patch) {
      const trimmed = (patch.photoUrl || '').trim();
      if (trimmed && !isValidHttpUrl(trimmed)) {
        showToast('❌ ลิงก์รูปถ่ายต้องขึ้นต้นด้วย http:// หรือ https:// เท่านั้น', true);
        return false;
      }
      patch = { ...patch, photoUrl: trimmed };
    }

    const now = Date.now();
    const prevMap = recordsRef.current;
    const { key, rec: existingFound } = findVisitForStudent(prevMap, st);
    const existing: HomeVisitRecord = existingFound || {
      studentCode: st.code,
      visited: false,
      visitDate: '',
      economicStatus: 'ปกติ',
      livingWith: 'บิดา-มารดา',
      scholarshipNeed: false,
      photoUrl: '',
      note: '',
      updatedAt: now,
    };
    const nextRec: HomeVisitRecord = {
      ...existing,
      ...patch,
      studentCode: existing.studentCode || st.code,
      studentId: st.id,
      updatedAt: now,
    };
    const nextMap = { ...prevMap, [key]: nextRec };
    recordsRef.current = nextMap;
    setRecords(nextMap);
    try { localStorage.setItem(STORAGE_HOME_VISIT_KEY, JSON.stringify(nextMap)); } catch { /* ignore */ }
    try {
      // only this student's record: a stale copy of other students on this device never overwrites theirs
      await setDoc(doc(db, 'config', 'home_visits'), { records: { [key]: nextRec }, updatedAt: now }, { merge: true });
      setSyncError(null);
      showToast('บันทึกข้อมูลการเยี่ยมบ้านแล้ว');
      return true;
    } catch (err) {
      console.error('HomeVisitPage: failed to save home_visits', err);
      // Roll back optimistic state + cache on write failure
      recordsRef.current = prevMap;
      setRecords(prevMap);
      try { localStorage.setItem(STORAGE_HOME_VISIT_KEY, JSON.stringify(prevMap)); } catch { /* ignore */ }
      const errText = '❌ บันทึกขึ้นฐานข้อมูลไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ตหรือสิทธิ์แล้วลองใหม่';
      setSyncError(errText);
      showToast(errText, true);
      return false;
    }
  }, [showToast, visitsLoaded, rosterLoaded]);

  const captureGps = (st: UnifiedStudent) => {
    if (!visitsLoaded || !rosterLoaded) {
      showToast('⏳ กำลังโหลดข้อมูลเยี่ยมบ้านจากระบบ กรุณารอสักครู่', true);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      showToast('❌ เบราว์เซอร์นี้ไม่รองรับการเก็บพิกัด GPS', true);
      return;
    }
    setGpsBusyCode(st.code);
    navigator.geolocation.getCurrentPosition(
      async pos => {
        setGpsBusyCode(null);
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const gpsTag = `[GPS: ${lat}, ${lng}]`;
        // Always read latest record from ref (never stale closure)
        const { rec: latestRec } = findVisitForStudent(recordsRef.current, st);
        const cleanedNote = (latestRec?.note || '').replace(/\[GPS:\s*[-0-9.,\s]+\]/g, '').trim();
        const nextNote = cleanedNote ? `${cleanedNote} ${gpsTag}` : gpsTag;
        const ok = await updateVisit(st, { gpsLat: lat, gpsLng: lng, note: nextNote });
        if (ok) {
          showToast(`📌 เก็บพิกัด GPS ของ ${st.name} แล้ว (${lat}, ${lng})`);
        }
      },
      err => {
        setGpsBusyCode(null);
        showToast(`❌ ดึงพิกัด GPS ไม่สำเร็จ: ${err.message || 'กรุณาอนุญาตการเข้าถึงตำแหน่ง'}`, true);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const exportVisitCsv = () => {
    if (!currentClass) return;
    const rows: Array<Array<string | number>> = [
      [`รายงานสรุปการเยี่ยมบ้านนักเรียนและคัดกรองความยากจน ชั้น ${currentClass.fullClassName}`],
      ['เลขที่', 'รหัส', 'ชื่อ-สกุล', 'ผู้ปกครอง (DMC)', 'ที่อยู่ (DMC)', 'สถานะเยี่ยมบ้าน', 'วันที่เยี่ยม', 'สถานะเศรษฐกิจ', 'อาศัยอยู่กับ', 'ขอรับทุนอุดหนุน', 'พิกัด GPS', 'ลิงก์รูปถ่าย', 'หมายเหตุ'],
      ...currentClass.students.map(st => {
        const { rec } = findVisitForStudent(records, st);
        const gpsText = typeof rec?.gpsLat === 'number' && typeof rec?.gpsLng === 'number'
          ? `${rec.gpsLat}, ${rec.gpsLng}`
          : '-';
        return [
          st.no,
          st.code,
          st.name,
          st.guardianName || '-',
          st.address || '-',
          rec?.visited ? 'เยี่ยมแล้ว' : 'ยังไม่เยี่ยม',
          rec?.visited && rec.visitDate ? fmtThaiDate(rec.visitDate) : '-',
          rec?.economicStatus || '-',
          rec?.livingWith || '-',
          rec?.scholarshipNeed ? 'ต้องการทุน' : '-',
          gpsText,
          rec?.photoUrl && isValidHttpUrl(rec.photoUrl) ? rec.photoUrl : '-',
          rec?.visited ? (rec.note || '-') : 'ยังไม่เยี่ยม',
        ];
      }),
    ];
    downloadCsvReport(`เยี่ยมบ้าน_${currentClass.shortClass}`, rows);
  };

  const stats = useMemo(() => {
    if (!currentClass) return { total: 0, visited: 0, unvisited: 0, poor: 0, eef: 0, needScholarship: 0 };
    let visited = 0, poor = 0, eef = 0, needScholarship = 0;
    currentClass.students.forEach(st => {
      const { rec: r } = findVisitForStudent(records, st);
      if (r?.visited) visited += 1;
      if (r?.economicStatus === 'ยากจน' || r?.economicStatus === 'ยากจนพิเศษ (กสศ.)') poor += 1;
      if (r?.economicStatus === 'ยากจนพิเศษ (กสศ.)') eef += 1;
      if (r?.scholarshipNeed) needScholarship += 1;
    });
    return {
      total: currentClass.students.length,
      visited,
      unvisited: currentClass.students.length - visited,
      poor,
      eef,
      needScholarship,
    };
  }, [currentClass, records]);

  const filteredStudents = useMemo(() => {
    if (!currentClass) return [];
    const q = search.trim();
    return currentClass.students.filter(st => {
      const { rec } = findVisitForStudent(records, st);
      if (filterMode === 'unvisited' && rec?.visited) return false;
      if (filterMode === 'eef' && rec?.economicStatus !== 'ยากจนพิเศษ (กสศ.)') return false;
      if (filterMode === 'scholarship' && !rec?.scholarshipNeed) return false;
      if (q) {
        const hay = `${st.name} ${st.code} ${st.guardianName || ''} ${st.address || ''}`;
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [currentClass, records, filterMode, search]);

  if (!currentClass) {
    return (
      <SmartSchoolLayout pageTitle="ระบบเยี่ยมบ้านนักเรียน & คัดกรองทุน">
        <div style={{ maxWidth: 520, margin: '40px auto', background: 'white', border: '1px solid #E2E8F0', borderRadius: 16, padding: '32px 24px', textAlign: 'center' }}>
          <Home size={40} color="#94A3B8" />
          <div style={{ fontSize: '1.1rem', fontWeight: 900, color: '#0F172A', marginTop: 10 }}>
            {!rosterLoaded ? 'กำลังโหลดรายชื่อชั้นเรียน…' : 'ยังไม่มีห้องเรียนที่คุณดูแล'}
          </div>
          <div style={{ fontSize: '0.86rem', color: '#64748B', marginTop: 6, lineHeight: 1.6 }}>
            {!rosterLoaded
              ? 'กรุณารอสักครู่ ระบบกำลังดึงข้อมูลห้องเรียนจากฐานข้อมูล'
              : 'ระบบเยี่ยมบ้านแสดงเฉพาะห้องที่คุณเป็นครูประจำชั้น หากข้อมูลไม่ถูกต้อง โปรดแจ้งแอดมินให้ตรวจสอบชื่อครูประจำชั้นในทะเบียนห้องเรียน'}
          </div>
        </div>
      </SmartSchoolLayout>
    );
  }

  // ─── Individual Student A4 Home Visit Report Preview Mode ───
  if (individualPrintStudent) {
    const { rec } = findVisitForStudent(records, individualPrintStudent);
    const hasPhoto = !!(rec?.photoUrl && isValidHttpUrl(rec.photoUrl));
    return (
      <div className="hv-individual-wrapper" style={{ background: '#475569', minHeight: '100vh', padding: '20px 14px' }}>
        <div
          className="no-print"
          style={{
            maxWidth: '210mm', margin: '0 auto 16px', background: 'white', borderRadius: 14,
            padding: '12px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            flexWrap: 'wrap', gap: 10, boxShadow: '0 10px 26px rgba(0,0,0,0.22)',
          }}
        >
          <button
            type="button"
            onClick={() => setIndividualPrintStudent(null)}
            style={{
              background: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: 8, padding: '8px 14px',
              fontWeight: 800, cursor: 'pointer', color: '#0F172A', display: 'inline-flex', alignItems: 'center', gap: 6,
            }}
          >
            <ArrowLeft size={16} /> กลับหน้ารายชื่อเยี่ยมบ้าน
          </button>
          <div style={{ fontWeight: 900, color: '#0F172A', fontSize: '0.92rem' }}>
            🏠 แบบรายงานการเยี่ยมบ้านรายบุคคล — {individualPrintStudent.name}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <WordExportButton
              fileName={`แบบเยี่ยมบ้านรายคน_${individualPrintStudent.name}`}
              selector=".hv-individual-sheet"
              label="ดาวน์โหลด Word (.docx)"
              style={{ borderRadius: 10, padding: '9px 16px', fontSize: '0.86rem', background: '#0369A1' }}
            />
            <button
              type="button"
              onClick={() => window.print()}
              style={{
                background: '#1D4ED8', color: 'white', border: 'none', borderRadius: 10,
                padding: '9px 18px', fontWeight: 800, fontSize: '0.88rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <Printer size={16} /> สั่งพิมพ์ A4
            </button>
          </div>
        </div>

        <OfficialDocument className="hv-individual-sheet" style={{ margin: '0 auto', boxShadow: '0 12px 30px rgba(0,0,0,0.28)' }}>
          <OfficialHeader
            title="แบบบันทึกการเยี่ยมบ้านนักเรียนรายบุคคล (ระบบดูแลช่วยเหลือนักเรียน)"
            lines={[`ชั้น ${currentClass.fullClassName} (${currentClass.label})   ครูประจำชั้น ${currentClass.homeroomTeacher || '........................................'}`]}
          />

          <div className="official-section-title">1. ข้อมูลพื้นฐานของนักเรียนและครอบครัว</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '15pt', marginBottom: 12 }}>
            <tbody>
              <tr>
                <th style={{ ...officialTh, width: '24%', textAlign: 'left' }}>ชื่อ - นามสกุลนักเรียน</th>
                <td style={{ ...officialTdLeft, width: '42%' }}>{individualPrintStudent.name}</td>
                <th style={{ ...officialTh, width: '16%', textAlign: 'left' }}>รหัสประจำตัว</th>
                <td style={{ ...officialTd, width: '18%' }}>{individualPrintStudent.code}</td>
              </tr>
              <tr>
                <th style={{ ...officialTh, textAlign: 'left' }}>ระดับชั้น / เลขที่</th>
                <td style={officialTdLeft}>{currentClass.fullClassName} เลขที่ {individualPrintStudent.no}</td>
                <th style={{ ...officialTh, textAlign: 'left' }}>วันที่เยี่ยมบ้าน</th>
                <td style={officialTd}>{rec?.visited && rec.visitDate ? fmtThaiDate(rec.visitDate) : (rec?.visited ? 'เยี่ยมแล้ว' : 'ยังไม่เยี่ยม')}</td>
              </tr>
              <tr>
                <th style={{ ...officialTh, textAlign: 'left' }}>ชื่อผู้ปกครอง (DMC)</th>
                <td style={officialTdLeft}>{individualPrintStudent.guardianName || '-'}</td>
                <th style={{ ...officialTh, textAlign: 'left' }}>ความสัมพันธ์</th>
                <td style={officialTd}>{individualPrintStudent.guardianRelation || '-'}</td>
              </tr>
              <tr>
                <th style={{ ...officialTh, textAlign: 'left' }}>ที่อยู่ตามทะเบียน DMC</th>
                <td colSpan={3} style={officialTdLeft}>{individualPrintStudent.address || '-'}</td>
              </tr>
              {typeof rec?.gpsLat === 'number' && typeof rec?.gpsLng === 'number' && (
                <tr>
                  <th style={{ ...officialTh, textAlign: 'left' }}>พิกัด GPS บ้านนักเรียน</th>
                  <td colSpan={3} style={officialTdLeft}>{rec.gpsLat}, {rec.gpsLng}</td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="official-section-title">2. ผลการคัดกรองและสภาพความเป็นอยู่</div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '15pt', marginBottom: 12 }}>
            <tbody>
              <tr>
                <th style={{ ...officialTh, width: '28%', textAlign: 'left' }}>สถานะการเยี่ยมบ้าน</th>
                <td style={officialTdLeft}>
                  {rec?.visited ? `เยี่ยมบ้านเรียบร้อยแล้ว${rec.visitDate ? ` (วันที่ ${fmtThaiDate(rec.visitDate)})` : ''}` : 'ยังไม่ได้ดำเนินการเยี่ยมบ้าน'}
                </td>
              </tr>
              <tr>
                <th style={{ ...officialTh, textAlign: 'left' }}>สถานะทางเศรษฐกิจ</th>
                <td style={officialTdLeft}>{rec?.economicStatus || 'ปกติ'}</td>
              </tr>
              <tr>
                <th style={{ ...officialTh, textAlign: 'left' }}>ปัจจุบันนักเรียนอาศัยอยู่กับ</th>
                <td style={officialTdLeft}>{rec?.livingWith || 'บิดา-มารดา'}</td>
              </tr>
              <tr>
                <th style={{ ...officialTh, textAlign: 'left' }}>การเสนอขอรับทุนอุดหนุน</th>
                <td style={officialTdLeft}>{rec?.scholarshipNeed ? 'เสนอขอรับทุนอุดหนุน / ทุน กสศ.' : 'ปกติ (ไม่ได้เสนอขอทุน)'}</td>
              </tr>
              <tr>
                <th style={{ ...officialTh, textAlign: 'left', verticalAlign: 'top' }}>บันทึกสภาพครอบครัว / ข้อเสนอแนะ</th>
                <td style={{ ...officialTdLeft, minHeight: 70, padding: '6px 8px' }}>
                  {rec?.note || '........................................................................................................................'}
                </td>
              </tr>
              <tr>
                <th style={{ ...officialTh, textAlign: 'left' }}>ลิงก์ภาพถ่ายการเยี่ยมบ้าน</th>
                <td style={{ ...officialTdLeft, wordBreak: 'break-all', fontSize: '13pt' }}>
                  {hasPhoto ? rec?.photoUrl : '-'}
                </td>
              </tr>
            </tbody>
          </table>

          {hasPhoto && (
            <div className="official-avoid-break" style={{ textAlign: 'center', margin: '10pt 0' }}>
              <div style={{ fontWeight: 700, fontSize: '15pt', marginBottom: 6 }}>ภาพถ่ายประกอบการเยี่ยมบ้านนักเรียน</div>
              <DriveImage
                src={rec!.photoUrl}
                alt={`ภาพถ่ายเยี่ยมบ้าน ${individualPrintStudent.name}`}
                style={{ maxWidth: '115mm', maxHeight: '72mm', objectFit: 'contain', border: '1px solid #000', padding: 4 }}
              />
            </div>
          )}

          <SignatureBlock signers={[
            { role: 'ผู้ปกครองนักเรียน', name: individualPrintStudent.guardianName !== '-' ? individualPrintStudent.guardianName : '', position: 'ผู้ปกครองนักเรียน' },
            { role: 'ครูประจำชั้น', name: currentClass.homeroomTeacher, position: `ครูประจำชั้น ${currentClass.label}` },
            DIRECTOR_SIGNER,
          ]} />
        </OfficialDocument>

        <style>{`
          @media print {
            @page { size: A4 portrait; margin: 20mm 20mm 20mm 30mm; }
            .no-print { display: none !important; }
            .hv-individual-wrapper { background: #FFFFFF !important; padding: 0 !important; }
          }
        `}</style>
      </div>
    );
  }

  return (
    <SmartSchoolLayout pageTitle="ระบบเยี่ยมบ้านนักเรียน & คัดกรองทุน">
      <div className="no-print">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 900, color: '#0F172A', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Home size={24} color="#059669" /> ระบบบันทึกการเยี่ยมบ้านนักเรียน & คัดกรองนักเรียนยากจนพิเศษ (กสศ.)
            </h1>
            <div style={{ fontSize: '0.82rem', color: '#64748B', marginTop: 2 }}>
              ดึงชื่อผู้ปกครองและที่อยู่จากทะเบียน DMC อัตโนมัติ · นำทาง Google Maps & เก็บพิกัด GPS · พิมพ์สรุปทั้งห้อง/รายคน A4
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {toastState && (
              <span style={{
                background: toastState.error ? '#FEE2E2' : '#DCFCE7',
                color: toastState.error ? '#B91C1C' : '#15803D',
                padding: '8px 12px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 800,
                display: 'inline-flex', alignItems: 'center', gap: 5,
              }}>
                {toastState.error ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />} {toastState.text}
              </span>
            )}
            <WordExportButton
              fileName={`สรุปเยี่ยมบ้าน_${currentClass.label}`}
              selector=".only-print-visit"
              label="ดาวน์โหลด Word (.docx)"
              style={{ borderRadius: 999, padding: '9px 18px', fontSize: '0.84rem', background: '#0369A1' }}
            />
            <button onClick={() => window.print()} style={{ background: '#1E293B', color: 'white', border: 'none', borderRadius: 999, padding: '9px 18px', fontWeight: 800, fontSize: '0.84rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Printer size={15} /> พิมพ์สรุปเยี่ยมบ้าน (A4)
            </button>
            <button onClick={exportVisitCsv} style={{ background: '#15803D', color: 'white', border: 'none', borderRadius: 999, padding: '9px 18px', fontWeight: 800, fontSize: '0.84rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Download size={15} /> ส่งออก Excel (CSV)
            </button>
          </div>
        </div>

        {/* Persistent Error Banner if Firestore load or save fails */}
        {syncError && (
          <div style={{
            background: '#FEF2F2', border: '1.5px solid #FCA5A5', color: '#991B1B',
            padding: '10px 14px', borderRadius: 12, marginBottom: 14, fontWeight: 800,
            fontSize: '0.84rem', display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <AlertCircle size={18} />
            <span>{syncError}</span>
          </div>
        )}

        {/* KPI Strip */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 16 }}>
          <div style={{ background: 'white', padding: '14px 16px', borderRadius: 14, borderLeft: '5px solid #0284C7', border: '1px solid #E2E8F0' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748B' }}>นักเรียนในชั้น {currentClass.label}</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#0F172A' }}>{stats.total} คน</div>
          </div>
          <div style={{ background: 'white', padding: '14px 16px', borderRadius: 14, borderLeft: '5px solid #16A34A', border: '1px solid #E2E8F0' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748B' }}>🏠 เยี่ยมบ้านแล้ว</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#15803D' }}>{stats.visited} / {stats.total} คน</div>
          </div>
          <div style={{ background: 'white', padding: '14px 16px', borderRadius: 14, borderLeft: '5px solid #EA580C', border: '1px solid #E2E8F0' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748B' }}>📉 ครอบครัวยากจน / ยากจนพิเศษ</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#C2410C' }}>{stats.poor} คน</div>
          </div>
          <div style={{ background: 'white', padding: '14px 16px', borderRadius: 14, borderLeft: '5px solid #8B5CF6', border: '1px solid #E2E8F0' }}>
            <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#64748B' }}>🎓 เสนอขอรับทุนอุดหนุน</div>
            <div style={{ fontSize: '1.5rem', fontWeight: 900, color: '#6D28D9' }}>{stats.needScholarship} คน</div>
          </div>
        </div>

        {/* Class Picker + Quick Filter Chips + Search */}
        <div style={{ background: 'white', padding: '14px 18px', borderRadius: 14, marginBottom: 16, border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <label style={{ fontWeight: 900, color: '#0F172A' }}>🏫 เลือกชั้นเรียน:</label>
              <select
                value={currentClass.classId}
                onChange={e => setSelectedClassId(e.target.value)}
                style={{ padding: '8px 14px', borderRadius: 8, border: '1.5px solid #CBD5E1', fontWeight: 800 }}
              >
                {rosters.map(c => (
                  <option key={c.classId} value={c.classId}>ชั้น {c.fullClassName} ({c.label}) — {c.totalCount} คน</option>
                ))}
              </select>
              <span style={{ fontSize: '0.82rem', color: '#64748B' }}>ครูประจำชั้น: <b>{currentClass.homeroomTeacher}</b></span>
            </div>

            <div style={{ position: 'relative', minWidth: 220, flex: '0 1 280px' }}>
              <Search size={15} color="#94A3B8" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="ค้นหาชื่อ รหัส ผู้ปกครอง ที่อยู่..."
                style={{ width: '100%', padding: '7px 10px 7px 32px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: '0.82rem' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {([
              { id: 'all', label: `ทั้งหมด (${stats.total})`, activeBg: '#0F172A' },
              { id: 'unvisited', label: `⏳ ยังไม่เยี่ยม (${stats.unvisited})`, activeBg: '#D97706' },
              { id: 'eef', label: `🧡 ยากจนพิเศษ กสศ. (${stats.eef})`, activeBg: '#EA580C' },
              { id: 'scholarship', label: `🎓 ขอรับทุน (${stats.needScholarship})`, activeBg: '#7C3AED' },
            ] as const).map(chip => {
              const active = filterMode === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setFilterMode(chip.id)}
                  style={{
                    padding: '6px 12px', borderRadius: 999,
                    border: active ? 'none' : '1px solid #CBD5E1',
                    background: active ? chip.activeBg : '#F8FAFC',
                    color: active ? 'white' : '#334155',
                    fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer',
                  }}
                >
                  {chip.label}
                </button>
              );
            })}
            {(filterMode !== 'all' || search.trim()) && (
              <span style={{ fontSize: '0.76rem', color: '#64748B', marginLeft: 'auto' }}>
                แสดง {filteredStudents.length} / {stats.total} คน
              </span>
            )}
          </div>
        </div>

        {/* Student Home Visit Table */}
        <div style={{ background: 'white', borderRadius: 16, border: '1px solid #E2E8F0', overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: '#0F172A', color: 'white' }}>
                  <th style={{ padding: 10, width: 42 }}>ที่</th>
                  <th className="hv-sticky-col" style={{ padding: 10, textAlign: 'left', width: 230, position: 'sticky', left: 0, background: '#0F172A', zIndex: 2 }}>ชื่อ-สกุล / ผู้ปกครอง & ที่อยู่ (DMC)</th>
                  <th style={{ padding: 10, width: 125 }}>การเยี่ยมบ้าน</th>
                  <th style={{ padding: 10, width: 140 }}>สถานะเศรษฐกิจ</th>
                  <th style={{ padding: 10, width: 150 }}>อาศัยอยู่กับ</th>
                  <th style={{ padding: 10, width: 100 }}>ขอรับทุน</th>
                  <th style={{ padding: 10, textAlign: 'left', minWidth: 240 }}>ลิงก์รูปถ่ายเยี่ยมบ้าน & หมายเหตุ</th>
                  <th style={{ padding: 10, width: 110 }}>เครื่องมือ</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ padding: 28, textAlign: 'center', color: '#94A3B8' }}>
                      ไม่พบนักเรียนที่ตรงกับเงื่อนไขการค้นหา
                    </td>
                  </tr>
                ) : filteredStudents.map(st => {
                  const { rec: foundRec } = findVisitForStudent(records, st);
                  const rec: HomeVisitRecord = foundRec || {
                    studentCode: st.code,
                    visited: false,
                    visitDate: '',
                    economicStatus: 'ปกติ',
                    livingWith: 'บิดา-มารดา',
                    scholarshipNeed: false,
                    photoUrl: '',
                    note: '',
                    updatedAt: 0,
                  };
                  const validPhoto = isValidHttpUrl(rec.photoUrl || '');
                  const mapsLink = mapsUrlForStudent(st, rec);
                  return (
                    <tr key={st.id} style={{ borderBottom: '1px solid #E2E8F0' }}>
                      <td style={{ padding: 10, textAlign: 'center', fontWeight: 800 }}>{st.no}</td>
                      <td className="hv-sticky-col" style={{ padding: 10, position: 'sticky', left: 0, background: 'white', zIndex: 1, minWidth: 190, boxShadow: '2px 0 4px rgba(15,23,42,0.06)' }}>
                        <div style={{ fontWeight: 900, color: '#0F172A' }}>{st.name} <span style={{ color: '#64748B', fontSize: '0.74rem' }}>({st.code})</span></div>
                        <div style={{ fontSize: '0.73rem', color: '#0369A1', fontWeight: 700 }}>ผู้ปกครอง: {st.guardianName || '-'}</div>
                        <div style={{ fontSize: '0.71rem', color: '#64748B' }}>📍 {st.address || '-'}</div>
                        {typeof rec.gpsLat === 'number' && typeof rec.gpsLng === 'number' && (
                          <div style={{ fontSize: '0.68rem', color: '#059669', fontWeight: 700, marginTop: 2 }}>
                            📌 GPS: {rec.gpsLat}, {rec.gpsLng}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: 10, textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => {
                            if (rec.visited) {
                              if (!window.confirm(`ยืนยันยกเลิกสถานะ "เยี่ยมแล้ว" ของ ${st.name}?`)) return;
                              void updateVisit(st, { visited: false, visitDate: '' });
                            } else {
                              void updateVisit(st, { visited: true, visitDate: rec.visitDate || todayIso() });
                            }
                          }}
                          style={{
                            border: '1px solid #CBD5E1', borderRadius: 999, padding: '4px 10px', fontWeight: 800, cursor: 'pointer',
                            background: rec.visited ? '#DCFCE7' : '#FFF', color: rec.visited ? '#166534' : '#64748B',
                          }}
                        >
                          {rec.visited ? 'เยี่ยมแล้ว' : 'ยังไม่เยี่ยม'}
                        </button>
                        {rec.visited && (
                          <input
                            type="date"
                            value={rec.visitDate || ''}
                            onChange={e => { if (e.target.value) void updateVisit(st, { visitDate: e.target.value }); }}
                            style={{ marginTop: 4, fontSize: '0.72rem', border: '1px solid #CBD5E1', borderRadius: 6 }}
                          />
                        )}
                      </td>
                      <td style={{ padding: 10, textAlign: 'center' }}>
                        <select
                          value={rec.economicStatus}
                          onChange={e => void updateVisit(st, { economicStatus: e.target.value as EconomicStatus })}
                          style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontWeight: 700, fontSize: '0.78rem' }}
                        >
                          <option value="ปกติ">ปกติ</option>
                          <option value="ยากจน">ยากจน</option>
                          <option value="ยากจนพิเศษ (กสศ.)">ยากจนพิเศษ (กสศ.)</option>
                        </select>
                      </td>
                      <td style={{ padding: 10, textAlign: 'center' }}>
                        <select
                          value={rec.livingWith}
                          onChange={e => void updateVisit(st, { livingWith: e.target.value as LivingWith })}
                          style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontWeight: 700, fontSize: '0.78rem' }}
                        >
                          <option value="บิดา-มารดา">บิดา-มารดา</option>
                          <option value="บิดาหรือมารดาเลี้ยงเดี่ยว">พ่อ/แม่เลี้ยงเดี่ยว</option>
                          <option value="ปู่ย่าตายาย/ญาติ">ปู่ย่าตายาย/ญาติ</option>
                        </select>
                      </td>
                      <td style={{ padding: 10, textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => void updateVisit(st, { scholarshipNeed: !rec.scholarshipNeed })}
                          style={{
                            padding: '5px 10px', borderRadius: 999, border: 'none', cursor: 'pointer',
                            fontWeight: 800, fontSize: '0.74rem',
                            background: rec.scholarshipNeed ? '#EDE9FE' : '#F1F5F9',
                            color: rec.scholarshipNeed ? '#6D28D9' : '#64748B',
                          }}
                        >
                          <HeartHandshake size={13} style={{ verticalAlign: 'middle' }} /> {rec.scholarshipNeed ? 'ขอรับทุน ✓' : 'ปกติ'}
                        </button>
                      </td>
                      <td style={{ padding: 10 }}>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          {validPhoto && (
                            <div style={{ width: 42, height: 42, borderRadius: 6, overflow: 'hidden', flexShrink: 0, border: '1px solid #CBD5E1' }}>
                              <DriveImage src={rec.photoUrl} alt={st.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            </div>
                          )}
                          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <DebouncedInput
                              type="url"
                              value={rec.photoUrl || ''}
                              onCommit={v => void updateVisit(st, { photoUrl: v })}
                              placeholder="วางลิงก์รูปถ่ายเยี่ยมบ้าน (https://...)..."
                              style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontSize: '0.76rem' }}
                            />
                            <DebouncedInput
                              type="text"
                              value={rec.note || ''}
                              onCommit={v => void updateVisit(st, { note: v })}
                              placeholder="บันทึกสภาพครอบครัว..."
                              style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontSize: '0.76rem' }}
                            />
                          </div>
                          {validPhoto && (
                            <a href={rec.photoUrl} target="_blank" rel="noreferrer" style={{ color: '#0284C7' }} title="เปิดดูรูปเต็ม">
                              <ExternalLink size={14} />
                            </a>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: 8, textAlign: 'center' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {mapsLink && (
                            <a
                              href={mapsLink}
                              target="_blank"
                              rel="noreferrer"
                              title="เปิดนำทาง Google Maps จากที่อยู่/พิกัด"
                              style={{
                                background: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE',
                                borderRadius: 6, padding: '4px 7px', fontSize: '0.71rem', fontWeight: 800,
                                textDecoration: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3,
                              }}
                            >
                              <Navigation size={11} /> นำทาง
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={gpsBusyCode === st.code}
                            onClick={() => captureGps(st)}
                            title="บันทึกพิกัด GPS ปัจจุบันของบ้านนักเรียน"
                            style={{
                              background: '#ECFDF5', color: '#047857', border: '1px solid #A7F3D0',
                              borderRadius: 6, padding: '4px 7px', fontSize: '0.71rem', fontWeight: 800,
                              cursor: gpsBusyCode === st.code ? 'wait' : 'pointer',
                              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3,
                            }}
                          >
                            <MapPin size={11} /> {gpsBusyCode === st.code ? 'รอ GPS…' : 'เก็บ GPS'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setIndividualPrintStudent(st)}
                            title="พิมพ์แบบเยี่ยมบ้านรายคน (A4)"
                            style={{
                              background: '#F8FAFC', color: '#334155', border: '1px solid #CBD5E1',
                              borderRadius: 6, padding: '4px 7px', fontSize: '0.71rem', fontWeight: 800,
                              cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3,
                            }}
                          >
                            <Printer size={11} /> พิมพ์รายคน
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Print A4 Class Summary Sheet (always unfiltered full class, includes วันที่เยี่ยม & ลิงก์รูป) */}
      <OfficialDocument className="only-print-visit">
        <OfficialHeader
          title="แบบสรุปรายงานการเยี่ยมบ้านนักเรียนและคัดกรองความยากจน (ระบบดูแลช่วยเหลือนักเรียน)"
          lines={[`ชั้น ${currentClass.fullClassName} (${currentClass.label})   ครูประจำชั้น ${currentClass.homeroomTeacher || '........................................'}`]}
        />
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5pt' }}>
          <thead>
            <tr>
              <th style={{ ...officialTh, width: '4.5%' }}>ที่</th>
              <th style={{ ...officialTh, width: '20%' }}>ชื่อ-สกุล</th>
              <th style={{ ...officialTh, width: '15%' }}>ชื่อผู้ปกครอง</th>
              <th style={{ ...officialTh, width: '11.5%' }}>วันที่เยี่ยม</th>
              <th style={{ ...officialTh, width: '12%' }}>สถานะเศรษฐกิจ</th>
              <th style={{ ...officialTh, width: '12%' }}>อาศัยอยู่กับ</th>
              <th style={{ ...officialTh, width: '6%' }}>ทุน</th>
              <th style={{ ...officialTh, width: '19%' }}>ผลการเยี่ยมบ้าน / หมายเหตุ / รูป</th>
            </tr>
          </thead>
          <tbody>
            {currentClass.students.map(st => {
              const { rec: r } = findVisitForStudent(records, st);
              const dateText = r?.visited && r.visitDate ? fmtThaiDate(r.visitDate) : (r?.visited ? 'เยี่ยมแล้ว' : '-');
              const hasPhoto = !!(r?.photoUrl && isValidHttpUrl(r.photoUrl));
              const resultParts: string[] = [];
              if (r?.visited) {
                resultParts.push(r.visitDate ? `เยี่ยมแล้ว (${fmtThaiDate(r.visitDate)})` : 'เยี่ยมแล้ว');
                if (r.note) resultParts.push(r.note);
                if (hasPhoto) resultParts.push(`รูป: ${r.photoUrl}`);
              } else {
                resultParts.push('ยังไม่เยี่ยม');
              }
              return (
                <tr key={st.id}>
                  <td style={officialTd}>{st.no}</td>
                  <td style={officialTdLeft}>{st.name}</td>
                  <td style={officialTdLeft}>{st.guardianName || '-'}</td>
                  <td style={officialTd}>{dateText}</td>
                  <td style={officialTd}>{r?.economicStatus || '-'}</td>
                  <td style={officialTd}>{r?.livingWith || '-'}</td>
                  <td style={{ ...officialTd, fontWeight: 700 }}>{r?.scholarshipNeed ? '✓' : '-'}</td>
                  <td style={{ ...officialTdLeft, wordBreak: 'break-word' }}>{resultParts.join(' · ')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <SignatureBlock signers={[
          { role: 'ครูประจำชั้น', name: currentClass.homeroomTeacher, position: `ครูประจำชั้น ${currentClass.label}` },
          DIRECTOR_SIGNER,
        ]} />
      </OfficialDocument>

      <style>{`
        .only-print-visit { display: none; }
        @media (max-width: 640px) {
          .hv-sticky-col {
            min-width: 128px !important;
            max-width: 142px !important;
            width: 132px !important;
            font-size: 0.74rem !important;
          }
        }
        @media print {
          @page { size: A4 portrait; margin: 20mm 20mm 20mm 30mm; }
          .no-print { display: none !important; }
          .only-print-visit { display: block !important; }
        }
      `}</style>
    </SmartSchoolLayout>
  );
}

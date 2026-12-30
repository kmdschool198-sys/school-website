import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, onSnapshot, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster, type UnifiedClassRoster, type UnifiedStudent } from '../utils/useSchoolRoster';
import { useAcademicData } from '../utils/academicStorage';
import { calculateStudentGPA } from '../data/academicData';
import { sameStudent } from '../utils/studentKey';
import { bmiColor, bmiInterpretation, resolveStudentAge } from '../utils/bmi';
import {
  ChevronLeft, LogOut, Users, Calendar, Target,
  DollarSign, Activity, Sparkles, AlertTriangle,
} from 'lucide-react';
import { useTeacherAuth, type Role } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { useStaffScope } from '../utils/staffScope';
import { isWithdrawal, signedAmount } from '../utils/saving';
import { toast } from '../components/GlobalToast';
import type { Club, ClubMember } from '../data/clubs';
import type { BehaviorLogEntry } from './BehaviorPage';
import type { HomeVisitRecord } from './HomeVisitPage';

const BRAND = '#FF6A01';

interface AttendanceRecordCell {
  status?: 'present' | 'absent' | 'leave';
  noMilk?: boolean;
  noBrush?: boolean;
}

interface AttendanceDayDoc {
  date: string;
  classId?: string;
  records?: Record<string, AttendanceRecordCell>;
}

interface SavingLogDoc {
  id: string;
  classLabel?: string;
  studentId?: string;
  studentCode?: string;
  studentName?: string;
  amount?: number;
  type?: string;
  date?: string;
  createdAt?: number;
}

interface BodyMetricLogDoc {
  id: string;
  classLabel?: string;
  studentId?: string;
  studentCode?: string;
  studentName?: string;
  weight?: number;
  height?: number;
  bmi?: number;
  date?: string;
  createdAt?: number;
}

interface ClassClubItem extends Club {
  _membersFromClass: ClubMember[];
}

interface RiskTag {
  category: 'absent' | 'behavior' | 'visit' | 'nutrition' | 'gpa';
  label: string;
  severity: 'high' | 'medium';
  link: string;
}

interface EarlyWarningItem {
  student: UnifiedStudent;
  tags: RiskTag[];
  highCount: number;
}

const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

export default function ClassDashboardPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="📊 แดชบอร์ดชั้นเรียน" subtitle="ดูภาพรวมทุกระบบของแต่ละชั้น" />;
  return <App userName={auth.name} role={auth.role} onLogout={auth.logout} />;
}

function App({ userName, role, onLogout }: { userName: string; role: Role; onLogout: () => void }) {
  const { classes: allRosterClasses, loaded: rosterLoaded } = useSchoolRoster();
  // a teacher sees and changes only the classes they are homeroom teacher of; admins see every class
  const staffScope = useStaffScope({ role, name: userName, authed: true }, allRosterClasses);
  const availableClasses = useMemo(() => allRosterClasses.filter(c => staffScope.canManageClass(c)), [allRosterClasses, staffScope]);
  const [classId, setClassId] = useState('');

  const activeClassId = availableClasses.some(c => c.id === classId) ? classId : (availableClasses[0]?.id || '');
  const cls = availableClasses.find(c => c.id === activeClassId);

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header style={{ background: 'linear-gradient(135deg,#0F172A,#1E3A8A)', color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1400, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/teacher-hub" style={lnk}><ChevronLeft size={16} />Hub</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '0.78rem', opacity: 0.9, fontWeight: 700, letterSpacing: 2 }}>CLASS DASHBOARD</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 900 }}>📊 แดชบอร์ดรายชั้นเรียน</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>เลือกชั้น → ดูภาพรวมทุกระบบและเตือนภัยนักเรียนกลุ่มเสี่ยง · {userName}</div>
          </div>
          <button onClick={onLogout} style={btnLogout}><LogOut size={12} />ออก</button>
        </div>
      </header>

      <main style={{ maxWidth: 1400, margin: '0 auto', padding: '1.25rem' }}>
        {availableClasses.length === 0 ? (
          <div style={{
            background: 'white', borderRadius: 16, padding: '36px 24px', textAlign: 'center',
            maxWidth: 560, margin: '28px auto', border: '1px solid #FFEDD5',
            boxShadow: '0 4px 16px rgba(15,23,42,0.04)',
          }}>
            <Users size={38} color="#94A3B8" style={{ marginBottom: 12 }} />
            <h2 style={{ margin: '0 0 8px', fontSize: '1.1rem', fontWeight: 900, color: '#0F172A' }}>
              {!rosterLoaded ? 'กำลังโหลดรายชื่อชั้นเรียน…' : 'ยังไม่มีห้องเรียนที่ท่านรับผิดชอบ'}
            </h2>
            <p style={{ margin: '0 0 16px', fontSize: '0.88rem', color: '#64748B', lineHeight: 1.65 }}>
              {!rosterLoaded
                ? 'กรุณารอสักครู่ ระบบกำลังดึงข้อมูลห้องเรียนจากฐานข้อมูล'
                : 'แดชบอร์ดชั้นเรียนแสดงเฉพาะห้องที่ท่านเป็นครูประจำชั้น หากท่านเป็นครูประจำชั้นแต่ยังไม่พบห้อง กรุณาแจ้งผู้ดูแลระบบเพื่อตรวจสอบรายชื่อครูประจำชั้น'}
            </p>
            <Link to="/teacher-hub" style={{
              display: 'inline-block', background: '#0F172A', color: 'white',
              padding: '8px 18px', borderRadius: 10, fontWeight: 800, fontSize: '0.86rem', textDecoration: 'none',
            }}>
              กลับหน้าระบบครู
            </Link>
          </div>
        ) : (
          <>
            {/* Class picker */}
            <div style={{ background: 'white', borderRadius: 14, padding: '1rem', marginBottom: 14 }}>
              <label style={lbl}>เลือกชั้นเรียน</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {availableClasses.map(c => (
                  <button key={c.id} onClick={() => setClassId(c.id)} style={{
                    padding: '8px 16px', borderRadius: 10, cursor: 'pointer',
                    background: activeClassId === c.id ? BRAND : 'white',
                    color: activeClassId === c.id ? 'white' : '#475569',
                    fontWeight: 800, fontSize: '0.88rem',
                    boxShadow: activeClassId === c.id ? '0 4px 10px rgba(255,106,1,0.3)' : '0 1px 3px rgba(0,0,0,0.05)',
                    border: activeClassId === c.id ? 'none' : '1px solid #E2E8F0',
                  }}>{c.label} <small style={{ opacity: 0.7 }}>({c.students.length})</small></button>
                ))}
              </div>
            </div>

            {cls && <Dashboard cls={cls} />}
          </>
        )}
      </main>
    </div>
  );
}

function Dashboard({ cls }: { cls: UnifiedClassRoster }) {
  const [attDocs, setAttDocs] = useState<AttendanceDayDoc[]>([]);
  const [clubs, setClubs] = useState<ClassClubItem[]>([]);
  const [savingLogs, setSavingLogs] = useState<SavingLogDoc[]>([]);
  const [bodyLogs, setBodyLogs] = useState<BodyMetricLogDoc[]>([]);
  const [behaviorLogs, setBehaviorLogs] = useState<BehaviorLogEntry[]>([]);
  const [homeVisits, setHomeVisits] = useState<Record<string, HomeVisitRecord>>({});
  const [warningFilter, setWarningFilter] = useState<'urgent' | 'all'>('urgent');

  const today = todayStr();
  const currentMonth = today.slice(0, 7);
  const classLabel = cls.label;

  const firestoreAuthed = useFirestoreAuthed();

  // Attendance
  useEffect(() => {
    if (!firestoreAuthed) return;
    let active = true;
    (async () => {
      try {
        const snap = await getDocs(query(collection(db, 'attendance'), where('classId', '==', cls.id)));
        if (!active) return;
        const arr: AttendanceDayDoc[] = [];
        snap.forEach(d => arr.push(d.data() as AttendanceDayDoc));
        setAttDocs(arr);
      } catch (e: unknown) {
        console.error('[ClassDashboard] attendance load error:', e);
        toast.error('โหลดข้อมูลเช็คชื่อไม่สำเร็จ: ' + errorMessage(e));
      }
    })();
    return () => { active = false; };
  }, [firestoreAuthed, cls.id]);

  // Clubs (filter to those with members from this class)
  useEffect(() => {
    if (!firestoreAuthed) return;
    return onSnapshot(
      collection(db, 'clubs'),
      snap => {
        const arr: ClassClubItem[] = [];
        snap.forEach(d => {
          const data = { ...(d.data() as Omit<Club, 'id'>), id: d.id };
          const membersFromClass = (data.members || []).filter(
            m => cls.students.some(s => s.id === m.studentId || sameStudent(m, s)) || m.classLabel === classLabel
          );
          if (membersFromClass.length > 0) {
            arr.push({ ...data, _membersFromClass: membersFromClass });
          }
        });
        setClubs(arr);
      },
      err => {
        console.error('[ClassDashboard] clubs snapshot error:', err);
        toast.error('โหลดข้อมูลชุมนุมไม่สำเร็จ: ' + errorMessage(err));
      },
    );
  }, [firestoreAuthed, classLabel, cls.students]);

  // Saving & Body metrics logs (strict class/student matching — no cross-class leak, preserve doc id)
  useEffect(() => {
    if (!firestoreAuthed) return;
    const unsubSaving = onSnapshot(
      collection(db, 'log_saving'),
      snap => {
        const arr: SavingLogDoc[] = [];
        snap.forEach(d => arr.push({ ...(d.data() as Omit<SavingLogDoc, 'id'>), id: d.id }));
        const filtered = arr.filter(
          x => cls.students.some(s => sameStudent(x, s)) || x.classLabel === classLabel
        );
        setSavingLogs(filtered.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
      },
      err => {
        console.error('[ClassDashboard] log_saving snapshot error:', err);
        toast.error('โหลดข้อมูลออมเงินไม่สำเร็จ: ' + errorMessage(err));
      },
    );

    const unsubBody = onSnapshot(
      collection(db, 'log_body_metrics'),
      snap => {
        const arr: BodyMetricLogDoc[] = [];
        snap.forEach(d => arr.push({ ...(d.data() as Omit<BodyMetricLogDoc, 'id'>), id: d.id }));
        const filtered = arr.filter(
          x => cls.students.some(s => sameStudent(x, s)) || x.classLabel === classLabel
        );
        setBodyLogs(filtered.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
      },
      err => {
        console.error('[ClassDashboard] log_body_metrics snapshot error:', err);
        toast.error('โหลดข้อมูลน้ำหนัก-ส่วนสูงไม่สำเร็จ: ' + errorMessage(err));
      },
    );

    return () => {
      unsubSaving();
      unsubBody();
    };
  }, [firestoreAuthed, classLabel, cls.students]);

  // Read-only subscriptions for Early Warning (behavior_logs + home_visits)
  useEffect(() => {
    if (!firestoreAuthed) return;
    const unsubBeh = onSnapshot(
      doc(db, 'config', 'behavior_logs'),
      snap => {
        const data = snap.exists() ? (snap.data() as { logs?: BehaviorLogEntry[] }) : {};
        setBehaviorLogs(Array.isArray(data.logs) ? data.logs : []);
      },
      err => {
        console.error('[ClassDashboard] behavior_logs snapshot error:', err);
        toast.error('โหลดข้อมูลความประพฤติไม่สำเร็จ: ' + errorMessage(err));
      },
    );

    const unsubVisit = onSnapshot(
      doc(db, 'config', 'home_visits'),
      snap => {
        const data = snap.exists() ? (snap.data() as { records?: Record<string, HomeVisitRecord> }) : {};
        setHomeVisits(data.records || {});
      },
      err => {
        console.error('[ClassDashboard] home_visits snapshot error:', err);
        toast.error('โหลดข้อมูลเยี่ยมบ้านไม่สำเร็จ: ' + errorMessage(err));
      },
    );

    return () => {
      unsubBeh();
      unsubVisit();
    };
  }, [firestoreAuthed]);

  // ─── Computed Academic GPA (matched via cls.acadId; average ONLY students with totalCredits > 0) ───
  const { classesData } = useAcademicData();
  const acadClass = useMemo(() => {
    return classesData.find(
      c => c.classId === cls.acadId || c.classId === cls.id || c.shortName === cls.shortClass
    );
  }, [classesData, cls.acadId, cls.id, cls.shortClass]);

  const studentGpaMap = useMemo(() => {
    const map = new Map<string, { gpa: number; totalCredits: number }>();
    if (!acadClass) return map;
    acadClass.students.forEach(st => {
      const info = calculateStudentGPA(st, acadClass.subjects, true);
      map.set(st.code, { gpa: info.gpa, totalCredits: info.totalCredits });
    });
    return map;
  }, [acadClass]);

  const classAvgGpa = useMemo(() => {
    if (!acadClass || acadClass.students.length === 0) return null;
    const graded = acadClass.students
      .map(st => calculateStudentGPA(st, acadClass.subjects, true))
      .filter(info => info.totalCredits > 0);
    if (graded.length === 0) return null;
    const sum = graded.reduce((acc, info) => acc + info.gpa, 0);
    return (sum / graded.length).toFixed(2);
  }, [acadClass]);

  const todayAtt = attDocs.find(d => d.date === today);
  const todayCounts = useMemo(() => {
    if (!todayAtt) return null;
    let p = 0, a = 0, l = 0, milk = 0, brush = 0;
    Object.values(todayAtt.records || {}).forEach(r => {
      if (r.status === 'present') {
        p++;
        if (!r.noMilk) milk++;
        if (!r.noBrush) brush++;
      } else if (r.status === 'absent') a++;
      else if (r.status === 'leave') l++;
    });
    return { p, a, l, milk, brush };
  }, [todayAtt]);

  const recentDays = useMemo(() => {
    return [...attDocs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7);
  }, [attDocs]);

  const overallRate = useMemo(() => {
    let p = 0, t = 0;
    attDocs.forEach(d => {
      Object.values(d.records || {}).forEach(r => {
        t++;
        if (r.status === 'present') p++;
      });
    });
    return t ? Math.round((p / t) * 100) : 0;
  }, [attDocs]);

  // Top absentees in this class
  const absentees = useMemo(() => {
    const map: Record<string, { sid: string; name: string; absent: number }> = {};
    cls.students.forEach(s => { map[s.id] = { sid: s.id, name: s.name, absent: 0 }; });
    attDocs.forEach(d => {
      Object.entries(d.records || {}).forEach(([sid, r]) => {
        if (map[sid] && r.status === 'absent') map[sid].absent++;
      });
    });
    return Object.values(map).filter(s => s.absent > 0).sort((a, b) => b.absent - a.absent).slice(0, 5);
  }, [cls.students, attDocs]);

  // ─── Early Warning Computation ───
  const earlyWarnings = useMemo<EarlyWarningItem[]>(() => {
    const monthAbsentMap: Record<string, number> = {};
    attDocs.forEach(d => {
      if (!d.date?.startsWith(currentMonth)) return;
      Object.entries(d.records || {}).forEach(([sid, r]) => {
        if (r.status === 'absent') monthAbsentMap[sid] = (monthAbsentMap[sid] || 0) + 1;
      });
    });

    const visitEntries = Object.entries(homeVisits).map(([key, v]) => ({
      ...v,
      studentCode: v.studentCode || key,
    }));

    const sortedBody = [...bodyLogs]
      .filter(l => typeof l.bmi === 'number' && l.bmi > 0)
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    const items: EarlyWarningItem[] = [];
    for (const s of cls.students) {
      const tags: RiskTag[] = [];

      // 1. Absent >= 3 days this month
      const absentThisMonth = monthAbsentMap[s.id] || 0;
      if (absentThisMonth >= 3) {
        tags.push({
          category: 'absent',
          label: `ขาดเรียนเดือนนี้ ${absentThisMonth} วัน`,
          severity: 'high',
          link: '/attendance',
        });
      }

      // 2. Behavior score < 85
      const stBehLogs = behaviorLogs.filter(l => sameStudent(l, s));
      const behScore = stBehLogs.reduce((n, l) => n + (l.type === 'add' ? l.points : -l.points), 100);
      if (behScore < 85) {
        tags.push({
          category: 'behavior',
          label: `พฤติกรรม ${behScore} คะแนน`,
          severity: 'high',
          link: '/behavior',
        });
      }

      // 3. EEF กสศ. / unvisited home visit
      const visit = visitEntries.find(v => sameStudent(v, s)) || homeVisits[s.code] || homeVisits[s.id];
      if (visit?.economicStatus === 'ยากจนพิเศษ (กสศ.)') {
        tags.push({
          category: 'visit',
          label: 'ยากจนพิเศษ (กสศ.)',
          severity: 'high',
          link: '/home-visit',
        });
      }
      if (!visit?.visited) {
        tags.push({
          category: 'visit',
          label: 'ยังไม่เยี่ยมบ้าน',
          severity: 'medium',
          link: '/home-visit',
        });
      }

      // 4. Abnormal growth status (Thai child growth standard by age & gender)
      const latestBmi = sortedBody.find(l => sameStudent(l, s))?.bmi ?? s.bmi;
      const age = resolveStudentAge(s);
      const growthLabel = bmiInterpretation(latestBmi, age, s.gender);
      if (growthLabel !== '-' && growthLabel !== 'สมส่วน') {
        tags.push({
          category: 'nutrition',
          label: `โภชนาการ: ${growthLabel}`,
          severity: growthLabel === 'ผอมมาก' || growthLabel === 'อ้วน' ? 'high' : 'medium',
          link: '/body-metrics',
        });
      }

      // 5. Low GPA (< 1.5 with graded credits)
      const gpaInfo = studentGpaMap.get(s.code);
      if (gpaInfo && gpaInfo.totalCredits > 0 && gpaInfo.gpa < 1.5) {
        tags.push({
          category: 'gpa',
          label: `GPA ${gpaInfo.gpa.toFixed(2)}`,
          severity: 'high',
          link: '/porpor6',
        });
      }

      if (tags.length > 0) {
        const highCount = tags.filter(t => t.severity === 'high').length;
        items.push({ student: s, tags, highCount });
      }
    }

    return items.sort((a, b) => b.highCount - a.highCount || b.tags.length - a.tags.length || a.student.no - b.student.no);
  }, [cls.students, attDocs, currentMonth, behaviorLogs, homeVisits, bodyLogs, studentGpaMap]);

  const urgentWarnings = useMemo(
    () => earlyWarnings.filter(w => w.tags.some(t => t.label !== 'ยังไม่เยี่ยมบ้าน')),
    [earlyWarnings],
  );
  const displayedWarnings = warningFilter === 'urgent' ? urgentWarnings : earlyWarnings;

  const warningSummary = useMemo(() => {
    const countCat = (pred: (t: RiskTag) => boolean) =>
      earlyWarnings.filter(w => w.tags.some(pred)).length;
    return {
      absent: countCat(t => t.category === 'absent'),
      behavior: countCat(t => t.category === 'behavior'),
      eef: countCat(t => t.label === 'ยากจนพิเศษ (กสศ.)'),
      unvisited: countCat(t => t.label === 'ยังไม่เยี่ยมบ้าน'),
      nutrition: countCat(t => t.category === 'nutrition'),
      gpa: countCat(t => t.category === 'gpa'),
    };
  }, [earlyWarnings]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Class summary header */}
      <div style={{ background: `linear-gradient(135deg,${BRAND},#FB923C)`, color: 'white', borderRadius: 14, padding: '1.25rem' }}>
        <div style={{ fontSize: '0.78rem', opacity: 0.9, fontWeight: 700, letterSpacing: 2 }}>ภาพรวม</div>
        <h2 style={{ margin: '4px 0', fontWeight: 900 }}>🏫 ชั้น {cls.label}</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 10, marginTop: 14 }}>
          <Stat label="👥 นักเรียนทั้งหมด" value={cls.students.length} color="#FCD34D" />
          <Stat label="✅ มาเรียนวันนี้" value={todayCounts?.p ?? '-'} color="#10B981" />
          <Stat label="❌ ขาด" value={todayCounts?.a ?? '-'} color="#FCA5A5" />
          <Stat label="📊 อัตรามาเรียนเฉลี่ย" value={`${overallRate}%`} color="#34D399" />
        </div>
      </div>

      {/* Early Warning Panel */}
      <div style={{
        background: 'white', borderRadius: 14, padding: '1rem 1.15rem',
        border: urgentWarnings.length > 0 ? '1.5px solid #FCA5A5' : '1px solid #BBF7D0',
        boxShadow: '0 4px 14px rgba(15,23,42,0.04)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={20} color={urgentWarnings.length > 0 ? '#DC2626' : '#16A34A'} />
            <div>
              <h5 style={{ margin: 0, fontWeight: 900, color: '#0F172A', fontSize: '1rem' }}>
                ⚠️ นักเรียนที่ต้องดูแลเร่งด่วน (Early Warning)
              </h5>
              <div style={{ fontSize: '0.75rem', color: '#64748B' }}>
                เชื่อมอัตโนมัติจาก เช็คชื่อ · พฤติกรรม (&lt;85) · เยี่ยมบ้าน/กสศ. · โภชนาการ (กรมอนามัย) · GPA (&lt;1.5)
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              onClick={() => setWarningFilter('urgent')}
              style={{
                padding: '5px 12px', borderRadius: 999, border: 'none', cursor: 'pointer',
                fontWeight: 800, fontSize: '0.76rem',
                background: warningFilter === 'urgent' ? '#DC2626' : '#F1F5F9',
                color: warningFilter === 'urgent' ? 'white' : '#475569',
              }}
            >
              เสี่ยงเร่งด่วน ({urgentWarnings.length})
            </button>
            <button
              type="button"
              onClick={() => setWarningFilter('all')}
              style={{
                padding: '5px 12px', borderRadius: 999, border: 'none', cursor: 'pointer',
                fontWeight: 800, fontSize: '0.76rem',
                background: warningFilter === 'all' ? '#0F172A' : '#F1F5F9',
                color: warningFilter === 'all' ? 'white' : '#475569',
              }}
            >
              รวมยังไม่เยี่ยมบ้าน ({earlyWarnings.length})
            </button>
          </div>
        </div>

        {/* Mini counts strip */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12, fontSize: '0.74rem', fontWeight: 800 }}>
          <span style={{ background: '#FEE2E2', color: '#991B1B', padding: '3px 9px', borderRadius: 999 }}>ขาดเรียน ≥3 วัน/เดือน: {warningSummary.absent}</span>
          <span style={{ background: '#FEF3C7', color: '#92400E', padding: '3px 9px', borderRadius: 999 }}>พฤติกรรม &lt;85: {warningSummary.behavior}</span>
          <span style={{ background: '#FFEDD5', color: '#9A3412', padding: '3px 9px', borderRadius: 999 }}>กสศ.: {warningSummary.eef}</span>
          <span style={{ background: '#F1F5F9', color: '#475569', padding: '3px 9px', borderRadius: 999 }}>ยังไม่เยี่ยมบ้าน: {warningSummary.unvisited}</span>
          <span style={{ background: '#FCE7F3', color: '#9D174D', padding: '3px 9px', borderRadius: 999 }}>โภชนาการเฝ้าระวัง: {warningSummary.nutrition}</span>
          <span style={{ background: '#EDE9FE', color: '#6D28D9', padding: '3px 9px', borderRadius: 999 }}>GPA &lt;1.5: {warningSummary.gpa}</span>
        </div>

        {displayedWarnings.length === 0 ? (
          <div style={{ padding: '14px', textAlign: 'center', background: '#F0FDF4', color: '#15803D', borderRadius: 10, fontWeight: 800, fontSize: '0.88rem' }}>
            ✅ ไม่พบนักเรียนที่ต้องดูแลเร่งด่วนในเงื่อนไขนี้
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 320, overflowY: 'auto' }}>
            {displayedWarnings.map(({ student, tags, highCount }) => (
              <div
                key={student.id}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8,
                  padding: '8px 12px', borderRadius: 10,
                  background: highCount > 0 ? '#FEF2F2' : '#FFFBEB',
                  borderLeft: `4px solid ${highCount > 0 ? '#DC2626' : '#F59E0B'}`,
                }}
              >
                <div style={{ fontWeight: 800, fontSize: '0.86rem', color: '#0F172A', minWidth: 160 }}>
                  {student.no}. {student.name}{' '}
                  <span style={{ fontSize: '0.74rem', color: '#64748B', fontWeight: 600 }}>({student.code})</span>
                </div>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {tags.map((t, idx) => (
                    <Link
                      key={idx}
                      to={t.link}
                      style={{
                        textDecoration: 'none',
                        padding: '3px 9px',
                        borderRadius: 999,
                        fontSize: '0.73rem',
                        fontWeight: 800,
                        background: t.severity === 'high' ? '#DC2626' : '#F59E0B',
                        color: 'white',
                      }}
                    >
                      {t.label}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Two-column grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 14 }}>

        {/* Attendance recent */}
        <Card title="📋 การเช็คชื่อ 7 วันล่าสุด" icon={<Calendar size={18} />} link="/attendance">
          {recentDays.length === 0 ? <Empty msg="ยังไม่มีบันทึกการเช็คชื่อ" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {recentDays.map(d => {
                let p = 0, a = 0, l = 0;
                Object.values(d.records || {}).forEach(r => {
                  if (r.status === 'present') p++; else if (r.status === 'absent') a++; else if (r.status === 'leave') l++;
                });
                const tot = p + a + l;
                const pct = tot ? Math.round((p / tot) * 100) : 0;
                return (
                  <div key={d.date} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', background: '#FFF7ED', borderRadius: 8 }}>
                    <span style={{ minWidth: 90, fontSize: '0.82rem', fontWeight: 700 }}>{fmtThai(d.date)}</span>
                    <div style={{ flex: 1, display: 'flex', height: 16, borderRadius: 4, overflow: 'hidden', background: '#F1F5F9' }}>
                      {p > 0 && <div style={{ width: `${(p / tot) * 100}%`, background: BRAND }} />}
                      {a > 0 && <div style={{ width: `${(a / tot) * 100}%`, background: '#EF4444' }} />}
                      {l > 0 && <div style={{ width: `${(l / tot) * 100}%`, background: '#F59E0B' }} />}
                    </div>
                    <span style={{ fontWeight: 800, fontSize: '0.82rem', minWidth: 60, textAlign: 'right' }}>{pct}%</span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Top absentees */}
        <Card title="⚠️ นักเรียนที่ขาดเรียนสูงสุด" icon={<Users size={18} />}>
          {absentees.length === 0 ? <Empty msg="ไม่มีนักเรียนขาดเรียน 🎉" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {absentees.map((s, i) => (
                <div key={s.sid} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', background: '#FFF7ED', borderRadius: 8 }}>
                  <span style={{ fontWeight: 900, color: i < 2 ? '#EF4444' : '#94A3B8', minWidth: 24 }}>{i + 1}</span>
                  <span style={{ flex: 1, fontWeight: 700 }}>{s.name}</span>
                  <span style={{ background: '#FEE2E2', color: '#991B1B', padding: '2px 10px', borderRadius: 999, fontSize: '0.78rem', fontWeight: 800 }}>ขาด {s.absent} วัน</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Milk-brush & GPA today */}
        <Card title="🥛 นม-แปรงฟัน & ผลสัมฤทธิ์ห้อง" icon={<Sparkles size={18} />} link="/milk-report">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div style={{ background: '#DBEAFE', borderRadius: 10, padding: '12px', textAlign: 'center' }}>
              <div style={{ fontSize: '0.78rem', color: '#1E40AF', fontWeight: 700 }}>🥛 ดื่มนม / แปรงฟันวันนี้</div>
              <div style={{ fontSize: '1.6rem', fontWeight: 900, color: '#1E40AF', margin: '4px 0' }}>
                {todayCounts ? `${todayCounts.milk} / ${todayCounts.brush}` : '-'}
              </div>
              <div style={{ fontSize: '0.72rem', color: '#1E40AF' }}>จากทั้งหมด {cls.students.length} คน</div>
            </div>
            <div style={{ background: '#FEF3C7', borderRadius: 10, padding: '12px', textAlign: 'center' }}>
              <div style={{ fontSize: '0.78rem', color: '#92400E', fontWeight: 700 }}>📘 GPA เฉลี่ยประจำห้อง</div>
              <div style={{ fontSize: '1.6rem', fontWeight: 900, color: '#D97706', margin: '4px 0' }}>
                {classAvgGpa ?? '-'}
              </div>
              <Link to="/porpor6" style={{ fontSize: '0.72rem', color: '#B45309', fontWeight: 800, textDecoration: 'none' }}>
                ดูสมุดพก ปพ.6 →
              </Link>
            </div>
          </div>
        </Card>

        {/* Clubs */}
        <Card title={`🎯 ชุมนุม/กิจกรรม (${clubs.length})`} icon={<Target size={18} />} link="/club-attendance">
          {clubs.length === 0 ? <Empty msg="ยังไม่มีนักเรียนชั้นนี้ในชุมนุม" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {clubs.slice(0, 5).map(c => (
                <div key={c.id} style={{ padding: '8px 10px', background: '#FFF7ED', borderRadius: 8 }}>
                  <div style={{ fontWeight: 800, color: '#0F172A' }}>{c.name}</div>
                  <div style={{ fontSize: '0.78rem', color: '#64748B' }}>
                    {c.type} · นักเรียนชั้นนี้ <b>{c._membersFromClass.length}</b> คน · ครู {c.advisor || '-'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Saving */}
        <Card title={`💰 ออมเงิน (${savingLogs.length} รายการ)`} icon={<DollarSign size={18} />} link="/saving">
          {savingLogs.length === 0 ? <Empty msg="ยังไม่มีบันทึก" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {(() => {
                const total = savingLogs.reduce((s, x) => s + signedAmount(x), 0);
                return (
                  <div style={{ padding: 10, background: '#DCFCE7', borderRadius: 8, textAlign: 'center' }}>
                    <div style={{ fontSize: '0.78rem', color: '#166534' }}>ยอดคงเหลือ (ฝาก − ถอน)</div>
                    <div style={{ fontSize: '1.6rem', fontWeight: 900, color: '#166534' }}>{total.toLocaleString('th-TH')} ฿</div>
                  </div>
                );
              })()}
              {savingLogs.slice(0, 3).map(l => (
                <div key={l.id} style={{ padding: '6px 10px', background: '#FFF7ED', borderRadius: 6, fontSize: '0.78rem', display: 'flex', gap: 8 }}>
                  <span style={{ flex: 1 }}>{l.studentName}</span>
                  <span style={{ fontWeight: 800, color: isWithdrawal(l) ? '#DC2626' : '#10B981' }}>{isWithdrawal(l) ? '−' : '+'}{l.amount}฿</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Body metrics */}
        <Card title={`⚖️ น้ำหนัก-ส่วนสูง (${bodyLogs.length})`} icon={<Activity size={18} />} link="/body-metrics">
          {bodyLogs.length === 0 ? <Empty msg="ยังไม่มีบันทึก" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {bodyLogs.slice(0, 5).map(l => {
                const st = cls.students.find(s => sameStudent(l, s));
                const age = resolveStudentAge(st);
                const label = bmiInterpretation(l.bmi, age, st?.gender);
                const color = bmiColor(l.bmi, age, st?.gender);
                return (
                  <div key={l.id} style={{ padding: '8px 10px', background: '#FFF7ED', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', flexWrap: 'wrap' }}>
                    <span style={{ flex: 1, fontWeight: 700 }}>{l.studentName}</span>
                    <span>{l.weight}kg / {l.height}cm</span>
                    {l.bmi && (
                      <span style={{ background: color + '22', color, padding: '1px 7px', borderRadius: 999, fontWeight: 800, fontSize: '0.74rem' }}>
                        BMI {l.bmi} · {label}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>

      </div>
    </div>
  );
}

function Card({ title, icon, children, link }: { title: string; icon: React.ReactNode; children: React.ReactNode; link?: string }) {
  return (
    <div style={{ background: 'white', borderRadius: 12, padding: '1rem', border: '1px solid #FFEDD5' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <span style={{ color: BRAND }}>{icon}</span>
        <h6 style={{ margin: 0, fontWeight: 800, color: '#0F172A', flex: 1, fontSize: '0.95rem' }}>{title}</h6>
        {link && <Link to={link} style={{ fontSize: '0.72rem', color: BRAND, textDecoration: 'none', fontWeight: 700 }}>เปิด →</Link>}
      </div>
      {children}
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: string | number; color: string }) {
  return <div style={{ background: 'rgba(255,255,255,0.15)', borderRadius: 10, padding: '0.75rem', borderLeft: `4px solid ${color}` }}>
    <div style={{ fontSize: '0.78rem', opacity: 0.9, fontWeight: 700 }}>{label}</div>
    <div style={{ fontSize: '2rem', fontWeight: 900, color, marginTop: 4 }}>{value}</div>
  </div>;
}

function Empty({ msg }: { msg: string }) {
  return <div style={{ padding: '1rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.85rem' }}>{msg}</div>;
}

const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtThai = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']; return `${d} ${months[(m || 1) - 1]} ${(y || 2026) + 543}`; };

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const lbl: React.CSSProperties = { display: 'block', fontSize: '0.78rem', color: '#64748B', marginBottom: 4, fontWeight: 700 };
const btnLogout: React.CSSProperties = { background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)', padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 };

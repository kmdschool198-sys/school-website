import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { collection, onSnapshot, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { useAcademicData } from '../utils/academicStorage';
import { calculateStudentGPA } from '../data/academicData';
import {
  ChevronLeft, LogOut, Users, Calendar, Target,
  DollarSign, Activity, Sparkles,
} from 'lucide-react';
import { useTeacherAuth } from '../utils/teacherAuth';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { useStaffScope } from '../utils/staffScope';
import { isWithdrawal, signedAmount } from '../utils/saving';
import type { Role } from '../utils/teacherAuth';

const BRAND = '#FF6A01';

interface Student { id: string; code?: string; name: string; emoji?: string; }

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
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>เลือกชั้น → ดูภาพรวมทุกระบบ · {userName}</div>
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

function Dashboard({ cls }: { cls: { id: string; label: string; students: Student[] } }) {
  const [attDocs, setAttDocs] = useState<any[]>([]);
  const [clubs, setClubs] = useState<any[]>([]);
  const [logs, setLogs] = useState<Record<string, any[]>>({});

  const today = todayStr();
  const classLabel = cls.label;

  // Attendance
  useEffect(() => {
    (async () => {
      try {
        const snap = await getDocs(query(collection(db, 'attendance'), where('classId', '==', cls.id)));
        const arr: any[] = [];
        snap.forEach(d => arr.push(d.data()));
        setAttDocs(arr);
      } catch (e) { console.error(e); }
    })();
  }, [cls.id]);

  // Clubs (filter to those with members from this class)
  useEffect(() => {
    return onSnapshot(collection(db, 'clubs'), snap => {
      const arr: any[] = [];
      snap.forEach(d => {
        const data = { id: d.id, ...(d.data() as any) };
        const membersFromClass = (data.members || []).filter((m: any) => m.classLabel === classLabel);
        if (membersFromClass.length > 0) {
          arr.push({ ...data, _membersFromClass: membersFromClass });
        }
      });
      setClubs(arr);
    });
  }, [classLabel]);
  // Generic logs (filter by classLabel field if present) — student-facing only
  useEffect(() => {
    const types = ['saving', 'body_metrics'];
    const unsubs = types.map(t => onSnapshot(collection(db, `log_${t}`), snap => {
      const arr: any[] = [];
      snap.forEach(d => arr.push(d.data()));
      // Filter to entries for this class (if they have classLabel field)
      const filtered = arr.filter(x =>
        !x.classLabel || x.classLabel === classLabel || x.classLabel.includes(classLabel.split('/')[0])
      );
      setLogs(prev => ({ ...prev, [t]: filtered.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)) }));
    }));
    return () => unsubs.forEach(u => u());
  }, [classLabel]);

  // ─── Computed ───
  const { classesData } = useAcademicData();
  const acadClass = useMemo(() => {
    const shortKey = cls.id.split('_')[0];
    return classesData.find(c => c.classId === shortKey || c.classId === cls.id);
  }, [classesData, cls.id]);

  const classAvgGpa = useMemo(() => {
    if (!acadClass || acadClass.students.length === 0) return null;
    const sum = acadClass.students.reduce(
      (acc, st) => acc + calculateStudentGPA(st, acadClass.subjects, true).gpa,
      0
    );
    return (sum / acadClass.students.length).toFixed(2);
  }, [acadClass]);

  const todayAtt = attDocs.find(d => d.date === today);
  const todayCounts = useMemo(() => {
    if (!todayAtt) return null;
    let p = 0, a = 0, l = 0, milk = 0, brush = 0;
    Object.values(todayAtt.records || {}).forEach((r: any) => {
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
      Object.values(d.records || {}).forEach((r: any) => {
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
      Object.entries(d.records || {}).forEach(([sid, r]: [string, any]) => {
        if (map[sid] && r.status === 'absent') map[sid].absent++;
      });
    });
    return Object.values(map).filter(s => s.absent > 0).sort((a, b) => b.absent - a.absent).slice(0, 5);
  }, [cls.students, attDocs]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Class summary header */}
      <div style={{ background: `linear-gradient(135deg,${BRAND},#FB923C)`, color: 'white', borderRadius: 14, padding: '1.25rem' }}>
        <div style={{ fontSize: '0.78rem', opacity: 0.9, fontWeight: 700, letterSpacing: 2 }}>ภาพรวม</div>
        <h2 style={{ margin: '4px 0', fontWeight: 900 }}>🏫 ชั้น {cls.label}</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10, marginTop: 14 }}>
          <Stat label="👥 นักเรียนทั้งหมด" value={cls.students.length} color="#FCD34D" />
          <Stat label="✅ มาเรียนวันนี้" value={todayCounts?.p ?? '-'} color="#10B981" />
          <Stat label="❌ ขาด" value={todayCounts?.a ?? '-'} color="#FCA5A5" />
          <Stat label="📊 อัตรามาเรียนเฉลี่ย" value={`${overallRate}%`} color="#34D399" />
        </div>
      </div>

      {/* Two-column grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(360px,1fr))', gap: 14 }}>

        {/* Attendance recent */}
        <Card title="📋 การเช็คชื่อ 7 วันล่าสุด" icon={<Calendar size={18} />} link="/attendance">
          {recentDays.length === 0 ? <Empty msg="ยังไม่มีบันทึกการเช็คชื่อ" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {recentDays.map(d => {
                let p = 0, a = 0, l = 0;
                Object.values(d.records || {}).forEach((r: any) => {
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
                {classAvgGpa || '-'}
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
        <Card title={`💰 ออมเงิน (${logs.saving?.length || 0} รายการ)`} icon={<DollarSign size={18} />} link="/saving">
          {(logs.saving?.length || 0) === 0 ? <Empty msg="ยังไม่มีบันทึก" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {(() => {
                const total = logs.saving.reduce((s: number, x: any) => s + signedAmount(x), 0);
                return (
                  <div style={{ padding: 10, background: '#DCFCE7', borderRadius: 8, textAlign: 'center' }}>
                    <div style={{ fontSize: '0.78rem', color: '#166534' }}>ยอดคงเหลือ (ฝาก − ถอน)</div>
                    <div style={{ fontSize: '1.6rem', fontWeight: 900, color: '#166534' }}>{total.toLocaleString('th-TH')} ฿</div>
                  </div>
                );
              })()}
              {logs.saving.slice(0, 3).map((l: any) => (
                <div key={l.id} style={{ padding: '6px 10px', background: '#FFF7ED', borderRadius: 6, fontSize: '0.78rem', display: 'flex', gap: 8 }}>
                  <span style={{ flex: 1 }}>{l.studentName}</span>
                  <span style={{ fontWeight: 800, color: isWithdrawal(l) ? '#DC2626' : '#10B981' }}>{isWithdrawal(l) ? '−' : '+'}{l.amount}฿</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Body metrics */}
        <Card title={`⚖️ น้ำหนัก-ส่วนสูง (${logs.body_metrics?.length || 0})`} icon={<Activity size={18} />} link="/body-metrics">
          {(logs.body_metrics?.length || 0) === 0 ? <Empty msg="ยังไม่มีบันทึก" /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {logs.body_metrics.slice(0, 5).map((l: any) => (
                <div key={l.id} style={{ padding: '8px 10px', background: '#FFF7ED', borderRadius: 8, display: 'flex', gap: 8, fontSize: '0.82rem' }}>
                  <span style={{ flex: 1, fontWeight: 700 }}>{l.studentName}</span>
                  <span>{l.weight}kg / {l.height}cm</span>
                  {l.bmi && <span style={{ background: '#FFEDD5', padding: '0 6px', borderRadius: 4 }}>BMI {l.bmi}</span>}
                </div>
              ))}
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

function Stat({ label, value, color }: { label: string; value: any; color: string }) {
  return <div style={{ background: 'rgba(255,255,255,0.15)', borderRadius: 10, padding: '0.75rem', borderLeft: `4px solid ${color}` }}>
    <div style={{ fontSize: '0.78rem', opacity: 0.9, fontWeight: 700 }}>{label}</div>
    <div style={{ fontSize: '2rem', fontWeight: 900, color, marginTop: 4 }}>{value}</div>
  </div>;
}

function Empty({ msg }: { msg: string }) {
  return <div style={{ padding: '1rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.85rem' }}>{msg}</div>;
}

const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtThai = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']; return `${d} ${months[m - 1]} ${y + 543}`; };

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const lbl: React.CSSProperties = { display: 'block', fontSize: '0.78rem', color: '#64748B', marginBottom: 4, fontWeight: 700 };
const btnLogout: React.CSSProperties = { background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)', padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 };

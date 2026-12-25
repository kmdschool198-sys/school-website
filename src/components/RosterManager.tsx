import { useState, useEffect, useRef } from 'react';
import {
  doc, onSnapshot, getDoc, getDocs, collection, writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { buildSeedRosters } from '../utils/useSchoolRoster';
import { UserMinus, RotateCcw, ChevronDown, ChevronRight, UserPlus, Upload, Download, RefreshCw, Save } from 'lucide-react';
import { PageLoading } from './PageState';
import { toast } from './GlobalToast';
import { todayIso } from '../utils/dates';
import type { ResultAnnouncement } from '../data/results';
import {
  buildStudentCountRows,
  detectRosterChanges,
  findExistingStudent,
  mergeSavedRoster,
  syncClubMembers,
  syncDraftResultRows,
  type LinkedClubMember,
  type RosterClass,
  type RosterStudent,
  type StudentCountRow,
} from '../utils/studentRosterSync';

type Student = RosterStudent & {
  status?: 'active' | 'transferred';
  exitDate?: string;
};
type ClassRoster = Omit<RosterClass, 'students'> & {
  students: Student[];
};

const BATCH_LIMIT = 400;

async function commitChunkedBatch(ops: Array<(batch: ReturnType<typeof writeBatch>) => void>) {
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + BATCH_LIMIT)) {
      op(batch);
    }
    await batch.commit();
  }
}

const isArchived = (s: Student) => s.status === 'transferred';
const isIncompleteRow = (s: Student) => !isArchived(s) && (!String(s.name || '').trim() || !String(s.code || '').trim());
const activeOnly = (list: ClassRoster[]): ClassRoster[] =>
  list.map(cls => ({ ...cls, students: cls.students.filter(s => !isArchived(s)) }));

const sanitizeForSave = (list: ClassRoster[]): ClassRoster[] =>
  list.map(cls => ({
    classId: cls.classId,
    label: cls.label,
    students: (cls.students || [])
      .filter(s => !isIncompleteRow(s))
      .map(s => {
        const clean: Student = {
          id: String(s.id || '').trim() || `${cls.classId}_s${Date.now()}`,
          code: String(s.code || '').trim(),
          name: String(s.name || '').trim(),
          emoji: String(s.emoji || '🧒').trim(),
        };
        if (s.status === 'transferred') {
          clean.status = 'transferred';
          if (s.exitDate) clean.exitDate = s.exitDate;
        }
        return clean;
      }),
  }));

const rosterSignature = (list: ClassRoster[]) =>
  JSON.stringify(list.map(c => ({
    classId: c.classId,
    label: c.label,
    students: c.students.map(s => ({
      id: s.id,
      code: s.code || '',
      name: s.name,
      emoji: s.emoji || '',
      status: s.status || '',
      exitDate: s.exitDate || '',
    })),
  })));

const seedClasses = (): ClassRoster[] => {
  return buildSeedRosters().map(r => ({
    classId: r.classId,
    label: r.label,
    students: r.students.map(s => ({
      id: s.id,
      code: s.code,
      name: s.name,
      emoji: s.emoji,
    })),
  }));
};

export default function RosterManager() {
  const [classes, setClasses] = useState<ClassRoster[]>(seedClasses);
  const [classId, setClassId] = useState<string>('');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const isDirtyRef = useRef(false);
  const hasIncompleteRef = useRef(false);
  const lastSavedRef = useRef<ClassRoster[]>(sanitizeForSave(classes));

  const incompleteCount = classes.reduce(
    (sum, c) => sum + c.students.filter(isIncompleteRow).length,
    0,
  );

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  useEffect(() => {
    hasIncompleteRef.current = incompleteCount > 0;
  }, [incompleteCount]);

  useEffect(() => {
    return onSnapshot(
      doc(db, 'config', 'attendance_classes'),
      snap => {
        if (snap.exists()) {
          const d = snap.data() as { classes: ClassRoster[] };
          if (d.classes?.length) {
            if (isDirtyRef.current || hasIncompleteRef.current) return;
            // keep the saved class ids: attendance history is keyed by them
            setClasses(prev => {
              const merged = mergeSavedRoster(prev, d.classes) as ClassRoster[];
              lastSavedRef.current = sanitizeForSave(merged);
              return merged;
            });
          }
        }
      },
      err => {
        console.error('[RosterManager] onSnapshot error:', err);
        toast.error('โหลดรายชื่อนักเรียนไม่สำเร็จ: ' + (err?.message || err));
      }
    );
  }, []);

  useEffect(() => {
    // also when the saved roster replaces the built-in ids, so the selection never points nowhere
    if (classes.length && !classes.some(c => c.classId === classId)) setClassId(classes[0].classId);
  }, [classes]);

  // Debounced auto-save
  useEffect(() => {
    if (!isDirty) return;
    const timer = setTimeout(() => {
      save(classes, false, true);
    }, 1500);
    return () => clearTimeout(timer);
  }, [classes, isDirty]);

  const current = classes.find(c => c.classId === classId);
  const activeStudents = current ? current.students.filter(s => !isArchived(s)) : [];
  const archivedStudents = current ? current.students.filter(isArchived) : [];

  const save = async (nextToSave?: ClassRoster[], forceSync = false, isAutoSave = false) => {
    const rawTarget = nextToSave || classes;
    const skippedIncomplete = rawTarget.reduce(
      (sum, cls) => sum + (cls.students || []).filter(isIncompleteRow).length,
      0,
    );
    const cleanClasses = sanitizeForSave(rawTarget);
    const prevSnapshot = lastSavedRef.current;

    // If only incomplete rows were edited/added, skip writing to Firestore and keep them in local state
    if (!forceSync && rosterSignature(prevSnapshot) === rosterSignature(cleanClasses)) {
      if (!isAutoSave && skippedIncomplete > 0) {
        toast.warn(`ยังมี ${skippedIncomplete} แถวที่กรอกรหัสหรือชื่อไม่ครบ (ยังไม่บันทึกจนกว่าจะกรอกครบ)`);
      }
      if (skippedIncomplete === 0) {
        setIsDirty(false);
        isDirtyRef.current = false;
      }
      return;
    }

    const activeClean = activeOnly(cleanClasses);
    const changes = detectRosterChanges(activeOnly(prevSnapshot), activeClean);
    setSaving(true);
    try {
      const now = Date.now();
      const studentCountRef = doc(db, 'config', 'students_count');
      const studentCountSnapshot = await getDoc(studentCountRef);
      const existingCountRows = studentCountSnapshot.exists()
        && Array.isArray(studentCountSnapshot.data().rows)
        ? studentCountSnapshot.data().rows as StudentCountRow[]
        : [];
      const countRows = buildStudentCountRows(activeClean, existingCountRows);
      await commitChunkedBatch([
        b => b.set(doc(db, 'config', 'attendance_classes'), { classes: cleanClasses, updatedAt: now }),
        b => b.set(studentCountRef, { rows: countRows, updatedAt: now }, { merge: true }),
      ]);

      const shouldSyncDependents = forceSync || changes.hasChanges;

      if (shouldSyncDependents) {
        // Club member cards are references by studentId; refresh copied labels for every reader.
        // Historical club_attendance / club_evaluations / attendance / saving / BMI are NEVER deleted.
        const clubsSnapshot = await getDocs(collection(db, 'clubs'));
        if (!clubsSnapshot.empty) {
          const clubOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
          clubsSnapshot.docs.forEach(clubDoc => {
            const clubData = clubDoc.data();
            const result = syncClubMembers(
              (clubData.members || []) as LinkedClubMember[],
              changes.nextIndex,
            );
            if (result.changed) {
              clubOps.push(b => b.update(clubDoc.ref, { members: result.members, updatedAt: now }));
            }
          });
          if (clubOps.length > 0) await commitChunkedBatch(clubOps);
        }

        // Draft results follow the live active roster. Published results remain an audit snapshot.
        const resultsSnapshot = await getDocs(collection(db, 'results'));
        if (!resultsSnapshot.empty) {
          const resultOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
          resultsSnapshot.docs.forEach(resultDoc => {
            const result = { id: resultDoc.id, ...resultDoc.data() } as ResultAnnouncement;
            if (result.visible) return;
            const rosterClass = activeClean.find(item => item.classId === result.classId);
            if (!rosterClass) return;
            const records = syncDraftResultRows(result.records || [], rosterClass.students);
            resultOps.push(b => b.update(resultDoc.ref, {
              className: rosterClass.label,
              records,
              rosterUpdatedAt: now,
            }));
          });
          if (resultOps.length > 0) await commitChunkedBatch(resultOps);
        }
      }

      lastSavedRef.current = cleanClasses;
      setSavedAt(new Date());
      setIsDirty(false);
      isDirtyRef.current = false;
      if (!isAutoSave && skippedIncomplete > 0) {
        toast.warn(`บันทึกแล้ว (ข้าม ${skippedIncomplete} แถวที่ยังกรอกรหัสหรือชื่อไม่ครบ)`);
      }
    } catch (e: any) {
      alert('❌ บันทึกไม่สำเร็จ: ' + (e?.message || e));
    } finally {
      setSaving(false);
    }
  };

  const updateStudents = (fn: (students: Student[]) => Student[]) => {
    setIsDirty(true);
    isDirtyRef.current = true;
    setClasses(prev => prev.map(c => c.classId === classId ? { ...c, students: fn(c.students) } : c));
  };

  const addStudent = () => {
    updateStudents(s => [...s, {
      id: `${classId}_s${Date.now()}`,
      code: '', name: 'นักเรียนใหม่', emoji: '🧒',
    }]);
  };

  const removeStudent = (sid: string) => {
    const target = current?.students.find(x => x.id === sid);
    if (!target) return;
    const wasSaved = lastSavedRef.current.some(c => c.students.some(s => s.id === sid));
    // Unsaved incomplete draft row can simply be discarded locally
    if (!wasSaved && isIncompleteRow(target)) {
      setClasses(prev => prev.map(c => c.classId === classId ? { ...c, students: c.students.filter(x => x.id !== sid) } : c));
      return;
    }
    if (typeof window !== 'undefined' && window.confirm && !window.confirm(`ยืนยันย้ายออก/จำหน่าย "${target.name}"?\n(ข้อมูลประวัติเช็คชื่อ ออมเงิน น้ำหนัก-ส่วนสูง และชุมนุมจะยังถูกเก็บรักษาไว้)`)) return;
    const exitDate = todayIso();
    const next = classes.map(c =>
      c.classId === classId
        ? {
            ...c,
            students: c.students.map(x =>
              x.id === sid ? { ...x, status: 'transferred' as const, exitDate } : x
            ),
          }
        : c
    );
    setClasses(next);
    save(next);
  };

  const restoreStudent = (sid: string) => {
    const next = classes.map(c =>
      c.classId === classId
        ? {
            ...c,
            students: c.students.map(x => {
              if (x.id !== sid) return x;
              const { status: _st, exitDate: _ed, ...rest } = x;
              return rest;
            }),
          }
        : c
    );
    setClasses(next);
    save(next);
  };

  const updateStudent = (sid: string, patch: Partial<Student>) => {
    updateStudents(s => s.map(x => x.id === sid ? { ...x, ...patch } : x));
  };

  // ─── CSV import ───
  const importCsv = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '').replace(/^\uFEFF/, '');
        const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim());
        if (lines.length === 0) throw new Error('ไฟล์ว่าง');

        // Detect header row (if first cell is "รหัส" or "code")
        const first = lines[0].split(',').map(s => s.trim().replace(/^"|"$/g, '').replace(/^\uFEFF/, ''));
        const hasHeader = /รหัส|code/i.test(first[0]);
        const dataLines = hasHeader ? lines.slice(1) : lines;

        const usedIds = new Set<string>();
        const newStudents: Student[] = dataLines.map((line, i) => {
          // CSV-aware split (handle commas inside quotes)
          const cells: string[] = [];
          let cur = ''; let inQ = false;
          for (const ch of line) {
            if (ch === '"') inQ = !inQ;
            else if (ch === ',' && !inQ) { cells.push(cur); cur = ''; }
            else cur += ch;
          }
          cells.push(cur);
          const [code, name, emoji] = cells.map(c => c.trim().replace(/^"|"$/g, '').replace(/^\uFEFF/, ''));
          const existing = findExistingStudent(classes, code, name || code);
          let id = existing?.id;
          if (!id || usedIds.has(id)) {
            const safeCode = (code || '').replace(/[^a-zA-Z0-9_-]/g, '_');
            id = safeCode ? `student_${safeCode}` : `${classId}_s${Date.now()}_${i}`;
            while (usedIds.has(id)) id = `${id}_${i}`;
          }
          usedIds.add(id);
          return {
            id,
            code: code || '',
            name: name || code || `นักเรียน ${i + 1}`,
            emoji: emoji || '🧒',
          };
        }).filter(s => s.name);

        if (newStudents.length === 0) throw new Error('ไม่พบรายชื่อในไฟล์');

        const mode = confirm(
          `พบ ${newStudents.length} รายชื่อในไฟล์\n\n` +
          `[OK] = แทนที่รายชื่อเดิมทั้งหมด\n` +
          `[Cancel] = ต่อท้ายรายชื่อเดิม`
        );
        const currentStudents = classes.find(item => item.classId === classId)?.students || [];
        // Preserve already archived students even when replacing active list (unless re-imported)
        const baseStudents = mode ? currentStudents.filter(isArchived) : currentStudents;
        const mergedStudents = new Map(
          baseStudents.map(student => [student.id, student]),
        );
        newStudents.forEach(student => mergedStudents.set(student.id, student));
        const importedIds = new Set(newStudents.map(student => student.id));
        const nextClasses = classes.map(rosterClass => {
          if (rosterClass.classId === classId) {
            return { ...rosterClass, students: Array.from(mergedStudents.values()) };
          }
          return {
            ...rosterClass,
            students: rosterClass.students.filter(student => !importedIds.has(student.id)),
          };
        });
        setClasses(nextClasses);
        save(nextClasses);
      } catch (e: any) {
        alert('❌ อ่านไฟล์ไม่สำเร็จ: ' + (e?.message || e));
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const exportCsv = () => {
    if (!current) return;
    const rows = [['รหัส', 'ชื่อ', 'emoji']];
    activeStudents.forEach(s => rows.push([s.code || '', s.name, s.emoji || '']));
    const csv = '\ufeff' + rows.map(r => r.map(c => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `รายชื่อ_${current.label}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const downloadTemplate = () => {
    const csv = '\ufeff' + 'รหัส,ชื่อ,emoji\n68001,นาย ก. ใจดี,👦\n68002,น.ส. ข. ใจงาม,👧\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'template_นักเรียน.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  if (!current) return <PageLoading compact title="กำลังโหลดรายชื่อ" message="กำลังเตรียมข้อมูลชั้นเรียน" />;

  const totalActiveCount = classes.reduce((s, c) => s + c.students.filter(st => !isArchived(st)).length, 0);

  return (
    <div>
      {/* Class picker + status */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={classId} onChange={e => setClassId(e.target.value)}
          style={{ padding: '10px 14px', borderRadius: 10, border: '1px solid #FFEDD5', fontWeight: 700, minWidth: 180 }}>
          {classes.map(c => {
            const activeLen = c.students.filter(st => !isArchived(st)).length;
            return <option key={c.classId} value={c.classId}>{c.label} ({activeLen} คน)</option>;
          })}
        </select>
        <span style={{ fontSize: '0.85rem', color: '#64748B' }}>
          📊 รวม <b style={{ color: '#FF6A01' }}>{totalActiveCount}</b> คน · {classes.length} ชั้นเรียน
        </span>
        {isDirty && (
          <button
            onClick={() => save(classes)}
            disabled={saving}
            style={{
              padding: '7px 14px', borderRadius: 8,
              border: 'none', background: 'linear-gradient(135deg,#FF6A01,#FB923C)',
              color: 'white', fontWeight: 800, fontSize: '0.82rem',
              cursor: saving ? 'wait' : 'pointer',
              display: 'inline-flex', alignItems: 'center', gap: 6,
              boxShadow: '0 2px 8px rgba(255,106,1,0.3)',
            }}
          >
            <Save size={14} /> บันทึกการแก้ไข
          </button>
        )}
        <button
          onClick={() => save(classes, true)}
          disabled={saving}
          title="อัปเดตยอดสรุป ชุมนุม และผลสอบฉบับร่างจากทะเบียนนี้"
          style={{
            marginLeft: isDirty ? '0' : 'auto', padding: '7px 12px', borderRadius: 8,
            border: '1px solid #FDBA74', background: 'white', color: '#C2410C',
            fontWeight: 800, fontSize: '0.8rem', cursor: saving ? 'wait' : 'pointer',
            display: 'inline-flex', alignItems: 'center', gap: 6,
          }}
        >
          <RefreshCw size={14} />ซิงก์ทุกระบบ
        </button>
        {saving && <span style={{ fontSize: '0.78rem', color: '#F59E0B', fontWeight: 700 }}>💾 กำลังบันทึก…</span>}
        {incompleteCount > 0 && !saving && (
          <span style={{ fontSize: '0.78rem', color: '#B45309', fontWeight: 700 }}>
            ⚠️ มี {incompleteCount} แถวยังกรอกรหัส/ชื่อไม่ครบ (ยังไม่บันทึก)
          </span>
        )}
        {isDirty && !saving && incompleteCount === 0 && <span style={{ fontSize: '0.78rem', color: '#EA580C', fontWeight: 700 }}>⚠️ แก้ไขแล้ว (รอเซฟ...)</span>}
        {savedAt && !saving && !isDirty && <span style={{ fontSize: '0.78rem', color: '#10B981', fontWeight: 700 }}>✓ {savedAt.toLocaleTimeString('th-TH')}</span>}
      </div>

      {/* CSV toolbar */}
      <div style={{
        background: '#FFF7ED', border: '1px dashed #FFD7B0', borderRadius: 12,
        padding: '12px 14px', marginBottom: 14, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center',
      }}>
        <span style={{ fontWeight: 800, color: '#7C2D12', fontSize: '0.9rem' }}>📥 นำเข้า/ส่งออก CSV:</span>
        <label style={{
          background: '#3B82F6', color: 'white', padding: '6px 14px', borderRadius: 8,
          fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
        }}>
          <Upload size={14} />Import CSV
          <input type="file" accept=".csv,text/csv" style={{ display: 'none' }}
            onChange={e => { const f = e.target.files?.[0]; if (f) importCsv(f); e.target.value = ''; }} />
        </label>
        <button onClick={exportCsv} style={{
          background: '#10B981', color: 'white', padding: '6px 14px', borderRadius: 8, border: 'none',
          fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
        }}>
          <Download size={14} />CSV
        </button>
        <button onClick={downloadTemplate} style={{
          background: 'white', color: '#7C2D12', padding: '6px 14px', borderRadius: 8, border: '1px solid #FFEDD5',
          fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
        }}>
          📄 เทมเพลต
        </button>
        <span style={{ fontSize: '0.72rem', color: '#94A3B8', marginLeft: 'auto' }}>
          รูปแบบ: <code>รหัส, ชื่อ, emoji</code>
        </span>
      </div>

      {/* Student table */}
      <div style={{ background: 'white', borderRadius: 12, border: '1px solid #FFEDD5', overflow: 'hidden' }}>
        <div style={{
          display: 'grid', gridTemplateColumns: '50px 60px 130px 1fr 60px',
          background: 'linear-gradient(135deg,#0F172A,#1E3A8A)', color: 'white',
          padding: '10px 14px', fontSize: '0.8rem', fontWeight: 800,
        }}>
          <span>#</span><span></span><span>รหัส</span><span>ชื่อ-นามสกุล</span><span></span>
        </div>
        {activeStudents.length === 0 ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: '#94A3B8' }}>
            ยังไม่มีรายชื่อ — Import CSV หรือกดเพิ่มทีละคน
          </div>
        ) : activeStudents.map((s, i) => {
          const incomplete = isIncompleteRow(s);
          return (
            <div key={s.id} style={{
              display: 'grid', gridTemplateColumns: '50px 60px 130px 1fr 60px',
              padding: '8px 14px', alignItems: 'center', gap: 8,
              borderBottom: '1px solid #FFF7ED',
              background: incomplete ? '#FFFBEB' : 'white',
            }}>
              <span style={{ color: '#94A3B8', fontWeight: 700 }}>{i + 1}</span>
              <input value={s.emoji || ''} onChange={e => updateStudent(s.id, { emoji: e.target.value })}
                style={{ width: 40, padding: 4, borderRadius: 6, border: '1px solid #E2E8F0', textAlign: 'center', fontSize: '1.2rem' }} />
              <input value={s.code || ''} onChange={e => updateStudent(s.id, { code: e.target.value })}
                placeholder="รหัส (จำเป็น)"
                style={{ padding: 6, borderRadius: 6, border: `1px solid ${!String(s.code || '').trim() ? '#F59E0B' : '#E2E8F0'}`, fontSize: '0.85rem' }} />
              <input value={s.name} onChange={e => updateStudent(s.id, { name: e.target.value })}
                placeholder="ชื่อ-นามสกุล (จำเป็น)"
                style={{ padding: 6, borderRadius: 6, border: `1px solid ${!String(s.name || '').trim() ? '#F59E0B' : '#E2E8F0'}`, fontSize: '0.9rem' }} />
              <button onClick={() => removeStudent(s.id)}
                title="ย้ายออก/จำหน่าย (เก็บประวัติเดิมไว้)"
                style={{ background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', justifySelf: 'end' }}>
                <UserMinus size={16} />
              </button>
            </div>
          );
        })}
        <button onClick={addStudent} style={{
          width: '100%', padding: '12px', background: 'white', border: 'none',
          borderTop: '2px dashed #FFD7B0', color: '#FF6A01', fontWeight: 800, cursor: 'pointer',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
        }}>
          <UserPlus size={16} />เพิ่มนักเรียน
        </button>
      </div>

      {/* Collapsible transferred/archived students */}
      {archivedStudents.length > 0 && (
        <div style={{ marginTop: 14, background: 'white', borderRadius: 12, border: '1px solid #E2E8F0', overflow: 'hidden' }}>
          <button
            type="button"
            onClick={() => setShowArchived(v => !v)}
            style={{
              width: '100%', padding: '10px 14px', background: '#F8FAFC', border: 'none',
              display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer',
              fontWeight: 800, fontSize: '0.85rem', color: '#475569', textAlign: 'left',
            }}
          >
            {showArchived ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span>ย้ายออก/จำหน่าย ({archivedStudents.length} คน) — เก็บประวัติเดิมไว้ทั้งหมด</span>
          </button>
          {showArchived && (
            <div>
              {archivedStudents.map(s => (
                <div key={s.id} style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px',
                  borderTop: '1px solid #F1F5F9', fontSize: '0.85rem', color: '#64748B', flexWrap: 'wrap',
                }}>
                  <span style={{ fontWeight: 700, minWidth: 80 }}>{s.code || '-'}</span>
                  <span style={{ flex: 1, fontWeight: 700, color: '#334155' }}>{s.emoji} {s.name}</span>
                  {s.exitDate && <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>วันที่จำหน่าย: {s.exitDate}</span>}
                  <button
                    type="button"
                    onClick={() => restoreStudent(s.id)}
                    disabled={saving}
                    style={{
                      padding: '4px 10px', borderRadius: 6, border: '1px solid #A7F3D0',
                      background: '#ECFDF5', color: '#047857', fontWeight: 700, fontSize: '0.76rem',
                      cursor: saving ? 'wait' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4,
                    }}
                  >
                    <RotateCcw size={13} /> กู้คืน
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="alert alert-info small mt-3 mb-0">
        💡 <b>เคล็ดลับ:</b> ดาวน์โหลด <b>เทมเพลต CSV</b> → กรอกในโปรแกรมสเปรดชีต/Google Sheets → Save as CSV (UTF-8) → Import กลับมา
      </div>
    </div>
  );
}

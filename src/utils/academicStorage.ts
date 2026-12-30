import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { deleteField, doc, getDoc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  INITIAL_ACADEMIC_DATA,
  scoreFromParts,
  type ClassAcademicData,
  type AcademicStudentRecord,
  type StudentSubjectScore,
} from '../data/academicData';
import { useSchoolRoster } from './useSchoolRoster';
import {
  applyScoreOverrides,
  evaluationWrite,
  mergeWrite,
  scoreWrite,
  scoresSnapshotReady,
  type RosterByClass,
  type ScoreOverrides,
} from './academicScores';
import { toast } from '../components/GlobalToast';
import { useFirestoreAuthed } from './useSignedIn';
import { activityOverall, courseworkFromDetail, detailHasMarks, itemsLevel, type ActivityMark } from './assessment';

// Teachers' entered scores (see academicScores.ts for the storage model). The local copy is
// only a cache for showing scores while offline; it is never written back as a whole.
const SCORES_DOC = doc(db, 'config', 'academic_scores_2569');
const CACHE_KEY = 'kmd_academic_scores_cache_v2_2569';

const CLEARABLE_SCORE_KEYS = ['term2Coursework', 'term2FinalExam', 'remedial', 'traitItems', 'readItems'] as const;
type ClearableScoreKey = (typeof CLEARABLE_SCORE_KEYS)[number];

export type EvaluationPatch = Partial<
  Pick<
    AcademicStudentRecord,
    | 'traitResult'
    | 'readThinkResult'
    | 'activityResult'
    | 'activities'
    | 'homeroomComment1'
    | 'homeroomComment2'
    | 'competencies'
    | 'competencyResult'
  >
>;

function readCache(): ScoreOverrides {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') as ScoreOverrides;
  } catch {
    return {};
  }
}

function writeCache(overrides: ScoreOverrides) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(overrides)); } catch { /* storage full or blocked */ }
}

/**
 * Replace updated score leaves cleanly (instead of deep-merging into old leaves) so cleared
 * optional fields (term2Coursework, term2FinalExam, remedial) disappear immediately from local
 * state and cache, while evaluations still merge per student.
 */
function applyLocalOverrides(prev: ScoreOverrides, write: ScoreOverrides): ScoreOverrides {
  let nextScores = prev.scores;
  if (write.scores) {
    nextScores = { ...(prev.scores || {}) };
    for (const [classId, students] of Object.entries(write.scores)) {
      const nextClass = { ...(nextScores[classId] || {}) };
      for (const [studentCode, subjects] of Object.entries(students)) {
        const nextStudent = { ...(nextClass[studentCode] || {}) };
        for (const [subjectCode, scoreObj] of Object.entries(subjects)) {
          nextStudent[subjectCode] = scoreObj;
        }
        nextClass[studentCode] = nextStudent;
      }
      nextScores[classId] = nextClass;
    }
  }
  const nextEvaluations = write.evaluations
    ? mergeWrite(prev.evaluations || {}, write.evaluations)
    : prev.evaluations;
  return {
    ...(nextScores ? { scores: nextScores } : {}),
    ...(nextEvaluations ? { evaluations: nextEvaluations } : {}),
  };
}

/** Merge Firestore payload maps while preserving FieldValue sentinels (deleteField()). */
function mergeFirestorePayload(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    const cur = out[k];
    const isPlainObj = (x: unknown): x is Record<string, unknown> =>
      !!x && typeof x === 'object' && !Array.isArray(x) && Object.getPrototypeOf(x) === Object.prototype;
    out[k] = isPlainObj(v) && isPlainObj(cur) ? mergeFirestorePayload(cur, v) : v;
  }
  return out;
}

async function saveCell(
  firestoreWrite: Record<string, unknown>,
  onError?: (err: unknown) => void,
): Promise<boolean> {
  try {
    await setDoc(SCORES_DOC, { ...firestoreWrite, updatedAt: Date.now() }, { merge: true });
    return true;
  } catch (err) {
    console.error('Failed to save score to Firestore:', err);
    toast.error('บันทึกคะแนนไม่สำเร็จ — ตรวจสอบอินเทอร์เน็ตหรือสิทธิ์การแก้ไขแล้วลองใหม่');
    onError?.(err);
    return false;
  }
}

export type ScorePatch = Partial<
  Omit<StudentSubjectScore, 'total' | 'grade' | 'term2Coursework' | 'term2FinalExam' | 'remedial'>
> & {
  term2Coursework?: number | null;
  term2FinalExam?: number | null;
  remedial?: StudentSubjectScore['remedial'] | null;
  specialGrade?: string | null;
};

interface BuiltScoreWrite {
  localWrite: ScoreOverrides;
  firestoreWrite: Record<string, unknown>;
}

export function useAcademicData() {
  const [overrides, setOverrides] = useState<ScoreOverrides>(readCache);
  // false until the score document is known; every save waits for it (see scoresSnapshotReady)
  const [cloudLoaded, setCloudLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadedRef = useRef(false);
  const canSaveRef = useRef(false);
  const overridesRef = useRef<ScoreOverrides>(overrides);
  const { classes: unifiedRosters } = useSchoolRoster();
  const signedIn = useFirestoreAuthed();
  const loaded = !signedIn || cloudLoaded;

  // scores are staff data: a visitor's browser never asks for them.
  // Metadata changes too, so a cache miss followed by the server's answer still marks it loaded.
  useEffect(() => {
    if (!signedIn) {
      loadedRef.current = true;
      return;
    }
    return onSnapshot(
      SCORES_DOC,
      { includeMetadataChanges: true },
      snap => {
        if (!scoresSnapshotReady(snap.exists(), snap.metadata.fromCache)) return;
        const server = (snap.exists() ? snap.data() : {}) as ScoreOverrides;
        const next = { scores: server.scores || {}, evaluations: server.evaluations || {} };
        overridesRef.current = next;
        writeCache(next);
        setOverrides(next);
        loadedRef.current = true;
        canSaveRef.current = true;
        setCloudLoaded(true);
        setLoadError(null);
      },
      err => {
        console.error('Failed to subscribe to academic scores:', err);
        const cached = readCache();
        const hasCachedScores = !!cached.scores && Object.keys(cached.scores).length > 0;
        loadedRef.current = true;
        canSaveRef.current = hasCachedScores;
        setCloudLoaded(true);
        setLoadError(err?.message || 'เชื่อมต่อฐานข้อมูลคะแนนไม่สำเร็จ');
        toast.error('โหลดคะแนนจากเซิร์ฟเวอร์ไม่สำเร็จ — ตรวจสอบสัญญาณอินเทอร์เน็ตแล้วกดโหลดใหม่');
      },
    );
  }, [signedIn]);

  // live roster order per academic class (classId 'm1' etc.), so new or moved students show up
  const rosterByClass = useMemo<RosterByClass>(() => {
    const map: RosterByClass = {};
    for (const cls of INITIAL_ACADEMIC_DATA) {
      const roster = unifiedRosters.find(r => r.acadId === cls.classId || r.shortClass === cls.shortName);
      if (roster?.students.length) map[cls.classId] = roster.students.map(s => ({ code: s.code, name: s.name, gender: s.gender }));
    }
    return map;
  }, [unifiedRosters]);

  const classesData = useMemo<ClassAcademicData[]>(
    () => applyScoreOverrides(INITIAL_ACADEMIC_DATA, overrides, rosterByClass),
    [overrides, rosterByClass],
  );

  // callbacks read the latest view & overrides through refs so back-to-back edits in the same tick
  // never read stale state, and failed Firestore writes roll back cleanly.
  useEffect(() => { overridesRef.current = overrides; }, [overrides]);
  const rosterByClassRef = useRef<RosterByClass>(rosterByClass);
  useEffect(() => { rosterByClassRef.current = rosterByClass; }, [rosterByClass]);
  const viewRef = useRef(classesData);
  useEffect(() => { viewRef.current = classesData; }, [classesData]);

  const applyLocally = useCallback((
    localWrite: ScoreOverrides,
    firestoreWrite: Record<string, unknown> = localWrite as unknown as Record<string, unknown>,
    onError?: (err: unknown) => void,
  ) => {
    if (!loadedRef.current) {
      toast.warn('กำลังโหลดคะแนนจากระบบ — รอสักครู่แล้วค่อยกรอก');
      return;
    }
    if (!canSaveRef.current) {
      toast.error('ยังเชื่อมต่อฐานข้อมูลคะแนนไม่ได้ — กดโหลดคะแนนล่าสุดก่อนบันทึกเพื่อป้องกันข้อมูลทับ');
      return;
    }
    const prevSnapshot = overridesRef.current;
    const nextSnapshot = applyLocalOverrides(prevSnapshot, localWrite);
    overridesRef.current = nextSnapshot;
    viewRef.current = applyScoreOverrides(INITIAL_ACADEMIC_DATA, nextSnapshot, rosterByClassRef.current);
    writeCache(nextSnapshot);
    setOverrides(nextSnapshot);

    void saveCell(firestoreWrite, onError).then(ok => {
      if (!ok && overridesRef.current === nextSnapshot) {
        overridesRef.current = prevSnapshot;
        viewRef.current = applyScoreOverrides(INITIAL_ACADEMIC_DATA, prevSnapshot, rosterByClassRef.current);
        writeCache(prevSnapshot);
        setOverrides(prevSnapshot);
      }
    });
  }, []);

  /**
   * Save one subject cell. Fields left out of `patch` keep their current value; total and grade
   * are always recomputed for the class level (ประถม: from both terms, มัธยม: this semester).
   * specialGrade: 'ร' / 'มส' to set one, null to clear it, undefined to keep the current one.
   * Passing term2Coursework/term2FinalExam/remedial as undefined or null deletes that field cleanly.
   */
  const buildScoreWrite = useCallback((
    classId: string,
    studentCode: string,
    subjectCode: string,
    patch: ScorePatch,
    prevCellOverride?: Partial<StudentSubjectScore>,
  ): BuiltScoreWrite => {
    const cls = viewRef.current.find(c => c.classId === classId);
    const prev: Partial<StudentSubjectScore> = prevCellOverride ?? cls?.students.find(s => s.code === studentCode)?.scores[subjectCode] ?? {};
    const hours = cls?.subjects.find(s => s.code === subjectCode)?.hours ?? 40;
    const { specialGrade, ...fields } = patch;
    const keptSpecial = prev.grade === 'ร' || prev.grade === 'มส' ? prev.grade : undefined;
    const special = specialGrade === undefined ? keptSpecial : specialGrade ?? undefined;

    const next: Partial<StudentSubjectScore> = { ...prev };
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'term2Coursework' || k === 'term2FinalExam') {
        next[k] = v === null || v === undefined ? undefined : (v as number);
      } else if (k === 'remedial') {
        next.remedial = v === null || v === undefined ? undefined : (v as StudentSubjectScore['remedial']);
      } else if (v !== undefined) {
        (next as Record<string, unknown>)[k] = v;
      }
    }

    // indicator marks decide a term's coursework once that term has any; clearing all indicators resets it
    if (fields.detail?.[0]) {
      if (detailHasMarks(fields.detail[0])) next.coursework = courseworkFromDetail(fields.detail[0]);
      else if (detailHasMarks(prev.detail?.[0])) next.coursework = 0;
    }
    if (fields.detail?.[1]) {
      if (detailHasMarks(fields.detail[1])) next.term2Coursework = courseworkFromDetail(fields.detail[1]);
      else if (detailHasMarks(prev.detail?.[1])) next.term2Coursework = undefined;
    }

    const traitLevel = fields.traitItems ? itemsLevel(fields.traitItems) : null;
    if (traitLevel !== null) next.traitScore = traitLevel;
    else if (fields.traitScore !== undefined && fields.traitItems === undefined) {
      // Editing summary traitScore directly clears stale per-item traitItems so every view agrees
      next.traitItems = undefined;
    }

    const readLevel = fields.readItems ? itemsLevel(fields.readItems) : null;
    if (readLevel !== null) next.readThinkScore = readLevel;
    else if (fields.readThinkScore !== undefined && fields.readItems === undefined) {
      // Editing summary readThinkScore directly clears stale per-item readItems so every view agrees
      next.readItems = undefined;
    }

    const parts = {
      coursework: next.coursework ?? 0,
      finalExam: next.finalExam ?? 0,
      term2Coursework: next.term2Coursework,
      term2FinalExam: next.term2FinalExam,
    };
    const patchTouchesScore =
      fields.coursework !== undefined ||
      fields.finalExam !== undefined ||
      'term2Coursework' in fields ||
      'term2FinalExam' in fields ||
      fields.detail !== undefined;
    const existingHasNumericGrade =
      typeof prev.grade === 'string' &&
      prev.grade.trim() !== '' &&
      !Number.isNaN(Number(prev.grade));
    const existingHasPositiveScore =
      (prev.coursework ?? 0) > 0 ||
      (prev.finalExam ?? 0) > 0 ||
      prev.term2Coursework !== undefined ||
      prev.term2FinalExam !== undefined ||
      detailHasMarks(prev.detail?.[0]) ||
      detailHasMarks(prev.detail?.[1]);
    const hasEnteredScore = patchTouchesScore || existingHasNumericGrade || existingHasPositiveScore;

    const computed = scoreFromParts(cls?.level ?? 'มัธยม', parts, special);
    const resolvedGrade =
      special === 'ร' || special === 'มส'
        ? special
        : hasEnteredScore
          ? computed.grade
          : specialGrade === null
            ? ''
            : prev.grade ?? '';

    const write: StudentSubjectScore = {
      ...parts,
      total: computed.total,
      grade: resolvedGrade,
      traitScore: next.traitScore ?? 3,
      readThinkScore: next.readThinkScore ?? 3,
      attendedHours: next.attendedHours ?? hours,
      // always written: the merge save cannot remove a key, so clearing must store false
      attendedHoursManual: !!next.attendedHoursManual,
      detail: next.detail,
      remedial: next.remedial,
      traitItems: next.traitItems,
      readItems: next.readItems,
    };

    const clearedKeys: ClearableScoreKey[] = [];
    for (const ck of CLEARABLE_SCORE_KEYS) {
      const explicitlyCleared = (ck in fields && (fields[ck] === undefined || fields[ck] === null))
        || (ck === 'term2Coursework' && !!fields.detail?.[1] && !detailHasMarks(fields.detail[1]) && detailHasMarks(prev.detail?.[1]))
        || (ck === 'traitItems' && fields.traitScore !== undefined && fields.traitItems === undefined)
        || (ck === 'readItems' && fields.readThinkScore !== undefined && fields.readItems === undefined);
      if (write[ck] === undefined && (prev[ck] !== undefined || explicitlyCleared)) {
        clearedKeys.push(ck);
      }
    }

    // Firestore rejects undefined; optional fields that were never entered are simply left out
    for (const key of Object.keys(write) as (keyof StudentSubjectScore)[]) {
      if (write[key] === undefined) delete write[key];
    }

    const localWrite = scoreWrite(classId, studentCode, subjectCode, write);
    const fsCell: Record<string, unknown> = { ...write };
    for (const ck of clearedKeys) {
      fsCell[ck] = deleteField();
    }
    const firestoreWrite: Record<string, unknown> = {
      scores: { [classId]: { [studentCode]: { [subjectCode]: fsCell } } },
    };

    return { localWrite, firestoreWrite };
  }, []);

  const updateStudentScore = useCallback((classId: string, studentCode: string, subjectCode: string, patch: ScorePatch) => {
    const built = buildScoreWrite(classId, studentCode, subjectCode, patch);
    applyLocally(built.localWrite, built.firestoreWrite);
  }, [applyLocally, buildScoreWrite]);

  /** Many cells in one save (bulk, paste, study-time sync): one Firestore write instead of one per cell */
  const updateStudentScores = useCallback((cells: Array<{ classId: string; studentCode: string; subjectCode: string; patch: ScorePatch }>) => {
    if (!cells.length) return;
    let localAcc: ScoreOverrides = {};
    let fsAcc: Record<string, unknown> = {};
    for (const c of cells) {
      const accPrev = localAcc.scores?.[c.classId]?.[c.studentCode]?.[c.subjectCode];
      const built = buildScoreWrite(c.classId, c.studentCode, c.subjectCode, c.patch, accPrev);
      localAcc = applyLocalOverrides(localAcc, built.localWrite);
      fsAcc = mergeFirestorePayload(fsAcc, built.firestoreWrite);
    }
    applyLocally(localAcc, fsAcc);
  }, [applyLocally, buildScoreWrite]);

  const updateStudentEvaluation = useCallback((
    classId: string,
    studentCode: string,
    traitResult: AcademicStudentRecord['traitResult'],
    readThinkResult: AcademicStudentRecord['readThinkResult'],
    activityResult: AcademicStudentRecord['activityResult'],
  ) => {
    applyLocally(evaluationWrite(classId, studentCode, { traitResult, readThinkResult, activityResult }));
  }, [applyLocally]);

  /** Batch student evaluations (traits, reading, comments, competencies) in ONE Firestore write */
  const updateStudentEvaluationsBatch = useCallback((
    items: Array<{ classId: string; studentCode: string; patch: EvaluationPatch }>,
  ) => {
    if (!items.length) return;
    const evaluations: Record<string, Record<string, EvaluationPatch>> = {};
    for (const { classId, studentCode, patch } of items) {
      if (!evaluations[classId]) evaluations[classId] = {};
      const cleanPatch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) cleanPatch[k] = v;
      }
      evaluations[classId][studentCode] = {
        ...(evaluations[classId][studentCode] || {}),
        ...(cleanPatch as EvaluationPatch),
      };
    }
    const write = { evaluations } as unknown as ScoreOverrides;
    applyLocally(write, write as unknown as Record<string, unknown>);
  }, [applyLocally]);

  /** ผ / มผ per activity; the overall activity result follows once every activity is marked */
  const updateStudentActivities = useCallback((classId: string, studentCode: string, activities: Record<string, ActivityMark>) => {
    const cls = viewRef.current.find(c => c.classId === classId);
    const overall = activityOverall(activities, (cls?.activities || []).map(a => a.code));
    const write: ScoreOverrides = { evaluations: { [classId]: { [studentCode]: { activities, ...(overall ? { activityResult: overall } : {}) } } } };
    applyLocally(write);
  }, [applyLocally]);

  /** Batch student activity updates (e.g. club sync, whole-class pass) in ONE Firestore write */
  const updateStudentActivitiesBatch = useCallback((
    items: Array<{ classId: string; studentCode: string; activities: Record<string, ActivityMark> }>,
  ) => {
    if (!items.length) return;
    const evaluations: Record<string, Record<string, EvaluationPatch>> = {};
    for (const { classId, studentCode, activities } of items) {
      const cls = viewRef.current.find(c => c.classId === classId);
      const overall = activityOverall(activities, (cls?.activities || []).map(a => a.code));
      if (!evaluations[classId]) evaluations[classId] = {};
      evaluations[classId][studentCode] = {
        ...(evaluations[classId][studentCode] || {}),
        activities,
        ...(overall ? { activityResult: overall } : {}),
      };
    }
    const write = { evaluations } as unknown as ScoreOverrides;
    applyLocally(write, write as unknown as Record<string, unknown>);
  }, [applyLocally]);

  return {
    classesData,
    /** true once the score document is known (or failed with error); edit nothing before that */
    loaded,
    /** non-null if Firestore subscription failed */
    loadError,
    updateStudentScore,
    updateStudentScores,
    updateStudentEvaluation,
    updateStudentEvaluationsBatch,
    updateStudentActivities,
    updateStudentActivitiesBatch,
    /** Re-read every entered score from the server. Never deletes or overwrites anyone's data. */
    resetToDefault: async () => {
      try {
        const snap = await getDoc(SCORES_DOC);
        const server = (snap.exists() ? snap.data() : {}) as ScoreOverrides;
        const next = { scores: server.scores || {}, evaluations: server.evaluations || {} };
        overridesRef.current = next;
        writeCache(next);
        setOverrides(next);
        loadedRef.current = true;
        canSaveRef.current = true;
        setCloudLoaded(true);
        setLoadError(null);
      } catch (err) {
        console.error('Failed to reload academic scores:', err);
        toast.error('โหลดคะแนนล่าสุดจากเซิร์ฟเวอร์ไม่สำเร็จ');
      }
    },
  };
}

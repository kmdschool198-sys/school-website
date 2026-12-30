import { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { findDmcStudent } from './dmcStudentMaster';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import { studentCodeOf } from '../utils/studentKey';

// Personal and health fields from the DMC 1/2569 student file. They are PDPA-protected, so they
// live in Firestore (staff-only by firestore.rules) instead of the public JS bundle.
// Upload with: npm run upload:student-details
export interface StudentDetails {
  citizenId?: string;
  birthDate?: string;
  age?: number;
  weight?: number;
  height?: number;
  bmi?: number;
  bloodGroup?: string;
  religion?: string;
  address?: string;
  guardianName?: string;
  guardianOccupation?: string;
  guardianRelation?: string;
  fatherName?: string;
  motherName?: string;
  disadvantage?: string;
}

export type StudentDetailsMap = Record<string, StudentDetails>;

export const STUDENT_DETAILS_DOC = { collection: 'student_details', id: 'dmc_2569' } as const;

let cache: StudentDetailsMap = {};
const listeners = new Set<(map: StudentDetailsMap) => void>();
let unsubscribe: (() => void) | null = null;

function clearDetailsSession() {
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = null;
  }
  cache = {};
  listeners.forEach(l => l(cache));
}

function subscribe(listener: (map: StudentDetailsMap) => void) {
  listeners.add(listener);
  if (!unsubscribe) {
    unsubscribe = onSnapshot(
      doc(db, STUDENT_DETAILS_DOC.collection, STUDENT_DETAILS_DOC.id),
      snap => {
        cache = (snap.exists() ? (snap.data().students as StudentDetailsMap) : null) || {};
        listeners.forEach(l => l(cache));
      },
      // Visitors or non-teacher editors get permission-denied: keep empty & detach cleanly
      () => {
        cache = {};
        listeners.forEach(l => l(cache));
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
      },
    );
  } else {
    listener(cache);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
  };
}

/** Details for one student, matched by direct key / canonical student_<code> / DMC master fallback. */
export function findStudentDetails(map: StudentDetailsMap, codeOrId?: string, name?: string): StudentDetails | undefined {
  if (codeOrId) {
    if (map[codeOrId]) return map[codeOrId];
    const cleanCode = studentCodeOf(codeOrId);
    if (cleanCode) {
      if (map[`student_${cleanCode}`]) return map[`student_${cleanCode}`];
      if (map[cleanCode]) return map[cleanCode];
    }
  }
  const dmc = findDmcStudent(codeOrId, name);
  return dmc ? map[dmc.id] : undefined;
}

/** Details keyed by DMC student id (e.g. "student_3206"); cleared immediately when user signs out. */
export function useStudentDetails(): StudentDetailsMap {
  const signedIn = useFirestoreAuthed();
  const [map, setMap] = useState<StudentDetailsMap>(() => (signedIn ? cache : {}));
  useEffect(() => {
    if (!signedIn) {
      clearDetailsSession();
      return;
    }
    return subscribe(setMap);
  }, [signedIn]);
  return signedIn ? map : {};
}

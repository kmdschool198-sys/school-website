import { createContext, useCallback, useContext, useState, useEffect, useMemo, type ReactNode } from 'react';
import { useSchoolRoster, type UnifiedClassRoster } from '../utils/useSchoolRoster';
import { getCachedRoster, batchSaveClassRoster, getPrintHubCompositeData, type CompositePrintHubData } from '../services/firestoreService';
import { useFirestoreAuthed } from '../utils/useSignedIn';

interface SchoolDataContextType {
  classes: UnifiedClassRoster[];
  totalStudents: number;
  loading: boolean;
  refreshRoster: () => Promise<void>;
  updateRosterBatch: (nextClasses: unknown[]) => Promise<boolean>;
  getCompositePrintData: (classId: string, date: string) => Promise<CompositePrintHubData>;
}

const SchoolDataContext = createContext<SchoolDataContextType | undefined>(undefined);

export function SchoolDataProvider({ children }: { children: ReactNode }) {
  const { classes: dynamicClasses } = useSchoolRoster();
  const [cachedClasses, setCachedClasses] = useState<UnifiedClassRoster[]>([]);
  const [fetching, setFetching] = useState<boolean>(false);
  const signedIn = useFirestoreAuthed();

  // Sync with initial cached rosters (staff data: never fetched for a visitor)
  useEffect(() => {
    if (!signedIn) return;
    let mounted = true;
    (async () => {
      try {
        const cached = await getCachedRoster();
        if (mounted && cached && cached.length > 0) {
          setCachedClasses(cached);
        }
      } finally {
        if (mounted) setFetching(false);
      }
    })();
    return () => { mounted = false; };
  }, [signedIn]);

  const loading = signedIn && fetching;

  // Use dynamicClasses as live source, fallback to cached
  const effectiveClasses = useMemo(() => {
    return dynamicClasses && dynamicClasses.length > 0 ? dynamicClasses : cachedClasses;
  }, [dynamicClasses, cachedClasses]);

  const totalStudents = useMemo(() => {
    return effectiveClasses.reduce((sum, c) => sum + (c.students?.length || 0), 0);
  }, [effectiveClasses]);

  const refreshRoster = useCallback(async () => {
    setFetching(true);
    try {
      const fresh = await getCachedRoster(true);
      if (fresh) setCachedClasses(fresh);
    } finally {
      setFetching(false);
    }
  }, []);

  const updateRosterBatch = useCallback(async (nextClasses: unknown[]) => {
    const success = await batchSaveClassRoster(nextClasses as UnifiedClassRoster[]);
    if (success) {
      await refreshRoster();
    }
    return success;
  }, [refreshRoster]);

  const getCompositePrintData = useCallback(async (classId: string, date: string) => {
    return await getPrintHubCompositeData(classId, date);
  }, []);

  const value = useMemo<SchoolDataContextType>(() => ({
    classes: effectiveClasses,
    totalStudents,
    loading,
    refreshRoster,
    updateRosterBatch,
    getCompositePrintData,
  }), [effectiveClasses, totalStudents, loading, refreshRoster, updateRosterBatch, getCompositePrintData]);

  return (
    <SchoolDataContext.Provider value={value}>
      {children}
    </SchoolDataContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSchoolData() {
  const context = useContext(SchoolDataContext);
  if (!context) {
    throw new Error('useSchoolData must be used within a SchoolDataProvider');
  }
  return context;
}

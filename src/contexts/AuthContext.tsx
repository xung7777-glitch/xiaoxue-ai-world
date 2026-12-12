import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { User as FirebaseUser, onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import {
  app,
  auth,
  db,
  signInWithGoogle,
  logOut,
  PlayerDoc,
  subscribeToPlayer,
  addSpiritualPower,
  ensurePlayerRecord,
} from '../services/firebase';
import { calculateRealm, RealmCalculationResult } from '../utils/cultivationLevels';

interface AuthContextType {
  user: FirebaseUser | null;
  playerData: PlayerDoc | null;
  realmInfo: RealmCalculationResult;
  isLoading: boolean;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  gainSpiritualPower: (
    exp: number,
    dlcId?: string,
    dlcPayload?: { achievement?: string; message?: string }
  ) => Promise<void>;
  resetCloudCultivation: () => Promise<void>;
}

const defaultRealmInfo = calculateRealm(0);

const AuthContext = createContext<AuthContextType>({
  user: null,
  playerData: null,
  realmInfo: defaultRealmInfo,
  isLoading: true,
  loginWithGoogle: async () => {},
  logout: async () => {},
  gainSpiritualPower: async () => {},
  resetCloudCultivation: async () => {},
});

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [playerData, setPlayerData] = useState<PlayerDoc | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Derive realm info dynamically
  const spiritualPower = playerData?.cultivation?.totalSpiritualPower ?? 0;
  const realmInfo = calculateRealm(spiritualPower);

  // Expose Official window.__XIAOXUE_MOTHER_PROVIDER__ for DLC Sub-systems per V1.4 Specification
  useEffect(() => {
    const currentUid = user?.uid || null;

    const dataServiceMethods = {
      getDlcData: async (dlcId: string) => {
        const uid = user?.uid;
        if (!uid) throw new Error('Not authenticated');
        const snap = await getDoc(doc(db, 'users', uid, 'DLC', dlcId));
        return snap.exists() ? snap.data() : null;
      },
      setDlcData: async (dlcId: string, data: any, merge = true) => {
        const uid = user?.uid;
        if (!uid) throw new Error('Not authenticated');
        await setDoc(doc(db, 'users', uid, 'DLC', dlcId), data, { merge });
      },
      updateDlcData: async (dlcId: string, data: any) => {
        const uid = user?.uid;
        if (!uid) throw new Error('Not authenticated');
        await setDoc(doc(db, 'users', uid, 'DLC', dlcId), data, { merge: true });
      },
      getDlcDocPath: (uid: string, dlcId: string) => `users/${uid}/DLC/${dlcId}`,
      getDlcDocRef: (uid: string, dlcId: string) => doc(db, 'users', uid, 'DLC', dlcId),
      readUserProfile: async (targetUid?: string) => {
        const uidToUse = targetUid || user?.uid;
        if (!uidToUse) return null;
        const snap = await getDoc(doc(db, 'users', uidToUse));
        return snap.exists() ? snap.data() : null;
      },
    };

    (window as any).__XIAOXUE_MOTHER_PROVIDER__ = {
      version: '1.4.0',
      app,
      auth,
      firestore: db,
      db, // Alias for firestore
      user,
      uid: currentUid,
      getCurrentUser: () => user,
      getCurrentUid: () => currentUid,
      getUserProfile: dataServiceMethods.readUserProfile,
      getDlcDocPath: dataServiceMethods.getDlcDocPath,
      onAuthStateChanged: (callback: (u: FirebaseUser | null) => void) => onAuthStateChanged(auth, callback),
      onAuthStateChange: (callback: (uid: string | null, user: FirebaseUser | null) => void) =>
        onAuthStateChanged(auth, (u) => callback(u?.uid || null, u)),
      database: dataServiceMethods,
      dataService: dataServiceMethods, // Alias for database
    };
  }, [user]);

  useEffect(() => {
    let unsubscribeFirestore: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);

      if (currentUser) {
        try {
          await ensurePlayerRecord(currentUser);
          unsubscribeFirestore = subscribeToPlayer(
            currentUser.uid,
            (data) => {
              setPlayerData(data);
              setIsLoading(false);
            },
            (err) => {
              console.error('Player subscribe error:', err);
              setIsLoading(false);
            }
          );
        } catch (error) {
          console.error('Failed to init player record:', error);
          setIsLoading(false);
        }
      } else {
        setPlayerData(null);
        if (unsubscribeFirestore) {
          unsubscribeFirestore();
          unsubscribeFirestore = null;
        }
        setIsLoading(false);
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeFirestore) unsubscribeFirestore();
    };
  }, []);

  const loginWithGoogle = async () => {
    try {
      await signInWithGoogle();
    } catch (error) {
      console.error('Login error:', error);
      throw error;
    }
  };

  const logout = async () => {
    try {
      await logOut();
    } catch (error) {
      console.error('Logout error:', error);
      throw error;
    }
  };

  const gainSpiritualPower = async (
    exp: number,
    dlcId?: string,
    dlcPayload?: { achievement?: string; message?: string }
  ) => {
    if (user?.uid) {
      await addSpiritualPower(user.uid, exp, dlcId, dlcPayload);
    }
  };

  const resetCloudCultivation = async () => {
    if (user?.uid) {
      const initialRealm = calculateRealm(0);
      const playerRef = doc(db, 'users', user.uid);
      await setDoc(
        playerRef,
        {
          cultivation: {
            totalSpiritualPower: 0,
            currentRealm: initialRealm.realmName,
            currentStage: initialRealm.stageName,
          },
        },
        { merge: true }
      );
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        playerData,
        realmInfo,
        isLoading,
        loginWithGoogle,
        logout,
        gainSpiritualPower,
        resetCloudCultivation,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);

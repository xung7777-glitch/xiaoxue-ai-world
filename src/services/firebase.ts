import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  User as FirebaseUser,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  onSnapshot,
  getDocFromServer,
  collection,
  getDocs,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { calculateRealm } from '../utils/cultivationLevels';

// 1. Initialize Firebase App & Services
export const app = initializeApp(firebaseConfig);

// CRITICAL: The app will break without passing firestoreDatabaseId!
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// 2. Strict Error Handling conforming to FirestoreErrorInfo standard
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// 3. Test Connection
export async function testFirestoreConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore offline / check configuration');
    }
  }
}
testFirestoreConnection().catch(() => {});

// 4. Unified User Database Structure V1.0 (16 Profile Fields in snake_case)
export interface PlayerProfile {
  uid: string;
  display_name: string;
  username: string;
  nickname: string;
  email: string;
  email_verified: boolean;
  photo_url: string;
  phone_number: string;
  phone_number_verified: boolean;
  auth_provider: string;
  created_at?: any;
  updated_at?: any;
  last_login_at?: any;
  preferred_language: string;
  timezone: string;
  account_status: string;
}

export interface FiveElementsData {
  metal: number;
  wood: number;
  water: number;
  fire: number;
  earth: number;
}

export interface PlayerCultivation {
  totalSpiritualPower: number; // 0 ~ 45,000
  currentRealm: string;        // e.g. "練氣期"
  currentStage: string;        // e.g. "初期"
  five_elements?: FiveElementsData;
}

export interface DlcProgressRecord {
  total_exp?: number;
  dlc_name?: string;
  five_elements?: FiveElementsData;
  history?: any[];
  [key: string]: any; // Allow arbitrary custom DLC fields and nested structures
}

export interface PlayerDoc {
  profile: PlayerProfile;
  cultivation: PlayerCultivation;
  dlc_data?: Record<string, DlcProgressRecord>;
}

// 5. Google Authentication
export async function signInWithGoogle(): Promise<FirebaseUser | null> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const user = result.user;
    if (user) {
      await ensurePlayerRecord(user);
    }
    return user;
  } catch (error) {
    console.error('Google Sign-In failed:', error);
    throw error;
  }
}

export async function logOut(): Promise<void> {
  try {
    await signOut(auth);
  } catch (error) {
    console.error('Sign out failed:', error);
    throw error;
  }
}

// Zodiac Map definition adhering to V1.4 Spec
const ZODIAC_MAP: Record<string, { exp: number; title: string }> = {
  dlc_luck: { exp: 0, title: '子鼠推天' },
  dlc_spellbook: { exp: 2, title: '丑牛耕卷' },
  dlc_pond: { exp: 3, title: '寅虎藏禪' },
  dlc_forest: { exp: 4, title: '卯兔采芝' },
  dlc_meditate: { exp: 5, title: '辰龍吐納' },
  dlc_fish: { exp: 6, title: '巳蛇戲淵' },
  dlc_merge: { exp: 7, title: '午馬躍遷' },
  dlc_tank: { exp: 8, title: '未羊御陣' },
  dlc_drop: { exp: 9, title: '申猴破陣' },
  dlc_sudoku: { exp: 10, title: '酉雞推演' },
  dlc_ruins: { exp: 11, title: '戌狗尋秘' },
  dlc_survival: { exp: 12, title: '亥豬鎮疆' },
};

// 6. Ensure Player Document & Subcollection DLC Records Exist in Firestore with Unified V1.0 16-field profile
export async function ensurePlayerRecord(user: FirebaseUser): Promise<PlayerDoc> {
  const path = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  try {
    const snap = await getDoc(userRef);
    const initialRealm = calculateRealm(0);
    const defaultFiveElements: FiveElementsData = {
      metal: 35,
      wood: 20,
      water: 15,
      fire: 80,
      earth: 30,
    };

    const baseEmail = user.email || '';
    const defaultUsername = baseEmail ? baseEmail.split('@')[0] : `user_${user.uid.substring(0, 6)}`;

    if (snap.exists()) {
      const existing = snap.data() as PlayerDoc;
      const existingProfile = existing.profile || {};

      const profileData: PlayerProfile = {
        uid: user.uid,
        display_name: user.displayName || (existingProfile as any).display_name || (existingProfile as any).displayName || '修仙道友',
        username: (existingProfile as any).username || defaultUsername,
        nickname: (existingProfile as any).nickname || user.displayName || '修仙道友',
        email: baseEmail || (existingProfile as any).email || '',
        email_verified: user.emailVerified ?? (existingProfile as any).email_verified ?? false,
        photo_url: user.photoURL || (existingProfile as any).photo_url || (existingProfile as any).photoURL || '',
        phone_number: user.phoneNumber || (existingProfile as any).phone_number || '',
        phone_number_verified: user.phoneNumber ? true : ((existingProfile as any).phone_number_verified ?? false),
        auth_provider: user.providerData?.[0]?.providerId || (existingProfile as any).auth_provider || 'google.com',
        created_at: (existingProfile as any).created_at || serverTimestamp(),
        updated_at: serverTimestamp(),
        last_login_at: serverTimestamp(),
        preferred_language: (existingProfile as any).preferred_language || 'zh-TW',
        timezone: (existingProfile as any).timezone || 'Asia/Taipei',
        account_status: (existingProfile as any).account_status || 'active',
      };

      const updates: any = {
        profile: profileData,
      };

      if (!existing.cultivation || existing.cultivation.totalSpiritualPower === undefined || !existing.cultivation.five_elements) {
        updates.cultivation = {
          totalSpiritualPower: existing.cultivation?.totalSpiritualPower ?? 0,
          currentRealm: existing.cultivation?.currentRealm || initialRealm.realmName,
          currentStage: existing.cultivation?.currentStage || initialRealm.stageName,
          five_elements: existing.cultivation?.five_elements || defaultFiveElements,
        };
      }

      await setDoc(userRef, updates, { merge: true });

      // Ensure each DLC document in subcollection users/{UID}/DLC/{dlc_id} exists
      const dlcDataRecord: Record<string, DlcProgressRecord> = {};
      let sumDlcExp = 0;
      for (const [k, info] of Object.entries(ZODIAC_MAP)) {
        const dlcDocRef = doc(db, 'users', user.uid, 'DLC', k);
        const dlcSnap = await getDoc(dlcDocRef);
        if (!dlcSnap.exists()) {
          const newDlcRecord: DlcProgressRecord = {
            total_exp: info.exp,
            dlc_name: info.title,
            five_elements: defaultFiveElements,
            history: [],
          };
          await setDoc(dlcDocRef, newDlcRecord);
          dlcDataRecord[k] = newDlcRecord;
          sumDlcExp += info.exp;
        } else {
          const dData = dlcSnap.data() as DlcProgressRecord;
          dlcDataRecord[k] = dData;
          sumDlcExp += Number(dData.total_exp ?? dData.totalEXP ?? info.exp) || 0;
        }
      }

      const currentPower = existing.cultivation?.totalSpiritualPower ?? 0;
      const finalPower = Math.max(currentPower, sumDlcExp);
      const newRealm = calculateRealm(finalPower);

      const playerUpdates: any = {
        profile: profileData,
        cultivation: {
          totalSpiritualPower: finalPower,
          currentRealm: existing.cultivation?.currentRealm || newRealm.realmName,
          currentStage: existing.cultivation?.currentStage || newRealm.stageName,
          five_elements: existing.cultivation?.five_elements || defaultFiveElements,
        },
      };

      await setDoc(userRef, playerUpdates, { merge: true });

      return {
        ...existing,
        ...playerUpdates,
        dlc_data: dlcDataRecord,
      };
    } else {
      // Create initial user document with V1.0 16-field profile
      const profileData: PlayerProfile = {
        uid: user.uid,
        display_name: user.displayName || '修仙道友',
        username: defaultUsername,
        nickname: user.displayName || '修仙道友',
        email: baseEmail,
        email_verified: user.emailVerified ?? false,
        photo_url: user.photoURL || '',
        phone_number: user.phoneNumber || '',
        phone_number_verified: false,
        auth_provider: user.providerData?.[0]?.providerId || 'google.com',
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
        last_login_at: serverTimestamp(),
        preferred_language: 'zh-TW',
        timezone: 'Asia/Taipei',
        account_status: 'active',
      };

      const newPlayer: PlayerDoc = {
        profile: profileData,
        cultivation: {
          totalSpiritualPower: 0,
          currentRealm: initialRealm.realmName,
          currentStage: initialRealm.stageName,
          five_elements: defaultFiveElements,
        },
      };

      await setDoc(userRef, newPlayer);

      // Create initial documents in subcollection users/{UID}/DLC/{dlc_id}
      const dlcDataRecord: Record<string, DlcProgressRecord> = {};
      let initialSumExp = 0;
      for (const [k, info] of Object.entries(ZODIAC_MAP)) {
        const dlcDocRef = doc(db, 'users', user.uid, 'DLC', k);
        const newDlcRecord: DlcProgressRecord = {
          total_exp: info.exp,
          dlc_name: info.title,
          five_elements: defaultFiveElements,
          history: [],
        };
        await setDoc(dlcDocRef, newDlcRecord);
        dlcDataRecord[k] = newDlcRecord;
        initialSumExp += info.exp;
      }

      const initialRealmCalculated = calculateRealm(initialSumExp);
      const updatedNewPlayer: PlayerDoc = {
        ...newPlayer,
        cultivation: {
          ...newPlayer.cultivation,
          totalSpiritualPower: initialSumExp,
          currentRealm: initialRealmCalculated.realmName,
          currentStage: initialRealmCalculated.stageName,
        },
      };
      await setDoc(userRef, updatedNewPlayer, { merge: true });

      return {
        ...updatedNewPlayer,
        dlc_data: dlcDataRecord,
      };
    }
  } catch (error) {
    const errStr = error instanceof Error ? error.message : String(error);
    if (errStr.includes('offline') || errStr.includes('network-request-failed') || errStr.includes('Failed to get document')) {
      console.warn('Firestore offline fallback activated for user record');
      const initialRealm = calculateRealm(0);
      const defaultFiveElements: FiveElementsData = {
        metal: 35,
        wood: 20,
        water: 15,
        fire: 80,
        earth: 30,
      };
      const fallbackDlcData: Record<string, DlcProgressRecord> = {};
      for (const [k, info] of Object.entries(ZODIAC_MAP)) {
        fallbackDlcData[k] = {
          total_exp: info.exp,
          dlc_name: info.title,
          five_elements: defaultFiveElements,
          history: [],
        };
      }
      return {
        profile: {
          uid: user.uid,
          display_name: user.displayName || '修仙道友 (離線模式)',
          username: user.email ? user.email.split('@')[0] : `user_${user.uid.substring(0, 6)}`,
          nickname: user.displayName || '修仙道友 (離線模式)',
          email: user.email || '',
          email_verified: user.emailVerified ?? false,
          photo_url: user.photoURL || '',
          phone_number: '',
          phone_number_verified: false,
          auth_provider: user.providerData?.[0]?.providerId || 'google.com',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          last_login_at: new Date().toISOString(),
          preferred_language: 'zh-TW',
          timezone: 'Asia/Taipei',
          account_status: 'active',
        },
        cultivation: {
          totalSpiritualPower: 0,
          currentRealm: initialRealm.realmName,
          currentStage: initialRealm.stageName,
          five_elements: defaultFiveElements,
        },
        dlc_data: fallbackDlcData,
      };
    }
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

// 7. Subscribe to Player Data & Subcollection DLCs (V1.4 Spec)
export function subscribeToPlayer(
  uid: string,
  onUpdate: (data: PlayerDoc | null) => void,
  onError?: (err: any) => void
) {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  const dlcColRef = collection(db, 'users', uid, 'DLC');

  let currentUserData: Partial<PlayerDoc> | null = null;
  let currentDlcData: Record<string, DlcProgressRecord> = {};

  const emitUpdate = () => {
    if (currentUserData) {
      onUpdate({
        ...currentUserData,
        dlc_data: currentDlcData,
      } as PlayerDoc);
    } else {
      onUpdate(null);
    }
  };

  const unsubUser = onSnapshot(
    userRef,
    (snapshot) => {
      if (snapshot.exists()) {
        currentUserData = snapshot.data() as PlayerDoc;
        emitUpdate();
      } else {
        currentUserData = null;
        onUpdate(null);
      }
    },
    (error) => {
      const errStr = error instanceof Error ? error.message : String(error);
      if (!errStr.includes('offline') && !errStr.includes('network-request-failed')) {
        handleFirestoreError(error, OperationType.GET, userPath);
      }
      if (onError) onError(error);
    }
  );

  const unsubDlc = onSnapshot(
    dlcColRef,
    (snapshot) => {
      const dlcMap: Record<string, DlcProgressRecord> = {};
      snapshot.forEach((docSnap) => {
        dlcMap[docSnap.id] = docSnap.data() as DlcProgressRecord;
      });
      currentDlcData = dlcMap;
      emitUpdate();
    },
    (error) => {
      console.warn('DLC subcollection subscription warning:', error);
    }
  );

  return () => {
    unsubUser();
    unsubDlc();
  };
}

// 8. Add Spiritual Power from DLC or Chamber Meditation (V1.4 Spec)
export async function addSpiritualPower(
  uid: string,
  expDelta: number,
  dlcId?: string,
  dlcPayload?: { achievement?: string; message?: string }
) {
  const path = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) return;

    const data = snap.data() as PlayerDoc;
    const currentPower = data.cultivation?.totalSpiritualPower || 0;
    const newPower = Math.min(45000, currentPower + Math.max(0, expDelta));
    const newRealm = calculateRealm(newPower);

    const updates: any = {
      'cultivation.totalSpiritualPower': newPower,
      'cultivation.currentRealm': newRealm.realmName,
      'cultivation.currentStage': newRealm.stageName,
      'profile.updated_at': serverTimestamp(),
      'profile.last_login_at': serverTimestamp(),
    };

    await setDoc(userRef, updates, { merge: true });

    if (dlcId) {
      const dlcDocRef = doc(db, 'users', uid, 'DLC', dlcId);
      const dlcSnap = await getDoc(dlcDocRef);
      const existingDlc = dlcSnap.exists() ? (dlcSnap.data() as DlcProgressRecord) : { total_exp: 0, dlc_name: '歷練中', history: [] };
      const currentExp = existingDlc.total_exp ?? 0;
      
      const dlcUpdates: any = {
        total_exp: currentExp + expDelta,
      };
      if (dlcPayload?.achievement) {
        dlcUpdates.dlc_name = dlcPayload.achievement;
      }
      await setDoc(dlcDocRef, dlcUpdates, { merge: true });
    }
  } catch (error) {
    const errStr = error instanceof Error ? error.message : String(error);
    if (errStr.includes('offline') || errStr.includes('network-request-failed')) {
      console.warn('Firestore offline: spiritual power update cached locally');
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

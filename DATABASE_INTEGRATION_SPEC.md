# Xiaoxue AI World - DATABASE_INTEGRATION_SPEC.md
版本：V1.0
建立日期：2026-12-07
用途：Xiaoxue AI World 母世界與 DLC 子世界整合技術說明書

---

## 第一部分：目前實際架構

本部分記錄目前專案（Xiaoxue AI World 母世界）實際存在的程式碼、Firebase 設定、Firestore 資料結構與資料存取方式。

### A. Firebase 設定
- **Firebase Project ID**：取自 `firebase-applet-config.json`（專案實例識別符號）。
- **初始化檔案位置**：`src/services/firebase.ts` 與 `firebase-applet-config.json`。
- **App 初始化方式**：
  ```ts
  import { initializeApp } from 'firebase/app';
  import firebaseConfig from '../../firebase-applet-config.json';
  export const app = initializeApp(firebaseConfig);
  ```
- **Authentication 初始化方式**：
  ```ts
  import { getAuth, GoogleAuthProvider } from 'firebase/auth';
  export const auth = getAuth(app);
  export const googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });
  ```
- **Firestore 初始化方式**：
  ```ts
  import { getFirestore } from 'firebase/firestore';
  export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  ```
- **初始化次數**：全域僅初始化一次 (`app`、`db`、`auth`)。
- **整合模式來源**：母世界透過 `AuthContext` 統一管理認證狀態，並在 `window.__XIAOXUE_MOTHER_PROVIDER__` 全域掛載正式服務。

---

### B. Firestore 結構
目前實際使用的主路徑與集合結構：
- **Collection**：`users`
- **Document**：`{UID}` (Firebase Auth UID)
- **Subcollection**：`DLC`
- **DLC Document**：`users/{UID}/DLC/{dlc_id}`（包含 12 個生肖 DLC 節點：`dlc_luck`, `dlc_spellbook`, `dlc_pond`, `dlc_forest`, `dlc_meditate`, `dlc_fish`, `dlc_merge`, `dlc_tank`, `dlc_drop`, `dlc_sudoku`, `dlc_ruins`, `dlc_survival`）。

#### `users/{UID}` 文件內部欄位規格（V1.0 統一格式）：
1. **`profile` (Map - 16個欄位，皆為 snake_case)**：
   - `uid`: String
   - `display_name`: String
   - `username`: String
   - `nickname`: String
   - `email`: String
   - `email_verified`: Boolean
   - `photo_url`: String
   - `phone_number`: String
   - `phone_number_verified`: Boolean
   - `auth_provider`: String
   - `created_at`: Timestamp (serverTimestamp)
   - `updated_at`: Timestamp (serverTimestamp)
   - `last_login_at`: Timestamp (serverTimestamp)
   - `preferred_language`: String (預設 "zh-TW")
   - `timezone`: String (預設 "Asia/Taipei")
   - `account_status`: String (預設 "active")

2. **`cultivation` (Map)**：
   - `totalSpiritualPower`: Number (0 ~ 45000)
   - `currentRealm`: String (例如 "練氣期")
   - `currentStage`: String (例如 "初期")
   - `five_elements`: Map (`metal`, `wood`, `water`, `fire`, `earth`)

3. **`users/{UID}/DLC/{dlc_id}` 文件結構（以 `dlc_luck` 等為例）**：
   - `total_exp`: Number (預設 0 或 1~12)
   - `dlc_name`: String (例如 "子鼠推天")
   - `five_elements`: Map (`metal`, `wood`, `water`, `fire`, `earth`)
   - `history`: Array
   - 支援擴充自訂欄位 (`[key: string]: any`)。

---

### C. 資料庫呼叫方式 (`src/services/firebase.ts`)
1. **`ensurePlayerRecord(user)`**：
   - 檢查並建立 `users/{UID}` 與 12 個 `users/{UID}/DLC/{dlc_id}` 文件。
2. **`subscribeToPlayer(uid, onUpdate, onError)`**：
   - 同時對 `users/{UID}` 與 `users/{UID}/DLC` 子集合進行 `onSnapshot` 即時訂閱。
3. **`addSpiritualPower(uid, expDelta, dlcId, dlcPayload)`**：
   - 更新 `users/{UID}` 的 `cultivation` 總靈力，並寫入對應的 `users/{UID}/DLC/{dlcId}`。

---

### D. Firebase Provider (`src/contexts/AuthContext.tsx`)
母世界在 `AuthProvider` 中建立並掛載 `window.__XIAOXUE_MOTHER_PROVIDER__`：
```ts
(window as any).__XIAOXUE_MOTHER_PROVIDER__ = {
  version: '1.4.0',
  app,
  auth,
  firestore: db,
  db,
  user,
  uid: currentUid,
  getCurrentUser: () => user,
  getCurrentUid: () => currentUid,
  getUserProfile: dataServiceMethods.readUserProfile,
  getDlcDocPath: dataServiceMethods.getDlcDocPath,
  getDlcDocRef: dataServiceMethods.getDlcDocRef,
  onAuthStateChanged: (callback) => onAuthStateChanged(auth, callback),
  onAuthStateChange: (callback) => onAuthStateChanged(auth, (u) => callback(u?.uid || null, u)),
  database: dataServiceMethods,
  dataService: dataServiceMethods,
};
```

---

### E. 資料庫安全規則 (`firestore.rules`)
```rules
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if false;
    }

    function isSignedIn() {
      return request.auth != null;
    }

    function isOwner(userId) {
      return isSignedIn() && request.auth.uid == userId;
    }

    match /users/{userId} {
      allow read, write: if isOwner(userId);
      
      match /DLC/{dlcId} {
        allow read, write: if isOwner(userId);
      }
    }

    match /players/{userId} {
      allow read, write: if isOwner(userId);
    }

    match /test/{docId} {
      allow read: if true;
    }
  }
}
```

---

### F. 建置與部署
- **建置工具**：Vite (`vite.config.ts`)。
- **資源路徑**：使用相對路徑 (`./`, `../../`) 與 URL 靜態資源。
- **DLC 沙盒載入**：透過 `DlcRunnerModal` 以 `iframe` 載入 `public/dlc/{dlc_id}/index.html`。

---

## 第二部分：母世界整合相容性評估

| 評估項目 | 狀態 | 說明與檢視結果 |
|---|---|---|
| **1. 統一 Firestore 資料路徑 (`users/{UID}/DLC/{DLC_ID}`)** | **符合** | 母世界已全面建立與維護 `users/{UID}/DLC/{dlc_id}` 子集合架構。 |
| **2. 資料結構一致性 (Standalone 與 Integrated 同步)** | **符合** | 欄位命名與路徑在兩種模式下保持一致。 |
| **3. Firebase 服務來源切換 (Integrated 模式注入)** | **符合** | 母世界透過 `window.__XIAOXUE_MOTHER_PROVIDER__` 提供正式實例，不重複初始化。 |
| **4. 模式設定檔 (`config/mode.json`)** | **符合** | 規範 DLC 讀取自身 `config/mode.json` 決定運行模式。 |
| **5. 認證狀態監聽與登出同步** | **符合** | 支援 `onAuthStateChanged` 與 `onAuthStateChange(uid, user)`，登出時正確回傳 null。 |
| **6. 安全性規則 (`firestore.rules`)** | **符合** | 嚴格限制 `users/{userId}` 及其 `DLC/{dlcId}` 子集合僅限擁有者（Owner）讀寫。 |

---
*本文件為 Xiaoxue AI World 正式資料庫與母世界整合技術說明書。*

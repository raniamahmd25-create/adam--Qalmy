import { initializeApp, deleteApp, onLog, setLogLevel as setAppLogLevel } from "firebase/app";
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut
} from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  setLogLevel as setFirestoreLogLevel,
  doc,
  getDocFromServer,
  setDoc,
  updateDoc,
  getDoc,
  getDocs,
  deleteDoc,
  collection,
  onSnapshot,
  query,
  where,
  increment
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";
import { renderPdfPageForCloudUpload } from "./fileProcessor.js";
const CUSTOM_FIREBASE_CONFIG_KEY = "qalami_firebase_custom_config";
const TAB_SYNC_CHANNEL_NAME = "qalami_sync_v1";
const TAB_SYNC_STORAGE_KEY = "qalami_tab_sync_ping_v1";
const tabSyncId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
let tabSyncChannel = null;
function getTabSyncChannel() {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (!tabSyncChannel) {
    try {
      tabSyncChannel = new BroadcastChannel(TAB_SYNC_CHANNEL_NAME);
    } catch {
      tabSyncChannel = null;
    }
  }
  return tabSyncChannel;
}
function broadcastTabSync(type, detail = {}) {
  if (typeof window === "undefined" || !type) return;
  const payload = { sourceTabId: tabSyncId, type, detail, ts: Date.now() };
  try {
    const ch = getTabSyncChannel();
    if (ch) ch.postMessage(payload);
  } catch {
  }
  try {
    window.localStorage.setItem(TAB_SYNC_STORAGE_KEY, JSON.stringify(payload));
  } catch {
  }
}
function subscribeTabSync(handler) {
  if (typeof window === "undefined" || typeof handler !== "function") return () => {};
  let lastHandledKey = "";
  const dispatchPayload = (payload) => {
    if (!payload || payload.sourceTabId === tabSyncId || !payload.type) return;
    const dedupKey = `${payload.sourceTabId}:${payload.type}:${payload.ts}:${payload.detail?.id || ""}`;
    if (dedupKey === lastHandledKey) return;
    lastHandledKey = dedupKey;
    try {
      handler(payload.type, payload.detail || {});
    } catch {
    }
  };
  const ch = getTabSyncChannel();
  const onMsg = (ev) => dispatchPayload(ev?.data);
  if (ch) {
    ch.addEventListener("message", onMsg);
  }
  const onStorage = (ev) => {
    if (ev.key !== TAB_SYNC_STORAGE_KEY || !ev.newValue) return;
    try {
      dispatchPayload(JSON.parse(ev.newValue));
    } catch {
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    if (ch) ch.removeEventListener("message", onMsg);
    window.removeEventListener("storage", onStorage);
  };
}
const firebaseConfigListeners = [];
function notifyFirebaseConfigListeners() {
  firebaseConfigListeners.forEach((fn) => {
    try {
      fn();
    } catch {
    }
  });
}
function subscribeFirebaseConfig(listener) {
  firebaseConfigListeners.push(listener);
  return () => {
    const idx = firebaseConfigListeners.indexOf(listener);
    if (idx >= 0) firebaseConfigListeners.splice(idx, 1);
  };
}
function getFirebaseSettings() {
  const base = {
    projectId: firebaseConfig.projectId || "",
    appId: firebaseConfig.appId || "",
    apiKey: firebaseConfig.apiKey || "",
    authDomain: firebaseConfig.authDomain || "",
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || "(default)",
    storageBucket: firebaseConfig.storageBucket || "",
    messagingSenderId: firebaseConfig.messagingSenderId || "",
    isCustom: false
  };
  if (typeof window === "undefined") return base;
  try {
    const raw = localStorage.getItem(CUSTOM_FIREBASE_CONFIG_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.apiKey === "string" && parsed.apiKey.trim() && typeof parsed.projectId === "string" && parsed.projectId.trim()) {
      return {
        projectId: parsed.projectId.trim(),
        appId: (parsed.appId || "").trim(),
        apiKey: parsed.apiKey.trim(),
        authDomain: (parsed.authDomain || `${parsed.projectId.trim()}.firebaseapp.com`).trim(),
        firestoreDatabaseId: (parsed.firestoreDatabaseId || "(default)").trim() || "(default)",
        storageBucket: (parsed.storageBucket || `${parsed.projectId.trim()}.firebasestorage.app`).trim(),
        messagingSenderId: (parsed.messagingSenderId || "").trim(),
        isCustom: true
      };
    }
  } catch {
  }
  return base;
}
function isFirebaseConfigured() {
  const cfg = getFirebaseSettings();
  return Boolean(cfg.apiKey && cfg.projectId);
}
const activeSettings = getFirebaseSettings();
const app = initializeApp({
  apiKey: activeSettings.apiKey,
  authDomain: activeSettings.authDomain,
  projectId: activeSettings.projectId,
  storageBucket: activeSettings.storageBucket,
  messagingSenderId: activeSettings.messagingSenderId,
  appId: activeSettings.appId
});
try {
  setAppLogLevel("error");
  setFirestoreLogLevel("error");
} catch {
}
function initFirestoreWithLongPolling(targetApp, databaseId) {
  const cleanDbId = databaseId && databaseId !== "(default)" ? databaseId : void 0;
  try {
    return cleanDbId ? initializeFirestore(targetApp, { experimentalForceLongPolling: true }, cleanDbId) : initializeFirestore(targetApp, { experimentalForceLongPolling: true });
  } catch {
    return cleanDbId ? getFirestore(targetApp, cleanDbId) : getFirestore(targetApp);
  }
}
const db = initFirestoreWithLongPolling(app, activeSettings.firestoreDatabaseId);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });
async function testConnection() {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
    return false;
  }
}
testConnection();
function parseFirebaseConfigSnippet(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const extractField = (key) => {
    const regex = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`, "i");
    const match = trimmed.match(regex);
    return match?.[1]?.trim() || "";
  };
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object") {
      return {
        projectId: String(parsed.projectId || "").trim(),
        apiKey: String(parsed.apiKey || "").trim(),
        authDomain: String(parsed.authDomain || "").trim(),
        appId: String(parsed.appId || "").trim(),
        firestoreDatabaseId: String(parsed.firestoreDatabaseId || "(default)").trim() || "(default)",
        storageBucket: String(parsed.storageBucket || "").trim(),
        messagingSenderId: String(parsed.messagingSenderId || "").trim()
      };
    }
  } catch {
  }
  const projectId = extractField("projectId");
  const apiKey = extractField("apiKey");
  if (!projectId && !apiKey) return null;
  return {
    projectId,
    apiKey,
    authDomain: extractField("authDomain"),
    appId: extractField("appId"),
    firestoreDatabaseId: extractField("firestoreDatabaseId") || "(default)",
    storageBucket: extractField("storageBucket"),
    messagingSenderId: extractField("messagingSenderId")
  };
}
async function testFirebaseConnection(candidate) {
  const startedAt = Date.now();
  const current = getFirebaseSettings();
  const target = {
    ...current,
    ...candidate,
    projectId: (candidate?.projectId ?? current.projectId).trim(),
    apiKey: (candidate?.apiKey ?? current.apiKey).trim(),
    authDomain: (candidate?.authDomain ?? current.authDomain).trim(),
    appId: (candidate?.appId ?? current.appId).trim(),
    firestoreDatabaseId: (candidate?.firestoreDatabaseId ?? current.firestoreDatabaseId).trim() || "(default)",
    storageBucket: (candidate?.storageBucket ?? current.storageBucket).trim(),
    messagingSenderId: (candidate?.messagingSenderId ?? current.messagingSenderId).trim()
  };
  if (!target.projectId) {
    return { success: false, message: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0645\u0639\u0631\u0651\u0641 \u0627\u0644\u0645\u0634\u0631\u0648\u0639 (Project ID)" };
  }
  if (!target.apiKey) {
    return { success: false, message: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0645\u0641\u062A\u0627\u062D \u0627\u0644\u0648\u0627\u062C\u0647\u0629 (API Key)" };
  }
  const sameAsActive = target.projectId === current.projectId && target.apiKey === current.apiKey && target.firestoreDatabaseId === current.firestoreDatabaseId;
  if (sameAsActive) {
    try {
      await getDocFromServer(doc(db, "test", "connection"));
      return {
        success: true,
        latencyMs: Date.now() - startedAt,
        message: `\u062A\u0645 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u062E\u0627\u062F\u0645 Firebase (${target.projectId}) \u0628\u0646\u062C\u0627\u062D! \u2705`
      };
    } catch (err) {
      const msg = String(err?.message || "");
      if (msg.includes("permission") || msg.includes("PERMISSION_DENIED")) {
        return {
          success: true,
          latencyMs: Date.now() - startedAt,
          message: `\u0627\u0644\u062E\u0627\u062F\u0645 \u0645\u062A\u0635\u0644 \u0648\u0627\u0644\u0645\u0641\u0627\u062A\u064A\u062D \u0635\u0627\u0644\u062D\u0629 \u0644\u0645\u0634\u0631\u0648\u0639 (${target.projectId}) \u2705`
        };
      }
      return {
        success: false,
        message: "\u062A\u0639\u0630\u0631 \u0627\u0644\u0648\u0635\u0648\u0644 \u0625\u0644\u0649 \u062E\u0627\u062F\u0645 Firestore. \u062A\u0623\u0643\u062F \u0645\u0646 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u0627\u0644\u0625\u0646\u062A\u0631\u0646\u062A \u0648\u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u0645\u0634\u0631\u0648\u0639."
      };
    }
  }
  let tempApp = null;
  try {
    tempApp = initializeApp(
      {
        apiKey: target.apiKey,
        authDomain: target.authDomain || `${target.projectId}.firebaseapp.com`,
        projectId: target.projectId,
        storageBucket: target.storageBucket || `${target.projectId}.firebasestorage.app`,
        messagingSenderId: target.messagingSenderId,
        appId: target.appId
      },
      `firebase_probe_${Date.now()}`
    );
    const tempDb = initFirestoreWithLongPolling(tempApp, target.firestoreDatabaseId);
    await getDocFromServer(doc(tempDb, "test", "connection"));
    return {
      success: true,
      latencyMs: Date.now() - startedAt,
      message: `\u062A\u0645 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u0645\u0634\u0631\u0648\u0639 Firebase (${target.projectId}) \u0628\u0646\u062C\u0627\u062D! \u2705`
    };
  } catch (err) {
    const code = String(err?.code || "");
    const msg = String(err?.message || "");
    if (code.includes("permission-denied") || msg.includes("PERMISSION_DENIED")) {
      return {
        success: true,
        latencyMs: Date.now() - startedAt,
        message: `\u0627\u0644\u062E\u0627\u062F\u0645 \u0645\u062A\u0635\u0644 \u0628\u0645\u0634\u0631\u0648\u0639 (${target.projectId}) \u0628\u0646\u062C\u0627\u062D! \u2705`
      };
    }
    if (msg.includes("offline")) {
      return {
        success: false,
        message: "\u062A\u0639\u0630\u0631 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0628\u062E\u0627\u062F\u0645 \u0627\u0644\u0645\u0634\u0631\u0648\u0639 (\u0642\u062F \u064A\u0643\u0648\u0646 \u0645\u0639\u0631\u0651\u0641 \u0627\u0644\u0645\u0634\u0631\u0648\u0639 \u0623\u0648 \u0642\u0627\u0639\u062F\u0629 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u063A\u064A\u0631 \u0635\u062D\u064A\u062D \u0623\u0648 \u0627\u0644\u062C\u0647\u0627\u0632 \u063A\u064A\u0631 \u0645\u062A\u0635\u0644)."
      };
    }
    return {
      success: false,
      message: `\u062A\u0639\u0630\u0631 \u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0625\u0639\u062F\u0627\u062F\u0627\u062A Firebase: ${msg || "\u062E\u0637\u0623 \u063A\u064A\u0631 \u0645\u062A\u0648\u0642\u0639"}`
    };
  } finally {
    if (tempApp) {
      await deleteApp(tempApp).catch(() => {
      });
    }
  }
}
async function saveFirebaseSettings(settings) {
  const projectId = (settings.projectId || "").trim();
  const apiKey = (settings.apiKey || "").trim();
  const authDomain = (settings.authDomain || (projectId ? `${projectId}.firebaseapp.com` : "")).trim();
  const appId = (settings.appId || "").trim();
  const firestoreDatabaseId = (settings.firestoreDatabaseId || "(default)").trim() || "(default)";
  const storageBucket = (settings.storageBucket || (projectId ? `${projectId}.firebasestorage.app` : "")).trim();
  const messagingSenderId = (settings.messagingSenderId || "").trim();
  if (!projectId) {
    return { success: false, message: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0645\u0639\u0631\u0651\u0641 \u0645\u0634\u0631\u0648\u0639 Firebase (Project ID)" };
  }
  if (!apiKey) {
    return { success: false, message: "\u064A\u0631\u062C\u0649 \u0625\u062F\u062E\u0627\u0644 \u0645\u0641\u062A\u0627\u062D API Key \u0627\u0644\u062E\u0627\u0635 \u0628\u0640 Firebase" };
  }
  const matchesDefault = projectId === firebaseConfig.projectId && apiKey === firebaseConfig.apiKey && firestoreDatabaseId === (firebaseConfig.firestoreDatabaseId || "(default)");
  const previous = getFirebaseSettings();
  const changed = projectId !== previous.projectId || apiKey !== previous.apiKey || firestoreDatabaseId !== previous.firestoreDatabaseId || appId !== previous.appId;
  if (matchesDefault) {
    localStorage.removeItem(CUSTOM_FIREBASE_CONFIG_KEY);
  } else {
    localStorage.setItem(
      CUSTOM_FIREBASE_CONFIG_KEY,
      JSON.stringify({
        projectId,
        apiKey,
        authDomain,
        appId,
        firestoreDatabaseId,
        storageBucket,
        messagingSenderId
      })
    );
  }
  notifyFirebaseConfigListeners();
  clearFirestoreWritePause();
  return {
    success: true,
    needsReload: changed,
    message: changed ? "\u062A\u0645 \u062D\u0641\u0638 \u0625\u0639\u062F\u0627\u062F\u0627\u062A Firebase \u0627\u0644\u062C\u062F\u064A\u062F\u0629 \u0628\u0646\u062C\u0627\u062D! \u062C\u0627\u0631\u064A \u062A\u062D\u062F\u064A\u062B \u0627\u0644\u0627\u062A\u0635\u0627\u0644... \u{1F525}" : "\u062A\u0645 \u062A\u0623\u0643\u064A\u062F \u0648\u062D\u0641\u0638 \u0625\u0639\u062F\u0627\u062F\u0627\u062A Firebase \u0628\u0646\u062C\u0627\u062D! \u{1F525}"
  };
}
function resetFirebaseSettingsToDefault() {
  const hadCustom = typeof window !== "undefined" && Boolean(localStorage.getItem(CUSTOM_FIREBASE_CONFIG_KEY));
  if (typeof window !== "undefined") {
    localStorage.removeItem(CUSTOM_FIREBASE_CONFIG_KEY);
  }
  clearFirestoreWritePause();
  notifyFirebaseConfigListeners();
  return { needsReload: hadCustom };
}
var OperationType = /* @__PURE__ */ ((OperationType2) => {
  OperationType2["CREATE"] = "create";
  OperationType2["UPDATE"] = "update";
  OperationType2["DELETE"] = "delete";
  OperationType2["LIST"] = "list";
  OperationType2["GET"] = "get";
  OperationType2["WRITE"] = "write";
  return OperationType2;
})(OperationType || {});
function buildFirestoreErrorInfo(error, operationType, path) {
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email
      })) || []
    },
    operationType,
    path
  };
}
function handleFirestoreError(error, operationType, path) {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
function isBenignFirestoreFallbackError(error) {
  if (isQuotaExceededError(error) || isFirestoreWritePaused()) return true;
  const code = String(error?.code || "").toLowerCase();
  const msg = (error instanceof Error ? error.message : String(error || "")).toLowerCase();
  if (code.includes("permission") || msg.includes("permission") || code === "unauthenticated" || code === "failed-precondition") {
    return true;
  }
  return code === "unavailable" || code === "aborted" || code === "not-found" || code === "cancelled" || msg.includes("offline") || msg.includes("unavailable") || msg.includes("network") || msg.includes("failed to get document") || msg.includes("firestore-write-timeout");
}
function logFirestoreError(error, operationType, path) {
  if (isBenignFirestoreFallbackError(error)) {
    return;
  }
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.debug("Firestore Subscription Note: ", JSON.stringify(errInfo));
}
const FIRESTORE_WRITE_COOLDOWN_KEY = `qalami_fb_write_paused_until_${activeSettings.projectId}_${activeSettings.firestoreDatabaseId || "default"}`;
let firestoreWritePausedUntilMem = 0;
let hasLoggedQuotaPause = false;
function clearFirestoreWritePause() {
  firestoreWritePausedUntilMem = 0;
  hasLoggedQuotaPause = false;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(FIRESTORE_WRITE_COOLDOWN_KEY);
      window.localStorage.removeItem(FIRESTORE_WRITE_COOLDOWN_KEY);
    } catch {
    }
  }
}
function isQuotaExceededError(error) {
  if (!error || typeof error !== "object") {
    const str = String(error || "").toLowerCase();
    return str.includes("resource-exhausted") || str.includes("quota limit exceeded") || str.includes("quota exceeded");
  }
  const code = String(error.code || "").toLowerCase();
  const msg = String(error.message || error || "").toLowerCase();
  return code === "resource-exhausted" || code.includes("resource-exhausted") || msg.includes("resource-exhausted") || msg.includes("quota limit exceeded") || msg.includes("quota exceeded");
}
function isFirestoreWritePaused() {
  const now = Date.now();
  if (firestoreWritePausedUntilMem > now) return true;
  if (typeof window !== "undefined") {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      try {
        const raw = storage.getItem(FIRESTORE_WRITE_COOLDOWN_KEY);
        if (raw) {
          const parsed = Number(raw);
          if (Number.isFinite(parsed) && parsed > now) {
            firestoreWritePausedUntilMem = parsed;
            return true;
          }
          storage.removeItem(FIRESTORE_WRITE_COOLDOWN_KEY);
        }
      } catch {
      }
    }
  }
  return false;
}
const quotaAbortWaiters = /* @__PURE__ */ new Set();
function pauseFirestoreWritesForQuota(error) {
  const pauseMs = 4 * 60 * 60 * 1e3;
  const until = Date.now() + pauseMs;
  firestoreWritePausedUntilMem = until;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(FIRESTORE_WRITE_COOLDOWN_KEY, String(until));
      window.localStorage.setItem(FIRESTORE_WRITE_COOLDOWN_KEY, String(until));
    } catch {
    }
  }
  if (quotaAbortWaiters.size > 0) {
    const quotaErr = new Error("resource-exhausted: Quota limit exceeded");
    quotaErr.code = "resource-exhausted";
    for (const rejectWaiter of Array.from(quotaAbortWaiters)) {
      try {
        rejectWaiter(quotaErr);
      } catch {
      }
    }
    quotaAbortWaiters.clear();
  }
  if (!hasLoggedQuotaPause) {
    hasLoggedQuotaPause = true;
    void error;
  }
}
try {
  onLog(
    (entry) => {
      const msg = String(entry?.message || "");
      if (isQuotaExceededError(msg) || msg.toLowerCase().includes("free daily write units per project")) {
        pauseFirestoreWritesForQuota(msg);
      }
    },
    { level: "error" }
  );
} catch {
}
async function runFirestoreWrite(op) {
  if (isFirestoreWritePaused()) {
    const pausedErr = new Error("resource-exhausted: Firestore writes paused due to quota");
    pausedErr.code = "resource-exhausted";
    throw pausedErr;
  }
  let abortFn = null;
  let timer = null;
  const abortPromise = new Promise((_, reject) => {
    abortFn = reject;
    quotaAbortWaiters.add(reject);
    timer = setTimeout(() => {
      reject(new Error("firestore-write-timeout"));
    }, 8e3);
  });
  try {
    return await Promise.race([op(), abortPromise]);
  } finally {
    if (timer) clearTimeout(timer);
    if (abortFn) quotaAbortWaiters.delete(abortFn);
  }
}
const knownFirestoreDocs = /* @__PURE__ */ new Map();
const knownFirestoreVideos = /* @__PURE__ */ new Map();
const knownFirestoreQuizzes = /* @__PURE__ */ new Map();
const knownFirestorePosts = /* @__PURE__ */ new Map();
const knownFirestorePublishers = /* @__PURE__ */ new Map();
const knownFirestoreCommentIds = /* @__PURE__ */ new Set();
async function signInWithGoogle() {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    if (result.user) {
      await syncUserProfile(result.user);
    }
    return result.user;
  } catch (error) {
    console.error("Google Sign In Error:", error);
    throw error;
  }
}
async function signInWithEmail(email, pass) {
  const result = await signInWithEmailAndPassword(auth, email, pass);
  if (result.user) {
    await syncUserProfile(result.user);
  }
  return result.user;
}
function generateEmailAvatarDataUrl(seed, displayName) {
  const cleanSeed = (seed || displayName || "qalami").trim().toLowerCase();
  const cleanName = (displayName || seed || "Q").trim();
  const initial = Array.from(cleanName)[0]?.toUpperCase() || "Q";
  const palettes = [
    ["#f59e0b", "#ea580c"],
    ["#0ea5e9", "#4f46e5"],
    ["#10b981", "#0d9488"],
    ["#ec4899", "#e11d48"],
    ["#8b5cf6", "#6d28d9"],
    ["#06b6d4", "#2563eb"]
  ];
  let hash = 0;
  for (let i = 0; i < cleanSeed.length; i++) {
    hash = hash * 31 + cleanSeed.charCodeAt(i) >>> 0;
  }
  const [c1, c2] = palettes[hash % palettes.length];
  if (typeof document === "undefined") return "";
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 160;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    const grad = ctx.createLinearGradient(0, 0, 160, 160);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 160, 160);
    const radial = ctx.createRadialGradient(45, 38, 8, 80, 80, 110);
    radial.addColorStop(0, "rgba(255,255,255,0.28)");
    radial.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, 160, 160);
    ctx.fillStyle = "#ffffff";
    ctx.font = 'bold 74px "Cairo", "Segoe UI", Arial, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initial, 80, 86);
    const out = canvas.toDataURL("image/png");
    canvas.width = 0;
    canvas.height = 0;
    return out;
  } catch {
    return "";
  }
}
async function signUpWithEmail(email, pass, displayName, role = "student", grade = "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A", photoURL) {
  const result = await createUserWithEmailAndPassword(auth, email, pass);
  if (result.user) {
    const resolvedName = displayName.trim() || email.split("@")[0] || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632";
    const trimmedPhoto = (photoURL || "").trim();
    const resolvedPhoto = trimmedPhoto || generateEmailAvatarDataUrl(email.trim().toLowerCase(), resolvedName);
    await updateProfile(result.user, {
      displayName: resolvedName,
      ...resolvedPhoto && !resolvedPhoto.startsWith("data:") ? { photoURL: resolvedPhoto } : {}
    });
    await syncUserProfile(result.user, {
      name: resolvedName,
      role,
      grade,
      photoURL: resolvedPhoto
    });
  }
  return result.user;
}
async function logOut() {
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Sign out error:", error);
    throw error;
  }
}
async function pushUserToServerSyncEndpoint(user, profile, options) {
  if (!user || !profile || typeof fetch === "undefined") return false;
  try {
    const token = await user.getIdToken();
    const res = await fetch("/api/sync-user", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        displayName: profile.name,
        photoURL: profile.photoURL || "",
        role: profile.role || "student",
        grade: profile.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
        bio: profile.bio || "",
        avatarColor: profile.avatarColor || "from-amber-500 to-orange-600",
        updatedAt: typeof profile.updatedAt === "string" ? profile.updatedAt : "",
        force: Boolean(options?.force)
      })
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}
function parseRemotePublisher(d) {
  const followingKeys = Array.isArray(d?.followingKeys)
    ? d.followingKeys.filter((k) => typeof k === "string" && k.trim()).slice(0, 500)
    : [];
  return {
    id: String(d?.id || ""),
    name: String(d?.name || "\u0646\u0627\u0634\u0631"),
    role: ["student", "teacher", "parent"].includes(d?.role) ? d.role : "student",
    grade: String(d?.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A"),
    bio: String(d?.bio || ""),
    avatarColor: String(d?.avatarColor || "from-amber-500 to-orange-600"),
    photoURL: typeof d?.photoURL === "string" ? d.photoURL : "",
    subscribersCount: Math.max(0, Math.round(Number(d?.subscribersCount) || 0)),
    followingKeys,
    followingCount: Math.max(0, Math.round(Number(d?.followingCount) || followingKeys.length)),
    updatedAt: String(d?.updatedAt || "")
  };
}
function buildPublisherFingerprint(payload) {
  const following = Array.isArray(payload?.followingKeys) ? payload.followingKeys.join(",") : "";
  return [
    String(payload?.name || ""),
    String(payload?.role || ""),
    String(payload?.grade || ""),
    String(payload?.bio || ""),
    String(payload?.avatarColor || ""),
    String(payload?.photoURL || "").slice(0, 120),
    String(payload?.photoURL || "").length,
    following
  ].join("|");
}
async function savePublisherToFirestore(profile, options) {
  if (!auth.currentUser || isFirestoreWritePaused()) return false;
  const uid = auth.currentUser.uid;
  if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return false;
  if (profile?.id && profile.id !== uid) return false;
  const pubPath = `publishers/${uid}`;
  try {
    const pubRef = doc(db, "publishers", uid);
    let existingData = null;
    try {
      const snap = await getDoc(pubRef);
      if (snap.exists()) existingData = snap.data();
    } catch {
      existingData = null;
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const rawPhoto = profile?.photoURL !== void 0 ? profile.photoURL : existingData?.photoURL || "";
    const safePhoto = typeof rawPhoto === "string" && !rawPhoto.startsWith("blob:") && rawPhoto.length <= 99e4 ? rawPhoto : "";
    const incomingFollowing = Array.isArray(options?.followingKeys)
      ? options.followingKeys
      : Array.isArray(profile?.followingKeys)
      ? profile.followingKeys
      : Array.isArray(existingData?.followingKeys)
      ? existingData.followingKeys
      : void 0;
    const cleanFollowing = Array.isArray(incomingFollowing)
      ? Array.from(new Set(incomingFollowing.filter((k) => typeof k === "string" && k.trim()).map((k) => k.trim().slice(0, 128)))).slice(0, 500)
      : void 0;
    const existingSubscribers = Math.max(0, Math.round(Number(existingData?.subscribersCount) || 0));
    const incomingSubscribers = Math.max(0, Math.round(Number(options?.subscribersCount ?? profile?.subscribersCount ?? 0)));
    const resolvedSubscribersCount = options?.forceSubscribersCount
      ? incomingSubscribers
      : Math.max(existingSubscribers, incomingSubscribers);
    const payload = {
      id: uid,
      name: String(profile?.name || existingData?.name || auth.currentUser.displayName || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632").trim().slice(0, 100) || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632",
      role: ["student", "teacher", "parent"].includes(profile?.role || existingData?.role || "") ? (profile?.role || existingData?.role) : "student",
      grade: String(profile?.grade || existingData?.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A").slice(0, 100),
      bio: String(profile?.bio ?? existingData?.bio ?? "").slice(0, 1e3),
      avatarColor: String(profile?.avatarColor || existingData?.avatarColor || "from-amber-500 to-orange-600").slice(0, 100),
      photoURL: safePhoto,
      subscribersCount: resolvedSubscribersCount,
      updatedAt: nowIso
    };
    if (cleanFollowing !== void 0) {
      payload.followingKeys = cleanFollowing;
      payload.followingCount = cleanFollowing.length;
    }
    const nextFingerprint = buildPublisherFingerprint(payload);
    if (options?.skipIfUnchanged && existingData) {
      const existingFingerprint = buildPublisherFingerprint(existingData);
      if (
        existingFingerprint === nextFingerprint ||
        knownFirestorePublishers.get(uid) === nextFingerprint
      ) {
        knownFirestorePublishers.set(uid, existingFingerprint);
        return true;
      }
    }
    await runFirestoreWrite(() => setDoc(pubRef, payload, { merge: true }));
    knownFirestorePublishers.set(uid, nextFingerprint);
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore publisher write fallback (${pubPath}):`, error);
    }
    return false;
  }
}
async function updatePublisherSubscribersInFirestore(publisherId, subscribersCount, delta) {
  if (!auth.currentUser || !publisherId || isFirestoreWritePaused()) return false;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(publisherId)) return false;
  const pubPath = `publishers/${publisherId}`;
  try {
    const pubRef = doc(db, "publishers", publisherId);
    const snap = await getDoc(pubRef);
    if (!snap.exists()) return false;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const numericDelta = typeof delta === "number" && Number.isFinite(delta) ? Math.round(delta) : 0;
    if (numericDelta !== 0) {
      const currentCount = Math.max(0, Math.round(Number(snap.data()?.subscribersCount) || 0));
      const subscribersUpdate = currentCount + numericDelta < 0 ? 0 : increment(numericDelta);
      await runFirestoreWrite(
        () => updateDoc(pubRef, {
          subscribersCount: subscribersUpdate,
          updatedAt: nowIso
        })
      );
      return true;
    }
    await runFirestoreWrite(
      () => updateDoc(pubRef, {
        subscribersCount: Math.max(0, Math.round(Number(subscribersCount) || 0)),
        updatedAt: nowIso
      })
    );
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore publisher subscribers fallback (${pubPath}):`, error);
    }
    return false;
  }
}
async function fetchPublishersFromFirestore() {
  try {
    const snap = await getDocs(collection(db, "publishers"));
    const list = [];
    snap.forEach((docSnap) => {
      const parsed = parseRemotePublisher(docSnap.data());
      if (parsed.id) {
        knownFirestorePublishers.set(parsed.id, buildPublisherFingerprint(parsed));
        list.push(parsed);
      }
    });
    return list;
  } catch (error) {
    if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
    return [];
  }
}
function subscribeToFirestorePublishers(onData) {
  const path = "publishers";
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        const parsed = parseRemotePublisher(docSnap.data());
        if (parsed.id) {
          knownFirestorePublishers.set(parsed.id, buildPublisherFingerprint(parsed));
          list.push(parsed);
        }
      });
      onData(list);
    },
    (error) => {
      logFirestoreError(error, "list" /* LIST */, path);
    }
  );
}
function buildSafeUserDocPayload(uid, data, existingCreatedAt, preservedUpdatedAt) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const cleanName = String(data?.name || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632").trim().slice(0, 100) || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632";
  const cleanRole = ["student", "teacher", "parent"].includes(data?.role) ? data.role : "student";
  const cleanColor = String(data?.avatarColor || "from-amber-500 to-orange-600").trim().slice(0, 100) || "from-amber-500 to-orange-600";
  const cleanGrade = String(data?.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A").slice(0, 100);
  const cleanEmail = String(data?.email || "").slice(0, 200);
  const rawPhoto = typeof data?.photoURL === "string" ? data.photoURL.trim() : "";
  const cleanPhoto = rawPhoto.length <= 99e4 ? rawPhoto : "";
  const cleanBio = String(data?.bio || "").slice(0, 1e3);
  const resolvedCreatedAt = typeof existingCreatedAt === "string" && existingCreatedAt ? existingCreatedAt.slice(0, 50) : nowIso;
  const resolvedUpdatedAt = typeof preservedUpdatedAt === "string" && preservedUpdatedAt ? preservedUpdatedAt.slice(0, 50) : nowIso;
  return {
    id: String(uid || "").slice(0, 128),
    name: cleanName,
    role: cleanRole,
    grade: cleanGrade,
    avatarColor: cleanColor,
    email: cleanEmail,
    photoURL: cleanPhoto,
    bio: cleanBio,
    createdAt: resolvedCreatedAt,
    updatedAt: resolvedUpdatedAt
  };
}
async function syncUserProfile(user, extras, options) {
  const userPath = `users/${user.uid}`;
  const fallbackName = user.displayName || extras?.name || (user.email ? user.email.split("@")[0] : "") || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632";
  const fallbackPhoto = extras?.photoURL === "" ? "" : (extras?.photoURL && isRealImageUrl(extras.photoURL) ? extras.photoURL : "") || user.photoURL || generateEmailAvatarDataUrl(user.email || user.uid, fallbackName);
  const fallbackProfile = buildSafeUserDocPayload(user.uid, {
    name: fallbackName,
    email: user.email || "",
    photoURL: fallbackPhoto,
    role: extras?.role || "student",
    grade: extras?.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
    bio: extras?.bio || "",
    avatarColor: extras?.avatarColor || "from-amber-500 to-orange-600"
  }, void 0, options?.readOnly ? "" : void 0);
  try {
    const profileRef = doc(db, "users", user.uid);
    const existingSnap = await getDoc(profileRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      const resolvedName = extras?.name || existingData.name || fallbackName;
      const resolvedEmail = user.email || existingData.email || "";
      const resolvedPhoto = extras?.photoURL === "" ? "" : (extras?.photoURL && isRealImageUrl(extras.photoURL) ? extras.photoURL : "") || (isRealImageUrl(existingData.photoURL) ? existingData.photoURL : "") || user.photoURL || generateEmailAvatarDataUrl(resolvedEmail || user.uid, resolvedName);
      const hasExplicitExtras = Boolean(extras && Object.keys(extras).length > 0);
      const needsBackfill = !options?.readOnly && (!isRealImageUrl(existingData.photoURL) || !existingData.name);
      const shouldWrite = !options?.readOnly && (hasExplicitExtras || needsBackfill);
      const merged = buildSafeUserDocPayload(user.uid, {
        ...existingData,
        ...extras,
        name: resolvedName,
        email: resolvedEmail,
        photoURL: resolvedPhoto
      }, existingData.createdAt, shouldWrite ? void 0 : existingData.updatedAt);
      if (shouldWrite && !isFirestoreWritePaused()) {
        await runFirestoreWrite(() => setDoc(profileRef, merged, { merge: true }));
        savePublisherToFirestore(merged, { skipIfUnchanged: false }).catch(() => {
        });
        pushUserToServerSyncEndpoint(user, merged, { force: hasExplicitExtras });
        return merged;
      }
      savePublisherToFirestore(merged, { skipIfUnchanged: true }).catch(() => {
      });
      pushUserToServerSyncEndpoint(user, merged, { force: false });
      return merged;
    }
    const newProfile = buildSafeUserDocPayload(user.uid, fallbackProfile);
    if (!options?.readOnly && !isFirestoreWritePaused()) {
      await runFirestoreWrite(() => setDoc(profileRef, newProfile));
      savePublisherToFirestore(newProfile, { skipIfUnchanged: false }).catch(() => {
      });
    }
    pushUserToServerSyncEndpoint(user, newProfile, { force: false });
    return newProfile;
  } catch (error) {
    if (isQuotaExceededError(error) || String(error?.message || "").includes("firestore-write-timeout")) {
      if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
      pushUserToServerSyncEndpoint(user, fallbackProfile, { force: false });
      return fallbackProfile;
    }
    handleFirestoreError(error, "write" /* WRITE */, userPath);
  }
}
async function getUserProfile(userId) {
  try {
    const profileRef = doc(db, "users", userId);
    const snap = await getDoc(profileRef);
    if (snap.exists()) {
      return snap.data();
    }
    return null;
  } catch {
    return null;
  }
}
async function updateAccountProfile(data) {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("\u064A\u062C\u0628 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0623\u0648\u0644\u0627\u064B \u0644\u062A\u0639\u062F\u064A\u0644 \u0627\u0644\u062D\u0633\u0627\u0628");
  }
  const trimmedPhoto = data.photoURL !== void 0 ? data.photoURL.trim() : void 0;
  try {
    await updateProfile(user, {
      displayName: data.name,
      ...trimmedPhoto && !trimmedPhoto.startsWith("data:") ? { photoURL: trimmedPhoto } : {}
    });
  } catch (err) {
    console.warn("Auth updateProfile note:", err);
  }
  const userRef = doc(db, "users", user.uid);
  let existingCreatedAt;
  try {
    const existingSnap = await getDoc(userRef);
    if (existingSnap.exists()) existingCreatedAt = existingSnap.data()?.createdAt;
  } catch {
  }
  const updatedData = buildSafeUserDocPayload(user.uid, {
    name: data.name,
    email: user.email || "",
    photoURL: trimmedPhoto !== void 0 ? trimmedPhoto : user.photoURL || "",
    role: data.role || "student",
    grade: data.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
    bio: data.bio || "",
    avatarColor: data.avatarColor || "from-amber-500 to-orange-600"
  }, existingCreatedAt);
  if (!isFirestoreWritePaused()) {
    try {
      await runFirestoreWrite(() => setDoc(userRef, updatedData, { merge: true }));
      await savePublisherToFirestore(updatedData, { skipIfUnchanged: false });
    } catch (err) {
      if (isQuotaExceededError(err)) {
        pauseFirestoreWritesForQuota(err);
      }
    }
  }
  pushUserToServerSyncEndpoint(user, updatedData, { force: true });
  return updatedData;
}
function buildSafeAnnotationsJson() {
  return "";
}
function isRealImageUrl(url) {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("data:image/svg+xml")) return false;
  if (trimmed === "data:," || trimmed.startsWith("data:") && trimmed.length < 100) return false;
  return true;
}
async function compressDataUrlForCloud(dataUrl, maxDimension = 1280, maxLength = 52e4) {
  if (!isRealImageUrl(dataUrl)) return "";
  if (!dataUrl.startsWith("data:")) {
    return dataUrl.length <= 74e4 ? dataUrl : "";
  }
  if (dataUrl.length <= maxLength) {
    return dataUrl;
  }
  if (typeof document === "undefined") return "";
  const renderResized = (img, maxDim, quality) => {
    let width = img.naturalWidth || img.width || 800;
    let height = img.naturalHeight || img.height || 1130;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return "";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const out = canvas.toDataURL("image/jpeg", quality);
    canvas.width = 0;
    canvas.height = 0;
    return out;
  };
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const steps = [
          { dim: maxDimension, q: 0.78 },
          { dim: maxDimension, q: 0.64 },
          { dim: Math.min(maxDimension, 1024), q: 0.54 },
          { dim: Math.min(maxDimension, 860), q: 0.46 },
          { dim: Math.min(maxDimension, 700), q: 0.38 },
          { dim: 560, q: 0.32 }
        ];
        const hardCap = Math.min(Math.max(maxLength, 68e4), 735e3);
        let bestOut = "";
        for (const step of steps) {
          const out = renderResized(img, step.dim, step.q);
          if (isRealImageUrl(out)) {
            bestOut = out;
            if (out.length <= maxLength) {
              resolve(out);
              return;
            }
            if (out.length <= hardCap && step.dim <= 860) {
              resolve(out);
              return;
            }
          }
        }
        resolve(bestOut.length <= hardCap ? bestOut : "");
      } catch {
        resolve("");
      }
    };
    img.onerror = () => resolve("");
    img.src = dataUrl;
  });
}
async function buildCoverThumbnail(dataUrl) {
  if (!isRealImageUrl(dataUrl)) return "";
  const compressed = await compressDataUrlForCloud(dataUrl, 480, 18e4);
  return compressed.length <= 245e3 ? compressed : "";
}
function parseRemoteDocumentSnap(data) {
  const reconstructedPages = [];
  const totalPages = Math.max(1, Number(data.pageCount) || 1);
  const coverImg = typeof data.coverImageUrl === "string" ? data.coverImageUrl : "";
  for (let p = 1; p <= Math.min(totalPages, 5e3); p++) {
    reconstructedPages.push({
      id: `${data.id}_p${p}`,
      pageNumber: p,
      imageUrl: p === 1 && isRealImageUrl(coverImg) ? coverImg : "",
      annotations: [],
      lastEdited: Date.now()
    });
  }
  return {
    id: data.id,
    title: data.title,
    subject: data.subject,
    customSubjectName: data.customSubjectName || "",
    docType: data.docType,
    format: data.format || "files",
    grade: data.grade,
    term: data.term,
    author: data.author,
    description: data.description || "",
    userId: data.userId,
    averageRating: data.averageRating ?? 5,
    ratingsCount: data.ratingsCount ?? 0,
    likesCount: Math.max(0, Number(data.likesCount) || 0),
    comments: Array.isArray(data.comments) ? data.comments : [],
    bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks : [],
    tags: Array.isArray(data.tags) ? data.tags : [],
    pages: reconstructedPages,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt
  };
}
async function getOptionalJsonHeaders() {
  const headers = { "Content-Type": "application/json" };
  try {
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  } catch {
  }
  return headers;
}
async function saveDocumentMetaToPublicServer(cloudDoc) {
  if (typeof fetch === "undefined") return false;
  try {
    const headers = await getOptionalJsonHeaders();
    const res = await fetch("/api/public-documents", {
      method: "POST",
      headers,
      body: JSON.stringify(cloudDoc)
    });
    return res.ok;
  } catch {
    return false;
  }
}
async function uploadPagesBatchToPublicServer(docId, pages) {
  if (typeof fetch === "undefined" || pages.length === 0) return false;
  try {
    const headers = await getOptionalJsonHeaders();
    const res = await fetch(`/api/public-documents/${encodeURIComponent(docId)}/pages`, {
      method: "POST",
      headers,
      body: JSON.stringify({ pages })
    });
    return res.ok;
  } catch {
    return false;
  }
}
async function fetchPublicDocumentsWithDeletions() {
  if (typeof fetch === "undefined") return { documents: [], deletedDocIds: [] };
  try {
    const res = await fetch("/api/public-documents");
    if (!res.ok) return { documents: [], deletedDocIds: [] };
    const data = await res.json();
    const documents = Array.isArray(data?.documents) ? data.documents.map((d) => parseRemoteDocumentSnap(d)) : [];
    const deletedDocIds = Array.isArray(data?.deletedDocIds) ? data.deletedDocIds.filter((id) => typeof id === "string" && id.length > 0) : [];
    return { documents, deletedDocIds };
  } catch {
    return { documents: [], deletedDocIds: [] };
  }
}
async function fetchDocumentsFromPublicServer() {
  const res = await fetchPublicDocumentsWithDeletions();
  return res.documents;
}
async function fetchPublicSyncState() {
  const empty = {
    videos: [],
    deletedVideoIds: [],
    quizzes: [],
    deletedQuizIds: [],
    comments: [],
    deletedCommentIds: [],
    deletedReminderIds: [],
    posts: [],
    deletedPostIds: [],
    publisherProfiles: [],
    subscriberCounts: {}
  };
  if (typeof fetch === "undefined") return empty;
  try {
    const res = await fetch("/api/public-sync");
    if (!res.ok) return empty;
    const data = await res.json();
    if (!data?.success) return empty;
    return {
      videos: Array.isArray(data.videos) ? data.videos : [],
      deletedVideoIds: Array.isArray(data.deletedVideoIds) ? data.deletedVideoIds : [],
      quizzes: Array.isArray(data.quizzes) ? data.quizzes : [],
      deletedQuizIds: Array.isArray(data.deletedQuizIds) ? data.deletedQuizIds : [],
      comments: Array.isArray(data.comments) ? data.comments : [],
      deletedCommentIds: Array.isArray(data.deletedCommentIds) ? data.deletedCommentIds : [],
      deletedReminderIds: Array.isArray(data.deletedReminderIds) ? data.deletedReminderIds : [],
      posts: Array.isArray(data.posts) ? data.posts : [],
      deletedPostIds: Array.isArray(data.deletedPostIds) ? data.deletedPostIds : [],
      publisherProfiles: Array.isArray(data.publisherProfiles) ? data.publisherProfiles : [],
      subscriberCounts: data.subscriberCounts && typeof data.subscriberCounts === "object" ? data.subscriberCounts : {}
    };
  } catch {
    return empty;
  }
}
async function uploadVideoMediaToPublicServer(videoId, blob) {
  if (typeof fetch === "undefined" || !videoId || !blob || blob.size === 0) return null;
  try {
    const res = await fetch(`/api/public-videos/${encodeURIComponent(videoId)}/media`, {
      method: "POST",
      headers: {
        "Content-Type": blob.type || "video/mp4"
      },
      body: blob
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.deleted) return null;
    return typeof data?.videoUrl === "string" && data.videoUrl ? data.videoUrl : null;
  } catch {
    return null;
  }
}
async function saveVideoToPublicServer(video) {
  if (typeof fetch === "undefined" || !video?.id) return false;
  try {
    const headers = await getOptionalJsonHeaders();
    const res = await fetch("/api/public-videos", {
      method: "POST",
      headers,
      body: JSON.stringify(video)
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}
async function deleteVideoFromPublicServer(videoId) {
  if (typeof fetch === "undefined" || !videoId) return;
  try {
    const headers = await getOptionalJsonHeaders();
    await fetch(`/api/public-videos/${encodeURIComponent(videoId)}`, { method: "DELETE", headers });
  } catch {
  }
}
async function deleteVideoBatchFromPublicServer(videoIds) {
  if (typeof fetch === "undefined" || !Array.isArray(videoIds) || videoIds.length === 0) return;
  try {
    const headers = await getOptionalJsonHeaders();
    await fetch("/api/public-videos/delete-batch", {
      method: "POST",
      headers,
      body: JSON.stringify({ ids: videoIds })
    });
  } catch {
  }
}
async function saveQuizToPublicServer(quiz) {
  if (typeof fetch === "undefined" || !quiz?.id) return false;
  try {
    const headers = await getOptionalJsonHeaders();
    const res = await fetch("/api/public-quizzes", {
      method: "POST",
      headers,
      body: JSON.stringify(quiz)
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}
async function deleteQuizFromPublicServer(quizId) {
  if (typeof fetch === "undefined" || !quizId) return;
  try {
    const headers = await getOptionalJsonHeaders();
    await fetch(`/api/public-quizzes/${encodeURIComponent(quizId)}`, { method: "DELETE", headers });
  } catch {
  }
}
async function deleteQuizBatchFromPublicServer(quizIds) {
  if (typeof fetch === "undefined" || !Array.isArray(quizIds) || quizIds.length === 0) return;
  try {
    const headers = await getOptionalJsonHeaders();
    await fetch("/api/public-quizzes/delete-batch", {
      method: "POST",
      headers,
      body: JSON.stringify({ ids: quizIds })
    });
  } catch {
  }
}
async function quietDeleteFirestoreDoc(collectionName, docId, expectedUserId) {
  if (!auth.currentUser || !docId || isFirestoreWritePaused()) return;
  if (expectedUserId && auth.currentUser.uid !== expectedUserId) return;
  try {
    const docRef = doc(db, collectionName, docId);
    let existingSnap;
    try {
      existingSnap = await getDocFromServer(docRef);
    } catch {
      existingSnap = await getDoc(docRef);
    }
    if (!existingSnap.exists()) return;
    if (existingSnap.data()?.userId !== auth.currentUser.uid) return;
    await runFirestoreWrite(() => deleteDoc(docRef));
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
    }
  }
}
async function uploadPostAudioToPublicServer(postId, blob) {
  if (typeof fetch === "undefined" || !postId || !blob || blob.size === 0) return null;
  try {
    const res = await fetch(`/api/public-posts/${encodeURIComponent(postId)}/audio`, {
      method: "POST",
      headers: {
        "Content-Type": blob.type || "audio/mpeg"
      },
      body: blob
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.deleted) return null;
    return typeof data?.audioUrl === "string" && data.audioUrl ? data.audioUrl : null;
  } catch {
    return null;
  }
}
async function savePostToPublicServer(post) {
  if (typeof fetch === "undefined" || !post?.id) return false;
  try {
    const headers = await getOptionalJsonHeaders();
    const res = await fetch("/api/public-posts", {
      method: "POST",
      headers,
      body: JSON.stringify(post)
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}
async function deletePostFromPublicServer(postId) {
  if (typeof fetch === "undefined" || !postId) return;
  try {
    const headers = await getOptionalJsonHeaders();
    await fetch(`/api/public-posts/${encodeURIComponent(postId)}`, { method: "DELETE", headers });
  } catch {
  }
}
async function fetchCommentsFromPublicServer(targetId) {
  if (typeof fetch === "undefined") return { comments: [], deletedCommentIds: [] };
  try {
    const qs = targetId ? `?targetId=${encodeURIComponent(targetId)}` : "";
    const res = await fetch(`/api/public-comments${qs}`);
    if (!res.ok) return { comments: [], deletedCommentIds: [] };
    const data = await res.json();
    return {
      comments: Array.isArray(data?.comments) ? data.comments : [],
      deletedCommentIds: Array.isArray(data?.deletedCommentIds) ? data.deletedCommentIds : []
    };
  } catch {
    return { comments: [], deletedCommentIds: [] };
  }
}
async function fetchCommentsFromFirestore() {
  try {
    const snap = await getDocs(collection(db, "comments"));
    const list = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (d?.id && d?.targetId) {
        knownFirestoreCommentIds.add(d.id);
        list.push(d);
      }
    });
    return list;
  } catch (error) {
    if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
    return [];
  }
}
function subscribeToFirestoreComments(onData) {
  const path = "comments";
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data();
        if (d?.id && d?.targetId) {
          knownFirestoreCommentIds.add(d.id);
          list.push(d);
        }
      });
      const removedIds = snapshot.docChanges().filter((change) => change.type === "removed").map((change) => {
        knownFirestoreCommentIds.delete(change.doc.id);
        return change.doc.id;
      });
      onData(list, removedIds);
    },
    (error) => {
      logFirestoreError(error, "list" /* LIST */, path);
    }
  );
}
async function saveCommentToPublicServer(comment) {
  if (typeof fetch === "undefined" || !comment?.id) return false;
  try {
    const headers = await getOptionalJsonHeaders();
    const res = await fetch("/api/public-comments", {
      method: "POST",
      headers,
      body: JSON.stringify(comment)
    });
    return Boolean(res && res.ok);
  } catch {
    return false;
  }
}
async function deleteCommentFromPublicServer(commentId, targetId) {
  if (typeof fetch === "undefined" || !commentId) return;
  try {
    const headers = await getOptionalJsonHeaders();
    const qs = targetId ? `?targetId=${encodeURIComponent(targetId)}` : "";
    await fetch(`/api/public-comments/${encodeURIComponent(commentId)}${qs}`, { method: "DELETE", headers });
  } catch {
  }
}
async function deleteReminderFromPublicServer(reminderId) {
  if (typeof fetch === "undefined" || !reminderId) return;
  try {
    await fetch(`/api/public-reminders/${encodeURIComponent(reminderId)}`, { method: "DELETE" });
  } catch {
  }
}
async function fetchUserSyncStateFromServer() {
  if (typeof fetch === "undefined" || !auth.currentUser) {
    return { userState: null, subscriberCounts: {} };
  }
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/user-state", {
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data?.banned) {
      return { userState: null, subscriberCounts: {}, banned: true };
    }
    if (!res.ok || !data?.success) {
      return { userState: null, subscriberCounts: {} };
    }
    return {
      userState: data.userState || null,
      subscriberCounts: data.subscriberCounts && typeof data.subscriberCounts === "object" ? data.subscriberCounts : {}
    };
  } catch {
    return { userState: null, subscriberCounts: {} };
  }
}
async function pushUserSyncStateToServer(patch) {
  if (typeof fetch === "undefined" || !auth.currentUser) {
    return { success: false };
  }
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/user-state", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(patch)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) return { success: false };
    return {
      success: true,
      userState: data.userState,
      subscriberCounts: data.subscriberCounts
    };
  } catch {
    return { success: false };
  }
}
async function toggleLikeOnServer(targetType, targetId, desiredLiked, baseCount, docId) {
  if (typeof fetch === "undefined" || !auth.currentUser || !targetId) {
    return { success: false };
  }
  try {
    const token = await auth.currentUser.getIdToken();
    const payload = { targetType, targetId, desiredLiked, baseCount };
    if (typeof docId === "string" && docId) payload.docId = docId;
    const res = await fetch("/api/likes/toggle", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) return { success: false };
    return {
      success: true,
      liked: Boolean(data.liked),
      likesCount: typeof data.likesCount === "number" ? data.likesCount : void 0,
      likedIds: Array.isArray(data.likedIds) ? data.likedIds : void 0
    };
  } catch {
    return { success: false };
  }
}
async function toggleSubscriptionOnServer(publisherKey, desiredSubscribed) {
  if (typeof fetch === "undefined" || !auth.currentUser || !publisherKey) {
    return { success: false };
  }
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/subscriptions/toggle", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ publisherKey, desiredSubscribed })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) return { success: false };
    return {
      success: true,
      subscribed: Boolean(data.subscribed),
      subscribersCount: typeof data.subscribersCount === "number" ? data.subscribersCount : void 0,
      subscribedPublisherKeys: Array.isArray(data.subscribedPublisherKeys) ? data.subscribedPublisherKeys : void 0,
      subscriberCounts: data.subscriberCounts
    };
  } catch {
    return { success: false };
  }
}
async function fetchDocumentPageFromPublicServer(docId, pageNumber) {
  if (typeof fetch === "undefined") return null;
  try {
    const res = await fetch(`/api/public-documents/${encodeURIComponent(docId)}/pages/${pageNumber}`);
    if (!res.ok) return null;
    const data = await res.json();
    const p = data?.page;
    if (!p || !isRealImageUrl(p.imageUrl)) return null;
    return {
      pageNumber: Number(p.pageNumber) || pageNumber,
      imageUrl: p.imageUrl
    };
  } catch {
    return null;
  }
}
async function fetchDocumentPagesRangeFromPublicServer(docId, pageNumbers) {
  if (typeof fetch === "undefined" || pageNumbers.length === 0) return [];
  try {
    const res = await fetch(
      `/api/public-documents/${encodeURIComponent(docId)}/pages?nums=${pageNumbers.join(",")}`
    );
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data?.pages)) return [];
    return data.pages.filter((p) => p && isRealImageUrl(p.imageUrl)).map((p) => ({
      pageNumber: Number(p.pageNumber) || 1,
      imageUrl: p.imageUrl
    }));
  } catch {
    return [];
  }
}
async function deleteDocumentFromPublicServer(docId) {
  if (typeof fetch === "undefined") return;
  try {
    const headers = await getOptionalJsonHeaders();
    await fetch(`/api/public-documents/${encodeURIComponent(docId)}`, { method: "DELETE", headers });
  } catch {
  }
}
const uploadedDocumentPageCounts = /* @__PURE__ */ new Map();
const inFlightPageUploads = /* @__PURE__ */ new Map();
async function syncDocumentPagesToFirestore(documentItem, options) {
  const uid = auth.currentUser?.uid || "";
  const allowFirestoreWrites = Boolean(uid) && !options?.publicOnly && !isFirestoreWritePaused();
  const pages = documentItem.pages || [];
  if (pages.length === 0) return;
  const uploadKey = `${allowFirestoreWrites ? "fb" : "pub"}_${documentItem.id}`;
  if (!options?.force && uploadedDocumentPageCounts.get(uploadKey) === pages.length) {
    return;
  }
  const existingTask = inFlightPageUploads.get(uploadKey);
  if (existingTask && !options?.force) {
    return existingTask;
  }
  const task = (async () => {
    const totalPages = pages.length;
    try {
      const hasAnyLocalPageSource = Boolean(documentItem.pdfFileId) || pages.some((p) => isRealImageUrl(p.imageUrl));
      if (!hasAnyLocalPageSource) return;
      let pubHasAll = false;
      let fbHasAll = !allowFirestoreWrites;
      if (options?.checkExistingFirst && !options?.force) {
        try {
          const midNum = Math.max(1, Math.ceil(totalPages / 2));
          const lastNum = pages[totalPages - 1]?.pageNumber || totalPages;
          const probeNums = Array.from(/* @__PURE__ */ new Set([1, midNum, lastNum]));
          const pubProbe = await fetchDocumentPagesRangeFromPublicServer(documentItem.id, probeNums);
          pubHasAll = probeNums.every((n) => pubProbe.some((rp) => rp.pageNumber === n && isRealImageUrl(rp.imageUrl)));
          if (allowFirestoreWrites) {
            const fbSnaps = await Promise.all(
              probeNums.map((n) => getDoc(doc(db, "documents", documentItem.id, "pages", `p_${n}`)))
            );
            fbHasAll = fbSnaps.every((s) => s.exists() && isRealImageUrl(s.data()?.imageUrl));
          }
          if (pubHasAll && fbHasAll) {
            uploadedDocumentPageCounts.set(uploadKey, totalPages);
            return;
          }
        } catch {
        }
      }
      let canWritePagesToFirestore = false;
      if (allowFirestoreWrites && !fbHasAll && /^[a-zA-Z0-9_-]{1,128}$/.test(documentItem.id)) {
        try {
          const parentSnap = await getDoc(doc(db, "documents", documentItem.id));
          canWritePagesToFirestore = parentSnap.exists() && parentSnap.data()?.userId === uid;
        } catch {
          canWritePagesToFirestore = false;
        }
      }
      if (pubHasAll && !canWritePagesToFirestore) {
        uploadedDocumentPageCounts.set(uploadKey, totalPages);
        return;
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      const batchSize = 8;
      let succeededCount = 0;
      for (let i = 0; i < pages.length; i += batchSize) {
        const batch = pages.slice(i, i + batchSize);
        const publicBatchPayload = [];
        await Promise.all(
          batch.map(async (page) => {
            try {
              let rawImg = isRealImageUrl(page.imageUrl) ? page.imageUrl : "";
              if (!rawImg && documentItem.pdfFileId) {
                rawImg = await renderPdfPageForCloudUpload(documentItem.pdfFileId, page.pageNumber, 1.05);
              }
              if (!isRealImageUrl(rawImg)) return;
              const compressedImg = await compressDataUrlForCloud(rawImg, 1280, 52e4);
              if (!isRealImageUrl(compressedImg)) return;
              const annotationsJson = "";
              if (!pubHasAll) {
                publicBatchPayload.push({
                  pageNumber: page.pageNumber,
                  imageUrl: compressedImg,
                  annotationsJson
                });
              }
              if (canWritePagesToFirestore && !isFirestoreWritePaused()) {
                try {
                  const pageId = `p_${page.pageNumber}`;
                  const pageRef = doc(db, "documents", documentItem.id, "pages", pageId);
                  await runFirestoreWrite(
                    () => setDoc(
                      pageRef,
                      {
                        id: pageId,
                        docId: documentItem.id,
                        userId: uid,
                        pageNumber: page.pageNumber,
                        imageUrl: compressedImg,
                        annotationsJson,
                        updatedAt: nowIso
                      },
                      { merge: true }
                    )
                  );
                } catch (fbPageErr) {
                  if (isQuotaExceededError(fbPageErr)) {
                    pauseFirestoreWritesForQuota(fbPageErr);
                    canWritePagesToFirestore = false;
                  } else {
                    throw fbPageErr;
                  }
                }
              }
              succeededCount++;
            } catch (pageErr) {
              if (isQuotaExceededError(pageErr)) {
                pauseFirestoreWritesForQuota(pageErr);
                canWritePagesToFirestore = false;
              }
            }
          })
        );
        if (publicBatchPayload.length > 0) {
          await uploadPagesBatchToPublicServer(documentItem.id, publicBatchPayload);
        }
        if (i + batchSize < pages.length && pages.length > 24) {
          await new Promise((r) => setTimeout(r, 5));
        }
      }
      if (succeededCount === totalPages) {
        uploadedDocumentPageCounts.set(uploadKey, totalPages);
      }
    } finally {
      inFlightPageUploads.delete(uploadKey);
    }
  })();
  inFlightPageUploads.set(uploadKey, task);
  return task;
}
async function syncSinglePageToCloud(docId, page, pdfFileId) {
  if (!docId || !page || !page.pageNumber) return false;
  try {
    let rawImg = isRealImageUrl(page.imageUrl) ? page.imageUrl : "";
    if (!rawImg && pdfFileId) {
      rawImg = await renderPdfPageForCloudUpload(pdfFileId, page.pageNumber, 1.05);
    }
    if (!isRealImageUrl(rawImg)) return false;
    const compressedImg = await compressDataUrlForCloud(rawImg, 1280, 52e4);
    if (!isRealImageUrl(compressedImg)) return false;
    const annotationsJson = "";
    const pubOk = await uploadPagesBatchToPublicServer(docId, [{
      pageNumber: page.pageNumber,
      imageUrl: compressedImg,
      annotationsJson
    }]).catch(() => false);

    const uid = auth.currentUser?.uid || "";
    if (uid && !isFirestoreWritePaused() && /^[a-zA-Z0-9_-]{1,128}$/.test(docId)) {
      let parentSnap = await getDoc(doc(db, "documents", docId)).catch(() => null);
      if (!parentSnap || !parentSnap.exists()) {
        await new Promise((r) => setTimeout(r, 400));
        parentSnap = await getDoc(doc(db, "documents", docId)).catch(() => null);
      }
      if (parentSnap && parentSnap.exists() && parentSnap.data()?.userId === uid) {
        const pageId = `p_${page.pageNumber}`;
        const pageRef = doc(db, "documents", docId, "pages", pageId);
        await runFirestoreWrite(
          () => setDoc(
            pageRef,
            {
              id: pageId,
              docId,
              userId: uid,
              pageNumber: page.pageNumber,
              imageUrl: compressedImg,
              annotationsJson,
              updatedAt: (/* @__PURE__ */ new Date()).toISOString()
            },
            { merge: true }
          )
        );
        return true;
      }
    }
    return Boolean(pubOk);
  } catch (err) {
    if (isQuotaExceededError(err)) pauseFirestoreWritesForQuota(err);
    return false;
  }
}
async function fetchDocumentPageFromFirestore(docId, pageNumber) {
  try {
    const snap = await getDoc(doc(db, "documents", docId, "pages", `p_${pageNumber}`));
    if (snap.exists()) {
      const d = snap.data();
      if (isRealImageUrl(d.imageUrl)) {
        return {
          pageNumber: Number(d.pageNumber) || pageNumber,
          imageUrl: d.imageUrl
        };
      }
    }
  } catch {
  }
  return fetchDocumentPageFromPublicServer(docId, pageNumber);
}
async function fetchDocumentPagesBatchFromCloud(docId, pageNumbers) {
  const uniqueNums = Array.from(new Set(pageNumbers.filter((n) => n >= 1 && n <= 5e3)));
  if (uniqueNums.length === 0) return [];
  const resultMap = /* @__PURE__ */ new Map();
  const serverPages = await fetchDocumentPagesRangeFromPublicServer(docId, uniqueNums);
  for (const sp of serverPages) {
    if (isRealImageUrl(sp.imageUrl)) {
      resultMap.set(sp.pageNumber, sp);
    }
  }
  const stillMissing = uniqueNums.filter((n) => !resultMap.has(n));
  if (stillMissing.length > 0) {
    await Promise.all(
      stillMissing.map(async (num) => {
        try {
          const snap = await getDoc(doc(db, "documents", docId, "pages", `p_${num}`));
          if (!snap.exists()) return;
          const d = snap.data();
          if (!isRealImageUrl(d.imageUrl)) return;
          resultMap.set(num, {
            pageNumber: Number(d.pageNumber) || num,
            imageUrl: d.imageUrl
          });
        } catch {
        }
      })
    );
  }
  return Array.from(resultMap.values()).sort((a, b) => a.pageNumber - b.pageNumber);
}
async function fetchAllDocumentPagesFromFirestore(docId) {
  try {
    const snap = await getDocs(collection(db, "documents", docId, "pages"));
    const pages = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (isRealImageUrl(d.imageUrl)) {
        pages.push({
          pageNumber: Number(d.pageNumber) || 1,
          imageUrl: d.imageUrl
        });
      }
    });
    pages.sort((a, b) => a.pageNumber - b.pageNumber);
    return pages;
  } catch {
    return [];
  }
}
async function buildBaseCloudDocumentPayload(document2) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const safeAnnotationsJson = buildSafeAnnotationsJson();
  const safeBookmarks = Array.isArray(document2.bookmarks) ? document2.bookmarks.filter((n) => typeof n === "number" && Number.isFinite(n)).slice(0, 500) : [];
  const safeTags = Array.isArray(document2.tags) ? document2.tags.map((t) => String(t).slice(0, 50)).filter(Boolean).slice(0, 20) : [];
  const safePageCount = Math.max(1, Math.min(5e3, document2.pages?.length || 1));
  const currentUid = auth.currentUser?.uid || document2.userId || "public_publisher";
  let rawCoverUrl = isRealImageUrl(document2.pages?.[0]?.imageUrl) ? document2.pages[0].imageUrl : "";
  if (!rawCoverUrl && document2.pdfFileId) {
    try {
      rawCoverUrl = await renderPdfPageForCloudUpload(document2.pdfFileId, 1, 1);
    } catch {
      rawCoverUrl = "";
    }
  }
  const generatedCoverUrl = rawCoverUrl ? await buildCoverThumbnail(rawCoverUrl) : "";
  return {
    nowIso,
    generatedCoverUrl,
    safePageCount,
    baseCloudDoc: {
      id: document2.id,
      title: String(document2.title || "\u0645\u0630\u0643\u0631\u0629 \u062F\u0631\u0627\u0633\u064A\u0629").trim().slice(0, 200) || "\u0645\u0630\u0643\u0631\u0629 \u062F\u0631\u0627\u0633\u064A\u0629",
      subject: String(document2.subject || "arabic").slice(0, 50),
      customSubjectName: String(document2.customSubjectName || "").slice(0, 100),
      docType: String(document2.docType || "booklet").slice(0, 50),
      format: String(document2.format || "files").slice(0, 50),
      grade: String(document2.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A").slice(0, 100),
      term: String(document2.term || "term1").slice(0, 50),
      author: String(document2.author || "\u0637\u0627\u0644\u0628").slice(0, 100),
      description: String(document2.description || "").slice(0, 2e3),
      userId: currentUid,
      averageRating: Number(document2.averageRating ?? 5),
      ratingsCount: Number(document2.ratingsCount ?? 0),
      likesCount: Math.max(0, Math.round(Number(document2.likesCount) || 0)),
      comments: (document2.comments || []).slice(0, 20),
      bookmarks: safeBookmarks,
      tags: safeTags,
      pageCount: safePageCount,
      coverImageUrl: generatedCoverUrl,
      annotationsJson: safeAnnotationsJson,
      createdAt: document2.createdAt || nowIso,
      updatedAt: document2.updatedAt || nowIso
    }
  };
}
async function saveDocumentToPublicServerOnly(document2) {
  try {
    const { baseCloudDoc } = await buildBaseCloudDocumentPayload(document2);
    const metaOk = await saveDocumentMetaToPublicServer(baseCloudDoc);
    await syncDocumentPagesToFirestore(document2, {
      checkExistingFirst: true,
      publicOnly: true
    }).catch(() => {
    });
    return Boolean(metaOk);
  } catch {
    return false;
  }
}
async function saveDocumentToFirestore(document2, options) {
  const fbUid = auth.currentUser?.uid || "";
  const safeLikes = Math.max(0, Math.round(Number(document2.likesCount) || 0));
  if (options?.skipIfUnchanged && fbUid) {
    const known = knownFirestoreDocs.get(document2.id);
    if (known && known.userId === fbUid && known.updatedAt === document2.updatedAt && (known.pageCount || 1) === Math.max(1, Math.min(5e3, document2.pages?.length || 1)) && (known.commentsLen || 0) === (document2.comments?.length || 0) && (known.likesCount || 0) === safeLikes) {
      if (options?.syncPages !== false) {
        syncDocumentPagesToFirestore(document2, {
          checkExistingFirst: true,
          publicOnly: !fbUid
        }).catch(() => {
        });
      }
      return true;
    }
  }
  const { nowIso, generatedCoverUrl, safePageCount, baseCloudDoc } = await buildBaseCloudDocumentPayload(document2);
  saveDocumentMetaToPublicServer(baseCloudDoc).catch(() => {
  });
  if (!auth.currentUser || isFirestoreWritePaused()) {
    if (options?.syncPages !== false) {
      syncDocumentPagesToFirestore(document2, {
        checkExistingFirst: options?.checkExistingPagesFirst ?? false,
        publicOnly: true
      }).catch(() => {
      });
    }
    return false;
  }
  const docPath = `documents/${document2.id}`;
  try {
    const docRef = doc(db, "documents", document2.id);
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      const incomingTs = new Date(document2.updatedAt || 0).getTime();
      const existingTs = new Date(existingData.updatedAt || 0).getTime();
      const incomingIsNewer = incomingTs >= existingTs;
      const orderedComments = incomingIsNewer
        ? [...Array.isArray(existingData.comments) ? existingData.comments : [], ...document2.comments || []]
        : [...document2.comments || [], ...Array.isArray(existingData.comments) ? existingData.comments : []];
      const mergedCommentsMap = /* @__PURE__ */ new Map();
      for (const c of orderedComments) {
        if (c && c.id) {
          const prev = mergedCommentsMap.get(c.id);
          mergedCommentsMap.set(c.id, prev ? {
            ...prev,
            ...c,
            likesCount: Math.max(0, Math.round(Number(c.likesCount ?? prev.likesCount ?? 0)))
          } : c);
        }
      }
      const mergedComments = Array.from(mergedCommentsMap.values()).sort((a, b) => new Date(b?.createdAt || 0).getTime() - new Date(a?.createdAt || 0).getTime()).slice(0, 20);
      const mergedRatingsOnly = mergedComments.filter((c) => Number(c?.rating) > 0).map((c) => Number(c.rating));
      const computedRatingsCount = Math.max(
        mergedRatingsOnly.length,
        Number(document2.ratingsCount ?? 0),
        Number(existingData.ratingsCount ?? 0)
      );
      const computedAverageRating = mergedRatingsOnly.length > 0 ? Number((mergedRatingsOnly.reduce((a, b) => a + b, 0) / mergedRatingsOnly.length).toFixed(1)) : document2.averageRating ?? existingData.averageRating ?? 5;
      const resolvedLikesCount = document2.likesCount !== void 0 ? safeLikes : Math.max(0, Math.round(Number(existingData.likesCount) || 0));
      if (existingData.userId !== void 0 && existingData.userId !== fbUid) {
        if (options?.skipIfUnchanged && mergedComments.length === (Array.isArray(existingData.comments) ? existingData.comments.length : 0) && computedRatingsCount === Number(existingData.ratingsCount ?? 0) && resolvedLikesCount === Number(existingData.likesCount ?? 0)) {
          return true;
        }
        await runFirestoreWrite(
          () => updateDoc(docRef, {
            averageRating: computedAverageRating,
            ratingsCount: computedRatingsCount,
            likesCount: resolvedLikesCount,
            comments: mergedComments,
            updatedAt: nowIso
          })
        );
        return true;
      }
      if (options?.skipIfUnchanged && existingData.userId === fbUid && existingData.updatedAt === document2.updatedAt && mergedComments.length === (Array.isArray(existingData.comments) ? existingData.comments.length : 0) && Number(existingData.pageCount ?? 1) === safePageCount && Number(existingData.likesCount ?? 0) === resolvedLikesCount) {
        knownFirestoreDocs.set(document2.id, {
          userId: fbUid,
          updatedAt: existingData.updatedAt,
          pageCount: safePageCount,
          commentsLen: mergedComments.length,
          likesCount: resolvedLikesCount
        });
        if (options?.syncPages !== false) {
          syncDocumentPagesToFirestore(document2, { checkExistingFirst: true, publicOnly: !fbUid }).catch(() => {
          });
        }
        return true;
      }
      const finalCoverUrl = generatedCoverUrl || existingData.coverImageUrl || "";
      const cloudDoc = {
        ...baseCloudDoc,
        averageRating: computedAverageRating,
        ratingsCount: computedRatingsCount,
        likesCount: resolvedLikesCount,
        comments: mergedComments,
        userId: existingData.userId !== void 0 ? existingData.userId : fbUid,
        coverImageUrl: finalCoverUrl,
        createdAt: existingData.createdAt || document2.createdAt || nowIso,
        updatedAt: nowIso
      };
      await runFirestoreWrite(() => setDoc(docRef, cloudDoc, { merge: true }));
      knownFirestoreDocs.set(document2.id, {
        userId: cloudDoc.userId,
        updatedAt: cloudDoc.updatedAt,
        pageCount: safePageCount,
        commentsLen: mergedComments.length,
        likesCount: resolvedLikesCount
      });
    } else {
      await runFirestoreWrite(
        () => setDoc(docRef, {
          ...baseCloudDoc,
          userId: fbUid,
          updatedAt: nowIso
        })
      );
      knownFirestoreDocs.set(document2.id, {
        userId: fbUid,
        updatedAt: nowIso,
        pageCount: safePageCount,
        commentsLen: baseCloudDoc.comments.length,
        likesCount: safeLikes
      });
    }
    if (options?.syncPages !== false) {
      syncDocumentPagesToFirestore(document2, {
        checkExistingFirst: options?.checkExistingPagesFirst ?? false
      }).catch(() => {
      });
    }
    auth.currentUser.getIdToken().then((token) => {
      fetch("/api/documents", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          id: document2.id,
          title: document2.title,
          subject: document2.subject,
          customSubjectName: document2.customSubjectName || "",
          docType: document2.docType,
          format: document2.format || "files",
          grade: document2.grade,
          term: document2.term,
          author: document2.author,
          description: document2.description || "",
          pagesJson: JSON.stringify((document2.pages || []).map((p) => ({ ...p, annotations: [] }))),
          averageRating: document2.averageRating ?? 5,
          ratingsCount: document2.ratingsCount ?? 0
        })
      }).catch(() => {
      });
    }).catch(() => {
    });
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore document write fallback (${docPath}):`, error);
    }
    return false;
  }
}
async function updateDocumentLikeInFirestore(docId, likesCount, delta = 0) {
  if (!auth.currentUser || !docId || isFirestoreWritePaused()) return false;
  const docPath = `documents/${docId}`;
  try {
    const docRef = doc(db, "documents", docId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return false;
    const cur = Math.max(0, Math.round(Number(snap.data()?.likesCount) || 0));
    const likesPatch = typeof delta === "number" && delta !== 0
      ? (delta < 0 && cur + delta < 0 ? 0 : increment(delta))
      : Math.max(0, Math.round(Number(likesCount) || 0));
    await runFirestoreWrite(
      () => updateDoc(docRef, {
        likesCount: likesPatch,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      })
    );
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore document like fallback (${docPath}):`, error);
    }
    return false;
  }
}
async function fetchDocumentsFromFirestore() {
  try {
    const snap = await getDocs(collection(db, "documents"));
    const docs = [];
    snap.forEach((docSnap) => {
      const raw = docSnap.data();
      if (raw?.id) {
        knownFirestoreDocs.set(String(raw.id), {
          userId: raw.userId,
          updatedAt: raw.updatedAt,
          pageCount: Number(raw.pageCount) || 1,
          commentsLen: Array.isArray(raw.comments) ? raw.comments.length : 0,
          likesCount: Number(raw.likesCount) || 0
        });
      }
      docs.push(parseRemoteDocumentSnap(raw));
    });
    return docs;
  } catch (error) {
    if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
    return [];
  }
}
function subscribeToFirestoreDocuments(onData) {
  const path = "documents";
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const docs = [];
      snapshot.forEach((docSnap) => {
        const raw = docSnap.data();
        if (raw?.id) {
          knownFirestoreDocs.set(String(raw.id), {
            userId: raw.userId,
            updatedAt: raw.updatedAt,
            pageCount: Number(raw.pageCount) || 1,
            commentsLen: Array.isArray(raw.comments) ? raw.comments.length : 0,
            likesCount: Number(raw.likesCount) || 0
          });
        }
        docs.push(parseRemoteDocumentSnap(raw));
      });
      const removedIds = snapshot.docChanges().filter((change) => change.type === "removed").map((change) => {
        knownFirestoreDocs.delete(change.doc.id);
        return change.doc.id;
      });
      onData(docs, removedIds);
    },
    (error) => {
      logFirestoreError(error, "list" /* LIST */, path);
    }
  );
}
async function deleteDocumentFromFirestore(documentId) {
  deleteDocumentFromPublicServer(documentId).catch(() => {
  });
  knownFirestoreDocs.delete(documentId);
  if (!auth.currentUser || isFirestoreWritePaused()) {
    return;
  }
  const docPath = `documents/${documentId}`;
  try {
    const docRef = doc(db, "documents", documentId);
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists() && existingSnap.data()?.userId === auth.currentUser.uid) {
      await runFirestoreWrite(() => deleteDoc(docRef));
    }
    auth.currentUser.getIdToken().then((token) => {
      fetch(`/api/documents/${documentId}`, {
        method: "DELETE",
        headers: {
          "Authorization": `Bearer ${token}`
        }
      }).catch(() => {
      });
    }).catch(() => {
    });
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore document delete fallback (${docPath}):`, error);
    }
  }
}
function sanitizeCloudUrl(url, maxLen) {
  if (!url || typeof url !== "string") return "";
  if (url.startsWith("blob:") || url.startsWith("idb:")) return "";
  return url.length <= maxLen ? url : "";
}
async function saveVideoToFirestore(video, options) {
  saveVideoToPublicServer(video).catch(() => {
  });
  if (!auth.currentUser || isFirestoreWritePaused()) return false;
  const currentUid = auth.currentUser.uid;
  const cleanVideoUrl = sanitizeCloudUrl(video.videoUrl, 295e3);
  if (options?.skipIfUnchanged) {
    const known = knownFirestoreVideos.get(video.id);
    if (known && known.userId === currentUid && known.updatedAt === video.updatedAt && (known.videoUrl || "") === cleanVideoUrl && (known.likesCount || 0) === Math.max(0, Math.round(Number(video.likesCount) || 0)) && (known.commentsCount || 0) === Math.max(0, Math.round(Number(video.commentsCount) || 0))) {
      return true;
    }
  }
  const videoPath = `videos/${video.id}`;
  try {
    const videoRef = doc(db, "videos", video.id);
    const existingSnap = await getDoc(videoRef);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const payload = {
      id: video.id,
      userId: existingSnap.exists() ? existingSnap.data().userId || currentUid : currentUid,
      author: String(video.author || "\u0646\u0627\u0634\u0631").slice(0, 100),
      authorPhoto: sanitizeCloudUrl(video.authorPhoto, 195e3),
      title: String(video.title || "\u0641\u064A\u062F\u064A\u0648 \u062A\u0639\u0644\u064A\u0645\u064A").slice(0, 200),
      description: String(video.description || "").slice(0, 2e3),
      type: video.type === "lesson" ? "lesson" : "shorts",
      durationSeconds: Math.max(1, Math.round(Number(video.durationSeconds) || 1)),
      videoUrl: sanitizeCloudUrl(video.videoUrl, 295e3),
      thumbnailUrl: sanitizeCloudUrl(video.thumbnailUrl, 195e3),
      subject: String(video.subject || "arabic").slice(0, 50),
      grade: String(video.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A").slice(0, 100),
      likesCount: Math.max(0, Math.round(Number(video.likesCount) || 0)),
      sharesCount: Math.max(0, Math.round(Number(video.sharesCount) || 0)),
      commentsCount: Math.max(0, Math.round(Number(video.commentsCount) || 0)),
      createdAt: existingSnap.exists() ? existingSnap.data().createdAt || video.createdAt || nowIso : video.createdAt || nowIso,
      updatedAt: video.updatedAt || nowIso
    };
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData.userId !== currentUid) {
        if (options?.skipIfUnchanged && Number(existingData.likesCount || 0) === payload.likesCount && Number(existingData.commentsCount || 0) === payload.commentsCount) {
          return true;
        }
        await runFirestoreWrite(
          () => updateDoc(videoRef, {
            likesCount: payload.likesCount,
            sharesCount: payload.sharesCount,
            commentsCount: payload.commentsCount,
            updatedAt: nowIso
          })
        );
        return true;
      }
      if (options?.skipIfUnchanged && existingData.userId === currentUid && existingData.updatedAt === video.updatedAt && (existingData.videoUrl || "") === cleanVideoUrl && Number(existingData.likesCount || 0) === payload.likesCount && Number(existingData.commentsCount || 0) === payload.commentsCount) {
        knownFirestoreVideos.set(video.id, {
          userId: currentUid,
          updatedAt: existingData.updatedAt,
          videoUrl: existingData.videoUrl || "",
          likesCount: payload.likesCount,
          commentsCount: payload.commentsCount
        });
        return true;
      }
    }
    await runFirestoreWrite(() => setDoc(videoRef, { ...payload, updatedAt: nowIso }, { merge: true }));
    knownFirestoreVideos.set(video.id, {
      userId: payload.userId,
      updatedAt: nowIso,
      videoUrl: payload.videoUrl,
      likesCount: payload.likesCount,
      commentsCount: payload.commentsCount
    });
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore video write fallback (${videoPath}):`, error);
    }
    return false;
  }
}
async function updateVideoLikeInFirestore(videoId, likesCount, delta = 0) {
  if (!auth.currentUser || !videoId || isFirestoreWritePaused()) return false;
  const videoPath = `videos/${videoId}`;
  try {
    const videoRef = doc(db, "videos", videoId);
    const snap = await getDoc(videoRef);
    if (!snap.exists()) return false;
    const cur = Math.max(0, Math.round(Number(snap.data()?.likesCount) || 0));
    const likesPatch = typeof delta === "number" && delta !== 0
      ? (delta < 0 && cur + delta < 0 ? 0 : increment(delta))
      : Math.max(0, Math.round(Number(likesCount) || 0));
    await runFirestoreWrite(
      () => updateDoc(videoRef, {
        likesCount: likesPatch,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      })
    );
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore video like fallback (${videoPath}):`, error);
    }
    return false;
  }
}
async function updateCommentLikeInFirestore(commentId, likesCount, delta = 0) {
  if (!auth.currentUser || !commentId || isFirestoreWritePaused()) return false;
  const commentPath = `comments/${commentId}`;
  try {
    const commentRef = doc(db, "comments", commentId);
    const snap = await getDoc(commentRef);
    if (!snap.exists()) return false;
    const cur = Math.max(0, Math.round(Number(snap.data()?.likesCount) || 0));
    const likesPatch = typeof delta === "number" && delta !== 0
      ? (delta < 0 && cur + delta < 0 ? 0 : increment(delta))
      : Math.max(0, Math.round(Number(likesCount) || 0));
    await runFirestoreWrite(
      () => updateDoc(commentRef, {
        likesCount: likesPatch
      })
    );
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore comment like fallback (${commentPath}):`, error);
    }
    return false;
  }
}
async function deleteVideoFromFirestore(videoId) {
  deleteVideoFromPublicServer(videoId).catch(() => {
  });
  knownFirestoreVideos.delete(videoId);
  if (!auth.currentUser || !videoId || isFirestoreWritePaused()) return;
  const videoPath = `videos/${videoId}`;
  try {
    const videoRef = doc(db, "videos", videoId);
    const existingSnap = await getDoc(videoRef);
    if (!existingSnap.exists()) return;
    if (existingSnap.data()?.userId !== auth.currentUser.uid) return;
    await runFirestoreWrite(() => deleteDoc(videoRef));
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore video delete fallback (${videoPath}):`, error);
    }
  }
}
async function fetchVideosFromFirestore() {
  try {
    const snap = await getDocs(collection(db, "videos"));
    const list = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (d?.id) {
        knownFirestoreVideos.set(String(d.id), {
          userId: d.userId,
          updatedAt: d.updatedAt,
          videoUrl: d.videoUrl || "",
          likesCount: Number(d.likesCount) || 0,
          commentsCount: Number(d.commentsCount) || 0
        });
      }
      list.push({
        id: d.id,
        userId: d.userId,
        author: d.author,
        authorPhoto: d.authorPhoto || "",
        title: d.title,
        description: d.description || "",
        type: d.type === "lesson" ? "lesson" : "shorts",
        durationSeconds: Number(d.durationSeconds) || 30,
        videoUrl: d.videoUrl || "",
        thumbnailUrl: d.thumbnailUrl || "",
        subject: d.subject || "arabic",
        grade: d.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
        likesCount: Number(d.likesCount) || 0,
        sharesCount: Number(d.sharesCount) || 0,
        commentsCount: Number(d.commentsCount) || 0,
        comments: [],
        createdAt: d.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
        updatedAt: d.updatedAt || (/* @__PURE__ */ new Date()).toISOString()
      });
    });
    return list;
  } catch (error) {
    if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
    return [];
  }
}
function subscribeToFirestoreVideos(onData) {
  const path = "videos";
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        const d = docSnap.data();
        if (d?.id) {
          knownFirestoreVideos.set(String(d.id), {
            userId: d.userId,
            updatedAt: d.updatedAt,
            videoUrl: d.videoUrl || "",
            likesCount: Number(d.likesCount) || 0,
            commentsCount: Number(d.commentsCount) || 0
          });
        }
        list.push({
          id: d.id,
          userId: d.userId,
          author: d.author,
          authorPhoto: d.authorPhoto || "",
          title: d.title,
          description: d.description || "",
          type: d.type === "lesson" ? "lesson" : "shorts",
          durationSeconds: Number(d.durationSeconds) || 30,
          videoUrl: d.videoUrl || "",
          thumbnailUrl: d.thumbnailUrl || "",
          subject: d.subject || "arabic",
          grade: d.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
          likesCount: Number(d.likesCount) || 0,
          sharesCount: Number(d.sharesCount) || 0,
          commentsCount: Number(d.commentsCount) || 0,
          comments: [],
          createdAt: d.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
          updatedAt: d.updatedAt || (/* @__PURE__ */ new Date()).toISOString()
        });
      });
      const removedIds = snapshot.docChanges().filter((change) => change.type === "removed").map((change) => {
        knownFirestoreVideos.delete(change.doc.id);
        return change.doc.id;
      });
      onData(list, removedIds);
    },
    (error) => {
      logFirestoreError(error, "list" /* LIST */, path);
    }
  );
}
function normalizeQuizQuestions(rawQuestions) {
  if (!Array.isArray(rawQuestions)) return [];
  return rawQuestions.map((item) => {
    const opts = Array.isArray(item?.options) ? item.options : Array.isArray(item?.choices) ? item.choices : [];
    return {
      ...item,
      options: opts,
      choices: opts
    };
  });
}
async function saveQuizToFirestore(quiz, options) {
  saveQuizToPublicServer(quiz).catch(() => {
  });
  if (!auth.currentUser || isFirestoreWritePaused()) return false;
  const currentUid = auth.currentUser.uid;
  const safeAttempts = Math.max(0, Math.round(Number(quiz.attemptsCount) || 0));
  const normalizedQuestions = normalizeQuizQuestions(quiz.questions);
  const resolvedMode = (quiz.durationMode || quiz.availabilityType) === "temporary" ? "temporary" : "always";
  const resolvedExpireDate = quiz.expireDate || quiz.expiresAt ? String(quiz.expireDate || quiz.expiresAt).slice(0, 50) : "";
  const cleanTitle = String(quiz.title || "\u0627\u062E\u062A\u0628\u0627\u0631 \u062A\u0641\u0627\u0639\u0644\u064A").slice(0, 200);
  const cleanDescription = String(quiz.description || "").slice(0, 2e3);
  const cleanAuthorPhoto = sanitizeCloudUrl(quiz.authorPhoto, 195e3);
  const questionsJson = serializeBoundedArrayJson(normalizedQuestions, 295e3, false);
  const safeTotalQuestions = Math.max(0, Math.round(Number(quiz.totalQuestions ?? normalizedQuestions.length ?? 0)));
  if (options?.skipIfUnchanged) {
    const known = knownFirestoreQuizzes.get(quiz.id);
    if (known && known.userId === currentUid && (known.updatedAt || "") === (quiz.updatedAt || "") && (known.attemptsCount || 0) === safeAttempts && (known.totalQuestions || 0) === safeTotalQuestions) {
      return true;
    }
  }
  const quizPath = `quizzes/${quiz.id}`;
  try {
    const quizRef = doc(db, "quizzes", quiz.id);
    const existingSnap = await getDoc(quizRef);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData.userId !== currentUid) {
        if (options?.skipIfUnchanged && Number(existingData.attemptsCount || 0) === safeAttempts) {
          return true;
        }
        await runFirestoreWrite(
          () => updateDoc(quizRef, {
            attemptsCount: safeAttempts,
            updatedAt: nowIso
          })
        );
        return true;
      }
      if (options?.skipIfUnchanged && existingData.userId === currentUid && (!quiz.updatedAt || existingData.updatedAt === quiz.updatedAt) && Number(existingData.attemptsCount || 0) === safeAttempts && Number(existingData.totalQuestions || 0) === safeTotalQuestions && (existingData.title || "") === cleanTitle && (existingData.description || "") === cleanDescription) {
        knownFirestoreQuizzes.set(quiz.id, {
          userId: currentUid,
          updatedAt: existingData.updatedAt || "",
          attemptsCount: safeAttempts,
          totalQuestions: safeTotalQuestions
        });
        return true;
      }
    }
    await runFirestoreWrite(
      () => setDoc(
        quizRef,
        {
          id: quiz.id,
          userId: existingSnap.exists() ? existingSnap.data().userId || currentUid : currentUid,
          author: String(quiz.author || "\u0645\u0639\u0644\u0645").slice(0, 100),
          authorPhoto: cleanAuthorPhoto,
          title: cleanTitle,
          description: cleanDescription,
          grade: String(quiz.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A").slice(0, 100),
          durationMode: resolvedMode,
          expireDate: resolvedExpireDate,
          totalQuestions: safeTotalQuestions,
          questionsJson,
          subject: String(quiz.subject || "arabic").slice(0, 50),
          attemptsCount: safeAttempts,
          createdAt: existingSnap.exists() ? existingSnap.data().createdAt || quiz.createdAt || nowIso : quiz.createdAt || nowIso,
          updatedAt: nowIso
        },
        { merge: true }
      )
    );
    knownFirestoreQuizzes.set(quiz.id, {
      userId: existingSnap.exists() ? existingSnap.data().userId || currentUid : currentUid,
      updatedAt: nowIso,
      attemptsCount: safeAttempts,
      totalQuestions: safeTotalQuestions
    });
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore quiz write fallback (${quizPath}):`, error);
    }
    return false;
  }
}
async function recordQuizAttemptInFirestore(quizId, attemptsCount, delta = 1) {
  if (!auth.currentUser || !quizId || isFirestoreWritePaused()) return false;
  const quizPath = `quizzes/${quizId}`;
  try {
    const quizRef = doc(db, "quizzes", quizId);
    const snap = await getDoc(quizRef);
    if (!snap.exists()) return false;
    const attemptsPatch = typeof delta === "number" && delta > 0
      ? increment(delta)
      : Math.max(0, Math.round(Number(attemptsCount) || 0));
    await runFirestoreWrite(
      () => updateDoc(quizRef, {
        attemptsCount: attemptsPatch,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      })
    );
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore quiz attempt fallback (${quizPath}):`, error);
    }
    return false;
  }
}
async function deleteQuizFromFirestore(quizId) {
  deleteQuizFromPublicServer(quizId).catch(() => {
  });
  knownFirestoreQuizzes.delete(quizId);
  if (!auth.currentUser || !quizId || isFirestoreWritePaused()) return;
  const quizPath = `quizzes/${quizId}`;
  try {
    const quizRef = doc(db, "quizzes", quizId);
    const existingSnap = await getDoc(quizRef);
    if (!existingSnap.exists()) return;
    if (existingSnap.data()?.userId !== auth.currentUser.uid) return;
    await runFirestoreWrite(() => deleteDoc(quizRef));
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore quiz delete fallback (${quizPath}):`, error);
    }
  }
}
function parseRemoteQuiz(d) {
  let parsedQuestions = [];
  if (typeof d.questionsJson === "string" && d.questionsJson) {
    try {
      const res = JSON.parse(d.questionsJson);
      if (Array.isArray(res)) parsedQuestions = normalizeQuizQuestions(res);
    } catch {
      parsedQuestions = [];
    }
  } else if (Array.isArray(d.questions)) {
    parsedQuestions = normalizeQuizQuestions(d.questions);
  }
  const mode = (d.durationMode || d.availabilityType) === "temporary" || (d.durationMode || d.availabilityType) === "timed" ? "temporary" : "always";
  const exp = d.expireDate || d.expiresAt || void 0;
  return {
    id: d.id,
    userId: d.userId,
    author: d.author,
    authorPhoto: d.authorPhoto || "",
    title: d.title,
    description: d.description || "",
    grade: d.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
    durationMode: mode,
    availabilityType: mode,
    expireDate: exp,
    expiresAt: exp,
    totalQuestions: Number(d.totalQuestions) || parsedQuestions.length,
    questions: parsedQuestions,
    subject: d.subject || "arabic",
    attemptsCount: Number(d.attemptsCount) || 0,
    createdAt: d.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
    updatedAt: d.updatedAt || d.createdAt || (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function fetchQuizzesFromFirestore() {
  try {
    const snap = await getDocs(collection(db, "quizzes"));
    const list = [];
    snap.forEach((docSnap) => {
      const parsed = parseRemoteQuiz(docSnap.data());
      if (parsed.id) {
        knownFirestoreQuizzes.set(parsed.id, {
          userId: parsed.userId,
          updatedAt: parsed.updatedAt || "",
          attemptsCount: parsed.attemptsCount,
          totalQuestions: parsed.totalQuestions
        });
      }
      list.push(parsed);
    });
    return list;
  } catch (error) {
    if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
    return [];
  }
}
function subscribeToFirestoreQuizzes(onData) {
  const path = "quizzes";
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        const parsed = parseRemoteQuiz(docSnap.data());
        if (parsed.id) {
          knownFirestoreQuizzes.set(parsed.id, {
            userId: parsed.userId,
            updatedAt: parsed.updatedAt || "",
            attemptsCount: parsed.attemptsCount,
            totalQuestions: parsed.totalQuestions
          });
        }
        list.push(parsed);
      });
      const removedIds = snapshot.docChanges().filter((change) => change.type === "removed").map((change) => {
        knownFirestoreQuizzes.delete(change.doc.id);
        return change.doc.id;
      });
      onData(list, removedIds);
    },
    (error) => {
      logFirestoreError(error, "list" /* LIST */, path);
    }
  );
}
function safeParseJsonValue(raw, fallback) {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(fallback)) return Array.isArray(parsed) ? parsed : fallback;
    if (fallback && typeof fallback === "object") return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}
function serializeBoundedArrayJson(arr, maxBytes, keepNewest = true) {
  const clean = Array.isArray(arr) ? arr.slice() : [];
  while (clean.length > 0) {
    const json = JSON.stringify(clean);
    if (json.length <= maxBytes) return json;
    if (keepNewest) clean.shift();
    else clean.pop();
  }
  return "[]";
}
function serializeBoundedObjectJson(obj, maxBytes) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return "{}";
  const entries = Object.entries(obj);
  const out = {};
  for (const [k, v] of entries) {
    out[k] = v;
    if (JSON.stringify(out).length > maxBytes) {
      delete out[k];
      break;
    }
  }
  return JSON.stringify(out);
}
async function saveStudyProgressToFirestore(data) {
  if (!auth.currentUser || isFirestoreWritePaused()) return;
  const uid = auth.currentUser.uid;
  const path = `users/${uid}/progress/weekly`;
  try {
    await runFirestoreWrite(
      () => setDoc(
        doc(db, "users", uid, "progress", "weekly"),
        {
          userId: uid,
          weeklyGoalHours: Math.max(1, Number(data.weeklyGoalHours) || 21),
          dailyProgressJson: serializeBoundedArrayJson(data.dailyProgress, 9800, false),
          subjectProgressJson: serializeBoundedObjectJson(data.subjectProgress, 9800),
          subjectSessionsJson: serializeBoundedObjectJson(data.subjectSessions, 9800),
          lastUpdated: String(data.lastUpdated || (/* @__PURE__ */ new Date()).toISOString()).slice(0, 50)
        },
        { merge: true }
      )
    );
  } catch (error) {
    if (isQuotaExceededError(error) || String(error?.message || "").includes("firestore-write-timeout")) {
      if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
      return;
    }
    handleFirestoreError(error, "write" /* WRITE */, path);
  }
}
async function fetchStudyProgressFromFirestore(userId) {
  try {
    const snap = await getDoc(doc(db, "users", userId, "progress", "weekly"));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      weeklyGoalHours: Math.max(1, Number(d.weeklyGoalHours) || 21),
      dailyProgress: safeParseJsonValue(d.dailyProgressJson, []),
      subjectProgress: safeParseJsonValue(d.subjectProgressJson, {}),
      subjectSessions: safeParseJsonValue(d.subjectSessionsJson, {}),
      lastUpdated: d.lastUpdated || (/* @__PURE__ */ new Date()).toISOString()
    };
  } catch {
    return null;
  }
}
async function saveUserPreferencesToFirestore(prefs) {
  if (!auth.currentUser || isFirestoreWritePaused()) return;
  const uid = auth.currentUser.uid;
  const path = `users/${uid}/preferences/sync`;
  try {
    const payload = {
      userId: uid,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (Array.isArray(prefs?.subscribedPublisherKeys)) {
      payload.subscribedPublisherKeysJson = serializeBoundedArrayJson(prefs.subscribedPublisherKeys, 49e3, true);
    }
    if (Array.isArray(prefs?.favoriteDocIds)) {
      payload.favoriteDocIdsJson = serializeBoundedArrayJson(prefs.favoriteDocIds, 49e3, true);
    }
    if (Array.isArray(prefs?.likedVideoIds)) {
      payload.likedVideoIdsJson = serializeBoundedArrayJson(prefs.likedVideoIds, 49e3, true);
    }
    if (Array.isArray(prefs?.likedPostIds)) {
      payload.likedPostIdsJson = serializeBoundedArrayJson(prefs.likedPostIds, 49e3, true);
    }
    if (Array.isArray(prefs?.likedCommentIds)) {
      payload.likedCommentIdsJson = serializeBoundedArrayJson(prefs.likedCommentIds, 49e3, true);
    }
    if (Array.isArray(prefs?.likedDocIds)) {
      payload.likedDocIdsJson = serializeBoundedArrayJson(prefs.likedDocIds, 49e3, true);
    }
    await runFirestoreWrite(
      () => setDoc(doc(db, "users", uid, "preferences", "sync"), payload, { merge: true })
    );
  } catch (error) {
    if (isQuotaExceededError(error) || String(error?.message || "").includes("firestore-write-timeout")) {
      if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
      return;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore user preferences fallback (${path}):`, error);
    }
  }
}
function parsePreferencesSnapData(d) {
  const parseArr = (raw) => {
    if (typeof raw !== "string" || !raw) return void 0;
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string" && x) : void 0;
    } catch {
      return void 0;
    }
  };
  return {
    subscribedPublisherKeys: parseArr(d.subscribedPublisherKeysJson),
    favoriteDocIds: parseArr(d.favoriteDocIdsJson),
    likedVideoIds: parseArr(d.likedVideoIdsJson),
    likedPostIds: parseArr(d.likedPostIdsJson),
    likedCommentIds: parseArr(d.likedCommentIdsJson),
    likedDocIds: parseArr(d.likedDocIdsJson),
    updatedAt: d.updatedAt || ""
  };
}
async function fetchUserPreferencesFromFirestore(userId) {
  if (!userId) return null;
  try {
    const snap = await getDoc(doc(db, "users", userId, "preferences", "sync"));
    if (!snap.exists()) return null;
    return parsePreferencesSnapData(snap.data());
  } catch {
    return null;
  }
}
function subscribeToUserPreferencesFirestore(userId, onData) {
  if (!userId) return () => {};
  const path = `users/${userId}/preferences/sync`;
  return onSnapshot(
    doc(db, "users", userId, "preferences", "sync"),
    (snap) => {
      if (!snap.exists()) return;
      onData(parsePreferencesSnapData(snap.data()));
    },
    (error) => {
      logFirestoreError(error, "get" /* GET */, path);
    }
  );
}
function toFirestoreReminderDocId(reminderId, uid) {
  return reminderId.startsWith("init_rem_") ? `${uid}_${reminderId}` : reminderId;
}
function fromFirestoreReminderDocId(docId, uid) {
  const prefix = `${uid}_init_rem_`;
  return docId.startsWith(prefix) ? docId.slice(uid.length + 1) : docId;
}
const reminderCreatedAtCache = /* @__PURE__ */ new Map();
async function saveReminderToFirestore(reminder) {
  if (!auth.currentUser || isFirestoreWritePaused()) return;
  const uid = auth.currentUser.uid;
  const firestoreDocId = toFirestoreReminderDocId(reminder.id, uid);
  const remPath = `reminders/${firestoreDocId}`;
  try {
    const remRef = doc(db, "reminders", firestoreDocId);
    let preservedCreatedAt = reminderCreatedAtCache.get(firestoreDocId);
    let docExists = Boolean(preservedCreatedAt);
    if (!preservedCreatedAt) {
      try {
        const existingSnap = await getDoc(remRef);
        if (existingSnap.exists()) {
          docExists = true;
          const existingData = existingSnap.data();
          if (typeof existingData?.createdAt === "string" && existingData.createdAt) {
            preservedCreatedAt = existingData.createdAt;
            reminderCreatedAtCache.set(firestoreDocId, preservedCreatedAt);
          }
        }
      } catch {
      }
    }
    const finalCreatedAt = String(
      preservedCreatedAt || reminder.createdAt || (/* @__PURE__ */ new Date()).toISOString()
    ).slice(0, 50);
    reminderCreatedAtCache.set(firestoreDocId, finalCreatedAt);
    const cloudReminder = {
      id: String(reminder.id || firestoreDocId).slice(0, 128),
      userId: uid,
      subjectId: String(reminder.subjectId || "arabic").slice(0, 50),
      customSubjectName: String(reminder.customSubjectName || "").slice(0, 100),
      title: String(reminder.title || "\u0645\u0648\u0639\u062F \u0645\u0631\u0627\u062C\u0639\u0629").trim().slice(0, 200) || "\u0645\u0648\u0639\u062F \u0645\u0631\u0627\u062C\u0639\u0629",
      targetDate: String(reminder.targetDate || "").slice(0, 20),
      targetTime: String(reminder.targetTime || "17:00").slice(0, 10),
      repeatType: ["once", "daily", "weekdays", "custom"].includes(reminder.repeatType) ? reminder.repeatType : "once",
      priority: ["normal", "medium", "high"].includes(reminder.priority) ? reminder.priority : "medium",
      isActive: Boolean(reminder.isActive),
      isCompleted: Boolean(reminder.isCompleted),
      notes: String(reminder.notes || "").slice(0, 1e3),
      linkedDocId: String(reminder.linkedDocId || "").slice(0, 128),
      linkedDocTitle: String(reminder.linkedDocTitle || "").slice(0, 200),
      createdAt: finalCreatedAt
    };
    if (docExists) {
      await runFirestoreWrite(() => updateDoc(remRef, cloudReminder));
    } else {
      await runFirestoreWrite(() => setDoc(remRef, cloudReminder, { merge: true }));
    }
  } catch (error) {
    if (isQuotaExceededError(error) || String(error?.message || "").includes("firestore-write-timeout")) {
      if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
      return;
    }
    handleFirestoreError(error, "write" /* WRITE */, remPath);
  }
}
async function deleteReminderFromFirestore(reminderId) {
  deleteReminderFromPublicServer(reminderId).catch(() => {
  });
  if (!auth.currentUser || isFirestoreWritePaused()) return;
  const uid = auth.currentUser.uid;
  const firestoreDocId = toFirestoreReminderDocId(reminderId, uid);
  reminderCreatedAtCache.delete(firestoreDocId);
  const remPath = `reminders/${firestoreDocId}`;
  try {
    const remRef = doc(db, "reminders", firestoreDocId);
    const existingSnap = await getDoc(remRef);
    if (!existingSnap.exists()) return;
    if (existingSnap.data()?.userId !== uid) return;
    await runFirestoreWrite(() => deleteDoc(remRef));
  } catch (error) {
    if (isQuotaExceededError(error) || String(error?.message || "").includes("firestore-write-timeout")) {
      if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
      return;
    }
    handleFirestoreError(error, "delete" /* DELETE */, remPath);
  }
}
function subscribeToUserReminders(userId, onData) {
  const path = "reminders";
  const q = query(collection(db, path), where("userId", "==", userId));
  return onSnapshot(
    q,
    (snapshot) => {
      const reminders = [];
      snapshot.forEach((snap) => {
        const data = snap.data();
        if (typeof data.createdAt === "string" && data.createdAt) {
          reminderCreatedAtCache.set(snap.id, data.createdAt);
        }
        reminders.push({
          ...data,
          id: data.id || fromFirestoreReminderDocId(snap.id, userId)
        });
      });
      const removedIds = snapshot.docChanges().filter((change) => change.type === "removed").map((change) => {
        reminderCreatedAtCache.delete(change.doc.id);
        return fromFirestoreReminderDocId(change.doc.id, userId);
      });
      onData(reminders, removedIds);
    },
    (error) => {
      logFirestoreError(error, "list" /* LIST */, path);
    }
  );
}
function getQuickNotesLocalKey(docId, uid) {
  return uid ? `qalami_notes_${uid}_${docId}` : `qalami_notes_${docId}`;
}
function getDeletedQuickNotesLocalKey(uid) {
  return uid ? `qalami_deleted_notes_${uid}` : "qalami_deleted_notes_guest";
}
function readLocalQuickNotes(docId, uid) {
  if (typeof window === "undefined") return [];
  const merged = /* @__PURE__ */ new Map();
  const keys = uid ? [getQuickNotesLocalKey(docId, uid), getQuickNotesLocalKey(docId)] : [getQuickNotesLocalKey(docId)];
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        for (const n of parsed) {
          if (n?.id) merged.set(n.id, n);
        }
      }
    } catch {
    }
  }
  return Array.from(merged.values());
}
function writeLocalQuickNotes(docId, notes, uid) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(getQuickNotesLocalKey(docId, uid), JSON.stringify(notes));
  } catch {
  }
}
function readLocalDeletedQuickNotes(uid) {
  if (typeof window === "undefined") return /* @__PURE__ */ new Set();
  try {
    const raw = localStorage.getItem(getDeletedQuickNotesLocalKey(uid));
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : []);
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
function addLocalDeletedQuickNoteIds(ids, uid) {
  const set = readLocalDeletedQuickNotes(uid);
  let changed = false;
  for (const id of ids) {
    if (typeof id === "string" && id && !set.has(id)) {
      set.add(id);
      changed = true;
    }
  }
  if (changed && typeof window !== "undefined") {
    try {
      localStorage.setItem(getDeletedQuickNotesLocalKey(uid), JSON.stringify(Array.from(set).slice(-1e3)));
    } catch {
    }
  }
  return set;
}
function emitQuickNotesSyncEvent(detail) {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("qalami:notes-sync", { detail }));
  } catch {
  }
}
async function saveQuickNoteToServer(note) {
  if (typeof fetch === "undefined" || !auth.currentUser || !note?.id) return false;
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/notes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(note)
    });
    return res.ok;
  } catch {
    return false;
  }
}
async function fetchQuickNotesFromServer(docId) {
  if (typeof fetch === "undefined" || !auth.currentUser || !docId) {
    return { notes: [], deletedNoteIds: [] };
  }
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/notes?docId=${encodeURIComponent(docId)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return { notes: [], deletedNoteIds: [] };
    const data = await res.json();
    return {
      notes: Array.isArray(data?.notes) ? data.notes : [],
      deletedNoteIds: Array.isArray(data?.deletedNoteIds) ? data.deletedNoteIds : []
    };
  } catch {
    return { notes: [], deletedNoteIds: [] };
  }
}
async function deleteQuickNoteOnServer(docId, noteId) {
  if (typeof fetch === "undefined" || !auth.currentUser || !noteId) return false;
  try {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}?docId=${encodeURIComponent(docId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` }
    });
    return res.ok;
  } catch {
    return false;
  }
}
async function saveQuickNoteToFirestore(note) {
  const currentUid = auth.currentUser?.uid;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const normalizedNote = {
    ...note,
    id: String(note.id).slice(0, 128),
    userId: currentUid || note.userId || "guest_user",
    docId: String(note.docId).slice(0, 128),
    content: String(note.content || "").trim().slice(0, 5e3) || "\u0645\u0644\u0627\u062D\u0638\u0629",
    pageNumber: note.pageNumber === void 0 ? void 0 : Number(note.pageNumber),
    color: String(note.color || "amber").slice(0, 30),
    createdAt: String(note.createdAt || nowIso).slice(0, 50),
    updatedAt: String(note.updatedAt || nowIso).slice(0, 50)
  };
  try {
    const existingLocal = readLocalQuickNotes(normalizedNote.docId, currentUid);
    const idx = existingLocal.findIndex((n) => n.id === normalizedNote.id);
    if (idx >= 0) {
      existingLocal[idx] = normalizedNote;
    } else {
      existingLocal.unshift(normalizedNote);
    }
    writeLocalQuickNotes(normalizedNote.docId, existingLocal, currentUid);
    emitQuickNotesSyncEvent({ type: "note_sync", docId: normalizedNote.docId, note: normalizedNote });
  } catch (e) {
    console.warn("Local storage notes write error:", e);
  }
  if (!currentUid) return;
  saveQuickNoteToServer(normalizedNote).catch(() => {
  });
  if (isFirestoreWritePaused()) return;
  const notePath = `users/${currentUid}/notes/${normalizedNote.id}`;
  try {
    const noteRef = doc(db, "users", currentUid, "notes", normalizedNote.id);
    const dataToSave = {
      id: normalizedNote.id,
      userId: currentUid,
      docId: normalizedNote.docId,
      content: normalizedNote.content,
      pageNumber: Number(normalizedNote.pageNumber ?? 1),
      color: normalizedNote.color,
      createdAt: normalizedNote.createdAt,
      updatedAt: normalizedNote.updatedAt
    };
    await runFirestoreWrite(() => setDoc(noteRef, dataToSave, { merge: true }));
  } catch (error) {
    if (isQuotaExceededError(error) || String(error?.message || "").includes("firestore-write-timeout")) {
      if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
      return;
    }
    handleFirestoreError(error, "write" /* WRITE */, notePath);
  }
}
async function deleteQuickNoteFromFirestore(docId, noteId) {
  const currentUid = auth.currentUser?.uid;
  addLocalDeletedQuickNoteIds([noteId], currentUid);
  try {
    const filtered = readLocalQuickNotes(docId, currentUid).filter((n) => n.id !== noteId);
    writeLocalQuickNotes(docId, filtered, currentUid);
    if (currentUid) {
      const guestFiltered = readLocalQuickNotes(docId).filter((n) => n.id !== noteId);
      writeLocalQuickNotes(docId, guestFiltered);
    }
    emitQuickNotesSyncEvent({ type: "note_deleted", docId, noteId });
  } catch (e) {
    console.warn("Local storage notes delete error:", e);
  }
  if (!currentUid) return;
  deleteQuickNoteOnServer(docId, noteId).catch(() => {
  });
  if (isFirestoreWritePaused()) return;
  const notePath = `users/${currentUid}/notes/${noteId}`;
  try {
    const noteRef = doc(db, "users", currentUid, "notes", noteId);
    const existingSnap = await getDoc(noteRef);
    if (!existingSnap.exists()) return;
    await runFirestoreWrite(() => deleteDoc(noteRef));
  } catch (error) {
    if (isQuotaExceededError(error) || String(error?.message || "").includes("firestore-write-timeout")) {
      if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
      return;
    }
    handleFirestoreError(error, "delete" /* DELETE */, notePath);
  }
}
function subscribeToDocumentQuickNotes(docId, onData) {
  const currentUid = auth.currentUser?.uid;
  let unsubscribed = false;
  const notesMap = /* @__PURE__ */ new Map();
  const deletedSet = readLocalDeletedQuickNotes(currentUid);
  const emitSorted = () => {
    if (unsubscribed) return;
    const list = Array.from(notesMap.values()).filter((n) => n && n.id && !deletedSet.has(n.id));
    list.sort(
      (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
    );
    onData(list);
  };
  const mergeIncomingNotes = (incoming) => {
    for (const n of incoming) {
      if (!n?.id || deletedSet.has(n.id)) continue;
      if (n.docId && n.docId !== docId) continue;
      const existing = notesMap.get(n.id);
      if (!existing) {
        notesMap.set(n.id, n);
      } else {
        const existingTs = new Date(existing.updatedAt || existing.createdAt || 0).getTime();
        const incomingTs = new Date(n.updatedAt || n.createdAt || 0).getTime();
        if (incomingTs >= existingTs) {
          notesMap.set(n.id, { ...existing, ...n });
        }
      }
    }
  };
  mergeIncomingNotes(readLocalQuickNotes(docId, currentUid));
  emitSorted();
  if (!currentUid) {
    const handleSync = (ev) => {
      const detail = ev?.detail;
      if (detail?.docId && detail.docId !== docId) return;
      if (detail?.type === "note_deleted" && detail.noteId) {
        deletedSet.add(detail.noteId);
        notesMap.delete(detail.noteId);
      } else if (detail?.type === "note_sync" && detail.note) {
        mergeIncomingNotes([detail.note]);
      } else {
        mergeIncomingNotes(readLocalQuickNotes(docId));
      }
      emitSorted();
    };
    const handleStorage = (e) => {
      if (e.key === getQuickNotesLocalKey(docId)) {
        mergeIncomingNotes(readLocalQuickNotes(docId));
        emitSorted();
      }
    };
    window.addEventListener("qalami:notes-sync", handleSync);
    window.addEventListener("storage", handleStorage);
    return () => {
      unsubscribed = true;
      window.removeEventListener("qalami:notes-sync", handleSync);
      window.removeEventListener("storage", handleStorage);
    };
  }
  const pullServerNotes = () => {
    fetchQuickNotesFromServer(docId).then(({ notes, deletedNoteIds }) => {
      if (unsubscribed) return;
      if (deletedNoteIds.length > 0) {
        addLocalDeletedQuickNoteIds(deletedNoteIds, currentUid);
        for (const delId of deletedNoteIds) {
          deletedSet.add(delId);
          notesMap.delete(delId);
        }
      }
      const serverIds = new Set(notes.map((n) => n.id));
      mergeIncomingNotes(notes);
      const localCandidates = Array.from(notesMap.values()).filter(
        (n) => !serverIds.has(n.id) && !deletedSet.has(n.id)
      );
      for (const localNote of localCandidates) {
        const normalized = localNote.userId === currentUid ? localNote : { ...localNote, userId: currentUid };
        notesMap.set(normalized.id, normalized);
        saveQuickNoteToServer(normalized).catch(() => {
        });
      }
      writeLocalQuickNotes(docId, Array.from(notesMap.values()), currentUid);
      emitSorted();
    }).catch(() => {
    });
  };
  pullServerNotes();
  const handleNoteEvent = (ev) => {
    const detail = ev?.detail;
    if (detail?.userId && detail.userId !== currentUid) return;
    if (detail?.docId && detail.docId !== docId) return;
    if (detail?.type === "note_deleted" && typeof detail.noteId === "string") {
      deletedSet.add(detail.noteId);
      addLocalDeletedQuickNoteIds([detail.noteId], currentUid);
      notesMap.delete(detail.noteId);
      writeLocalQuickNotes(docId, Array.from(notesMap.values()), currentUid);
      emitSorted();
      return;
    }
    if (detail?.type === "note_sync" && detail.note) {
      mergeIncomingNotes([detail.note]);
      writeLocalQuickNotes(docId, Array.from(notesMap.values()), currentUid);
      emitSorted();
      return;
    }
    pullServerNotes();
  };
  window.addEventListener("qalami:notes-sync", handleNoteEvent);
  const path = `users/${currentUid}/notes`;
  const q = query(
    collection(db, "users", currentUid, "notes"),
    where("docId", "==", docId)
  );
  const unsubFirestore = onSnapshot(
    q,
    (snapshot) => {
      if (unsubscribed) return;
      const fsNotes = [];
      snapshot.forEach((snap) => {
        fsNotes.push(snap.data());
      });
      const removed = snapshot.docChanges().filter((c) => c.type === "removed").map((c) => c.doc.id);
      if (removed.length > 0 && !isFirestoreWritePaused()) {
        for (const remId of removed) {
          deletedSet.add(remId);
          notesMap.delete(remId);
        }
      }
      mergeIncomingNotes(fsNotes);
      writeLocalQuickNotes(docId, Array.from(notesMap.values()), currentUid);
      emitSorted();
    },
    (error) => {
      logFirestoreError(error, "list" /* LIST */, path);
    }
  );
  return () => {
    unsubscribed = true;
    window.removeEventListener("qalami:notes-sync", handleNoteEvent);
    unsubFirestore();
  };
}
const POST_PRESET_BG_STYLES = /* @__PURE__ */ new Set([
  "default",
  "amber",
  "indigo",
  "emerald",
  "rose",
  "slate",
  "custom_image"
]);
function sanitizePostBgStyle(val) {
  const str = String(val || "").trim();
  if (POST_PRESET_BG_STYLES.has(str)) return str;
  if (/^#[0-9a-fA-F]{6}$/.test(str)) return str.toLowerCase();
  return "default";
}
function parseRemotePost(d) {
  return {
    id: String(d.id || ""),
    userId: String(d.userId || ""),
    authorName: String(d.authorName || "\u0645\u0633\u062A\u062E\u062F\u0645"),
    authorPhoto: d.authorPhoto || "",
    authorRole: ["student", "teacher", "parent"].includes(d.authorRole) ? d.authorRole : "student",
    content: String(d.content || ""),
    bgStyle: sanitizePostBgStyle(d.bgStyle),
    bgImageUrl: d.bgImageUrl || "",
    imageUrl: d.imageUrl || "",
    audioUrl: d.audioUrl || "",
    audioTitle: d.audioTitle || "",
    audioArtist: d.audioArtist || "",
    likesCount: Math.max(0, Number(d.likesCount) || 0),
    commentsCount: Math.max(0, Number(d.commentsCount) || 0),
    createdAt: d.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
    updatedAt: d.updatedAt || (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function savePostToFirestore(post, options) {
  savePostToPublicServer(post).catch(() => {
  });
  if (!auth.currentUser || isFirestoreWritePaused()) return false;
  const currentUid = auth.currentUser.uid;
  const safeLikes = Math.max(0, Math.round(Number(post.likesCount) || 0));
  const safeComments = Math.max(0, Math.round(Number(post.commentsCount) || 0));
  if (options?.skipIfUnchanged) {
    const known = knownFirestorePosts.get(post.id);
    if (known && known.userId === currentUid && known.updatedAt === post.updatedAt && (known.likesCount || 0) === safeLikes && (known.commentsCount || 0) === safeComments) {
      return true;
    }
  }
  const postPath = `posts/${post.id}`;
  try {
    const postRef = doc(db, "posts", post.id);
    let existingSnap;
    try {
      existingSnap = await getDocFromServer(postRef);
    } catch {
      existingSnap = await getDoc(postRef);
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (existingData.userId !== currentUid) {
        if (options?.skipIfUnchanged && Number(existingData.likesCount || 0) === safeLikes && Number(existingData.commentsCount || 0) === safeComments) {
          return true;
        }
        await runFirestoreWrite(
          () => updateDoc(postRef, {
            likesCount: safeLikes,
            commentsCount: safeComments,
            updatedAt: nowIso
          })
        );
        return true;
      }
      if (options?.skipIfUnchanged && existingData.userId === currentUid && existingData.updatedAt === post.updatedAt && Number(existingData.likesCount || 0) === safeLikes && Number(existingData.commentsCount || 0) === safeComments) {
        knownFirestorePosts.set(post.id, {
          userId: currentUid,
          updatedAt: existingData.updatedAt,
          likesCount: safeLikes,
          commentsCount: safeComments
        });
        return true;
      }
    }
    const cleanContent = String(post.content || "").slice(0, 4950);
    const cleanBgImage = sanitizeCloudUrl(post.bgImageUrl, 745e3);
    const cleanImage = sanitizeCloudUrl(post.imageUrl, 745e3);
    const cleanAudio = sanitizeCloudUrl(post.audioUrl, 745e3);
    if (!cleanContent && !cleanBgImage && !cleanImage && !cleanAudio) return false;
    const payload = {
      id: String(post.id).slice(0, 128),
      userId: existingSnap.exists() ? existingSnap.data().userId || currentUid : currentUid,
      authorName: String(post.authorName || auth.currentUser.displayName || "\u0645\u0633\u062A\u062E\u062F\u0645").trim().slice(0, 100) || "\u0645\u0633\u062A\u062E\u062F\u0645",
      authorPhoto: sanitizeCloudUrl(post.authorPhoto, 195e3),
      authorRole: ["student", "teacher", "parent"].includes(post.authorRole || "") ? post.authorRole : "student",
      content: cleanContent,
      bgStyle: sanitizePostBgStyle(post.bgStyle),
      bgImageUrl: cleanBgImage,
      imageUrl: cleanImage,
      audioUrl: cleanAudio,
      audioTitle: String(post.audioTitle || "").slice(0, 200),
      audioArtist: String(post.audioArtist || "").slice(0, 100),
      likesCount: safeLikes,
      commentsCount: safeComments,
      createdAt: existingSnap.exists() ? existingSnap.data().createdAt || post.createdAt || nowIso : post.createdAt || nowIso,
      updatedAt: nowIso
    };
    await runFirestoreWrite(() => setDoc(postRef, payload, { merge: true }));
    knownFirestorePosts.set(post.id, {
      userId: payload.userId,
      updatedAt: nowIso,
      likesCount: safeLikes,
      commentsCount: safeComments
    });
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore post write fallback (${postPath}):`, error);
    }
    return false;
  }
}
async function updatePostEngagementInFirestore(postId, updates) {
  if (!auth.currentUser || !postId || isFirestoreWritePaused()) return false;
  const postPath = `posts/${postId}`;
  try {
    const postRef = doc(db, "posts", postId);
    const snap = await getDoc(postRef);
    if (!snap.exists()) return false;
    const patch = {
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (typeof updates.likesDelta === "number" && updates.likesDelta !== 0) {
      const curLikes = Math.max(0, Math.round(Number(snap.data()?.likesCount) || 0));
      patch.likesCount = updates.likesDelta < 0 && curLikes + updates.likesDelta < 0 ? 0 : increment(updates.likesDelta);
    } else if (updates.likesCount !== void 0) {
      patch.likesCount = Math.max(0, Math.round(updates.likesCount));
    }
    if (updates.commentsCount !== void 0) {
      patch.commentsCount = Math.max(0, Math.round(updates.commentsCount));
    }
    await runFirestoreWrite(() => updateDoc(postRef, patch));
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return false;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore post engagement fallback (${postPath}):`, error);
    }
    return false;
  }
}
async function deletePostFromFirestore(postId) {
  deletePostFromPublicServer(postId).catch(() => {
  });
  knownFirestorePosts.delete(postId);
  if (!auth.currentUser || !postId || isFirestoreWritePaused()) return;
  const postPath = `posts/${postId}`;
  try {
    const postRef = doc(db, "posts", postId);
    let existingSnap;
    try {
      existingSnap = await getDocFromServer(postRef);
    } catch {
      existingSnap = await getDoc(postRef);
    }
    if (!existingSnap.exists()) return;
    if (existingSnap.data()?.userId !== auth.currentUser.uid) return;
    await runFirestoreWrite(() => deleteDoc(postRef));
  } catch (error) {
    if (isQuotaExceededError(error)) {
      pauseFirestoreWritesForQuota(error);
      return;
    }
    if (!isBenignFirestoreFallbackError(error)) {
      console.warn(`Firestore post delete fallback (${postPath}):`, error);
    }
  }
}
async function fetchPostsFromFirestore() {
  try {
    const snap = await getDocs(collection(db, "posts"));
    const list = [];
    snap.forEach((docSnap) => {
      const p = parseRemotePost(docSnap.data());
      if (p.id) {
        knownFirestorePosts.set(p.id, {
          userId: p.userId,
          updatedAt: p.updatedAt,
          likesCount: p.likesCount,
          commentsCount: p.commentsCount
        });
        list.push(p);
      }
    });
    return list;
  } catch (error) {
    if (isQuotaExceededError(error)) pauseFirestoreWritesForQuota(error);
    return [];
  }
}
function subscribeToFirestorePosts(onData) {
  const path = "posts";
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        const p = parseRemotePost(docSnap.data());
        if (p.id) {
          knownFirestorePosts.set(p.id, {
            userId: p.userId,
            updatedAt: p.updatedAt,
            likesCount: p.likesCount,
            commentsCount: p.commentsCount
          });
          list.push(p);
        }
      });
      const removedIds = snapshot.docChanges().filter((change) => change.type === "removed").map((change) => {
        knownFirestorePosts.delete(change.doc.id);
        return change.doc.id;
      });
      onData(list, removedIds);
    },
    (error) => {
      logFirestoreError(error, "list" /* LIST */, path);
    }
  );
}
export {
  OperationType,
  auth,
  broadcastTabSync,
  buildFirestoreErrorInfo,
  clearFirestoreWritePause,
  compressDataUrlForCloud,
  db,
  deleteCommentFromPublicServer,
  deleteDocumentFromFirestore,
  deletePostFromFirestore,
  deletePostFromPublicServer,
  deleteQuickNoteFromFirestore,
  deleteQuizBatchFromPublicServer,
  deleteQuizFromFirestore,
  deleteQuizFromPublicServer,
  deleteReminderFromFirestore,
  deleteReminderFromPublicServer,
  deleteVideoBatchFromPublicServer,
  deleteVideoFromFirestore,
  deleteVideoFromPublicServer,
  fetchAllDocumentPagesFromFirestore,
  fetchCommentsFromFirestore,
  fetchCommentsFromPublicServer,
  fetchDocumentPageFromFirestore,
  fetchDocumentPagesBatchFromCloud,
  fetchDocumentsFromFirestore,
  fetchDocumentsFromPublicServer,
  fetchPostsFromFirestore,
  fetchPublicDocumentsWithDeletions,
  fetchPublicSyncState,
  fetchPublishersFromFirestore,
  fetchQuizzesFromFirestore,
  fetchStudyProgressFromFirestore,
  fetchUserPreferencesFromFirestore,
  fetchUserSyncStateFromServer,
  fetchVideosFromFirestore,
  generateEmailAvatarDataUrl,
  getFirebaseSettings,
  getUserProfile,
  handleFirestoreError,
  isFirebaseConfigured,
  isFirestoreWritePaused,
  isQuotaExceededError,
  isRealImageUrl,
  knownFirestoreCommentIds,
  knownFirestoreDocs,
  knownFirestorePosts,
  knownFirestorePublishers,
  knownFirestoreQuizzes,
  knownFirestoreVideos,
  logOut,
  parseFirebaseConfigSnippet,
  parseRemoteDocumentSnap,
  pauseFirestoreWritesForQuota,
  pushUserSyncStateToServer,
  pushUserToServerSyncEndpoint,
  quietDeleteFirestoreDoc,
  recordQuizAttemptInFirestore,
  resetFirebaseSettingsToDefault,
  runFirestoreWrite,
  saveCommentToPublicServer,
  saveDocumentToFirestore,
  saveDocumentToPublicServerOnly,
  saveFirebaseSettings,
  savePostToFirestore,
  savePostToPublicServer,
  savePublisherToFirestore,
  saveQuickNoteToFirestore,
  saveQuizToFirestore,
  saveQuizToPublicServer,
  saveReminderToFirestore,
  saveStudyProgressToFirestore,
  saveUserPreferencesToFirestore,
  saveVideoToFirestore,
  saveVideoToPublicServer,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
  subscribeFirebaseConfig,
  subscribeTabSync,
  subscribeToDocumentQuickNotes,
  subscribeToFirestoreComments,
  subscribeToFirestoreDocuments,
  subscribeToFirestorePosts,
  subscribeToFirestorePublishers,
  subscribeToFirestoreQuizzes,
  subscribeToFirestoreVideos,
  subscribeToUserPreferencesFirestore,
  subscribeToUserReminders,
  syncDocumentPagesToFirestore,
  syncSinglePageToCloud,
  syncUserProfile,
  testConnection,
  testFirebaseConnection,
  toggleLikeOnServer,
  toggleSubscriptionOnServer,
  updateAccountProfile,
  updateCommentLikeInFirestore,
  updateDocumentLikeInFirestore,
  updatePostEngagementInFirestore,
  updatePublisherSubscribersInFirestore,
  updateVideoLikeInFirestore,
  uploadPostAudioToPublicServer,
  uploadVideoMediaToPublicServer
};

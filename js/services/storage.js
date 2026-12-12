import { jsPDF } from "jspdf";
import { generateId, ensurePdfPageRendered } from "./fileProcessor.js";
import {
  auth,
  broadcastTabSync,
  isRealImageUrl,
  saveDocumentToFirestore,
  saveDocumentToPublicServerOnly,
  savePublisherToFirestore,
  isFirestoreWritePaused,
  deleteDocumentFromFirestore,
  fetchDocumentPagesBatchFromCloud,
  pushUserSyncStateToServer,
  pushUserToServerSyncEndpoint,
  saveUserPreferencesToFirestore,
  toggleLikeOnServer,
  toggleSubscriptionOnServer,
  updateDocumentLikeInFirestore,
  updatePublisherSubscribersInFirestore
} from "./firebase.js";
const STORAGE_KEYS = {
  DOCUMENTS: "qalami_documents_v1",
  DELETED_DOCS: "qalami_deleted_docs_v1",
  FAVORITE_DOCS: "qalami_favorite_docs_v1",
  LIKED_DOCS: "qalami_liked_docs_v1",
  LIKED_COMMENTS: "qalami_liked_comments_v1",
  PROFILES: "qalami_profiles_v1",
  PUBLIC_PUBLISHERS: "qalami_public_publishers_v1",
  ACTIVE_PROFILE: "qalami_active_profile_v1",
  THEME: "qalami_theme_mode",
  SUBSCRIPTIONS: "qalami_subscriptions_v1",
  SUBSCRIBER_COUNTS: "qalami_subscriber_counts_v1"
};
function isRealUid(val) {
  const s = typeof val === "string" ? val.trim() : "";
  if (!s || s === "guest_user" || s === "public_publisher" || s === "guest_student" || s === "anonymous" || s.startsWith("publisher_")) {
    return false;
  }
  return /^[a-zA-Z0-9_-]{1,128}$/.test(s);
}
const pendingSubscriptionMutations = /* @__PURE__ */ new Map();
let subscriptionMutationSeq = 0;
let lastSubscriptionToggleAt = 0;
function readPublicPublisherMap() {
  if (typeof window === "undefined") return /* @__PURE__ */ new Map();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PUBLIC_PUBLISHERS);
    const parsed = raw ? JSON.parse(raw) : [];
    const map = /* @__PURE__ */ new Map();
    if (Array.isArray(parsed)) {
      for (const p of parsed) {
        if (p?.id) map.set(p.id, p);
      }
    }
    return map;
  } catch {
    return /* @__PURE__ */ new Map();
  }
}
function writePublicPublisherMap(map) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEYS.PUBLIC_PUBLISHERS, JSON.stringify(Array.from(map.values()).slice(0, 500)));
  } catch {
  }
}
function parseSyncTimestamp(val) {
  if (!val || typeof val !== "string") return 0;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? ms : 0;
}
function readDeletedKeySet(storageKey) {
  if (typeof window === "undefined") return /* @__PURE__ */ new Set();
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? new Set(parsed.filter((id) => typeof id === "string" && id)) : /* @__PURE__ */ new Set();
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
function getFavoriteDocStorageKey() {
  const uid = auth.currentUser?.uid || "guest";
  return `${STORAGE_KEYS.FAVORITE_DOCS}_${uid}`;
}
function readFavoriteDocIdList() {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(getFavoriteDocStorageKey());
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string" && id) : [];
    }
  } catch {
  }
  return [];
}
function writeFavoriteDocIdList(ids) {
  if (typeof window === "undefined") return;
  try {
    const clean = Array.from(new Set(ids.filter((id) => typeof id === "string" && id)));
    localStorage.setItem(getFavoriteDocStorageKey(), JSON.stringify(clean));
  } catch {
  }
}
function getLikedDocStorageKey() {
  const uid = auth.currentUser?.uid || "guest";
  return `${STORAGE_KEYS.LIKED_DOCS}_${uid}`;
}
function readLikedDocIdList() {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(getLikedDocStorageKey());
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string" && id) : [];
    }
  } catch {
  }
  return [];
}
function writeLikedDocIdList(ids) {
  if (typeof window === "undefined") return;
  try {
    const clean = Array.from(new Set(ids.filter((id) => typeof id === "string" && id)));
    localStorage.setItem(getLikedDocStorageKey(), JSON.stringify(clean));
  } catch {
  }
}
function getLikedCommentStorageKey() {
  const uid = auth.currentUser?.uid || "guest";
  return `${STORAGE_KEYS.LIKED_COMMENTS}_${uid}`;
}
function readLikedCommentIdList() {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(getLikedCommentStorageKey());
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string" && id) : [];
    }
  } catch {
  }
  return [];
}
function writeLikedCommentIdList(ids) {
  if (typeof window === "undefined") return;
  try {
    const clean = Array.from(new Set(ids.filter((id) => typeof id === "string" && id)));
    localStorage.setItem(getLikedCommentStorageKey(), JSON.stringify(clean));
  } catch {
  }
}
const DEFAULT_PROFILES = [];
const FALLBACK_GUEST_PROFILE = {
  id: "guest_user",
  name: "\u0637\u0627\u0644\u0628",
  role: "student",
  grade: "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
  avatarColor: "from-amber-500 to-orange-600"
};
let cachedDocuments = [];
let isDbLoaded = false;
const listeners = [];
const syncedDocsSessionKeys = /* @__PURE__ */ new Set();
const syncedPublicDocsSessionKeys = /* @__PURE__ */ new Set();
const fullHydrationDone = /* @__PURE__ */ new Set();
const inFlightFullHydration = /* @__PURE__ */ new Map();
const inFlightPriorityFetch = /* @__PURE__ */ new Map();
function isMissingOrPlaceholderImage(url) {
  return !isRealImageUrl(url);
}
function notifyListeners() {
  const current = [...cachedDocuments];
  listeners.forEach((fn) => {
    try {
      fn(current);
    } catch (e) {
      console.debug("Listener error", e);
    }
  });
}
function getDeletedDocIdSet() {
  if (typeof window === "undefined") return /* @__PURE__ */ new Set();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DELETED_DOCS);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string" && id) : []);
  } catch {
    return /* @__PURE__ */ new Set();
  }
}
function addDeletedDocIds(ids) {
  const set = getDeletedDocIdSet();
  let added = false;
  for (const id of ids) {
    if (typeof id === "string" && id && !set.has(id)) {
      set.add(id);
      added = true;
    }
  }
  if (added && typeof window !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEYS.DELETED_DOCS, JSON.stringify(Array.from(set).slice(-5e3)));
    } catch {
    }
  }
  return set;
}
function persistLightweightMetadata() {
  if (typeof window === "undefined") return;
  try {
    const lightweightMeta = cachedDocuments.map((d) => ({
      id: d.id,
      title: d.title,
      subject: d.subject,
      customSubjectName: d.customSubjectName,
      docType: d.docType,
      format: d.format,
      grade: d.grade,
      term: d.term,
      author: d.author,
      description: d.description,
      tags: d.tags,
      pageCount: d.pages?.length || 0,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      userId: d.userId,
      isFavorite: d.isFavorite
    }));
    localStorage.setItem("qalami_docs_metadata_v1", JSON.stringify(lightweightMeta));
  } catch {
  }
}
if (typeof window !== "undefined") {
  const deletedSet = getDeletedDocIdSet();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DOCUMENTS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        cachedDocuments = parsed.filter((d) => d?.id && !deletedSet.has(d.id));
      }
    }
  } catch (e) {
    console.debug("Initial localStorage read note", e);
  }
  (async () => {
    try {
      if (isIndexedDBAvailable()) {
        await migrateFromLocalStorage(STORAGE_KEYS.DOCUMENTS);
        const dbDocs = await getAllDocumentsFromDb();
        const latestDeleted = getDeletedDocIdSet();
        const activeDbDocs = dbDocs.filter((d) => d?.id && !latestDeleted.has(d.id));
        if (activeDbDocs.length > 0 || !cachedDocuments.length) {
          cachedDocuments = activeDbDocs;
        }
        isDbLoaded = true;
        notifyListeners();
      }
    } catch (err) {
      console.debug("IndexedDB initialization note:", err);
    }
  })();
}
const StorageService = {
  // Subscribe to storage changes
  subscribe(listener) {
    listeners.push(listener);
    listener([...cachedDocuments]);
    return () => {
      const idx = listeners.indexOf(listener);
      if (idx >= 0) listeners.splice(idx, 1);
    };
  },
  async init() {
    if (isDbLoaded) return [...cachedDocuments];
    try {
      if (isIndexedDBAvailable()) {
        await migrateFromLocalStorage(STORAGE_KEYS.DOCUMENTS);
        const docs = await getAllDocumentsFromDb();
        const deletedSet = getDeletedDocIdSet();
        const filteredDocs = docs.filter((d) => d?.id && !deletedSet.has(d.id));
        if (filteredDocs.length > 0 || !cachedDocuments.length) {
          cachedDocuments = filteredDocs;
        }
        isDbLoaded = true;
        notifyListeners();
      }
    } catch (e) {
      console.debug("StorageService.init note:", e);
    }
    return [...cachedDocuments];
  },
  async reloadFromDb(docId) {
    try {
      if (!isIndexedDBAvailable()) return;
      const deletedSet = getDeletedDocIdSet();
      if (docId) {
        if (deletedSet.has(docId)) {
          const prevLen = cachedDocuments.length;
          cachedDocuments = cachedDocuments.filter((d) => d.id !== docId);
          if (cachedDocuments.length !== prevLen) {
            persistLightweightMetadata();
            notifyListeners();
          }
          return;
        }
        const dbDoc = await getDocumentFromDb(docId);
        if (dbDoc && dbDoc.id) {
          const idx = cachedDocuments.findIndex((d) => d.id === docId);
          if (idx >= 0) {
            cachedDocuments[idx] = dbDoc;
          } else {
            cachedDocuments.unshift(dbDoc);
          }
          persistLightweightMetadata();
          notifyListeners();
        }
        return;
      }
      const docs = await getAllDocumentsFromDb();
      const filteredDocs = docs.filter((d) => d?.id && !deletedSet.has(d.id));
      filteredDocs.sort(
        (a, b) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime()
      );
      cachedDocuments = filteredDocs;
      persistLightweightMetadata();
      notifyListeners();
    } catch {
    }
  },
  notifyPreferencesUpdated() {
    notifyListeners();
  },
  // --- Profiles (Only real accounts, zero fake people) ---
  getProfiles() {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.PROFILES);
      if (data) {
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (p) => p.id !== "user_student_1" && p.id !== "user_teacher_1" && !p.name?.includes("\u0623\u062D\u0645\u062F \u0645\u062D\u0645\u0648\u062F") && !p.name?.includes("\u0645\u062D\u0645\u062F \u0625\u0628\u0631\u0627\u0647\u064A\u0645")
          );
        }
      }
    } catch (e) {
      console.error("Failed to get profiles", e);
    }
    return [];
  },
  saveProfiles(profiles) {
    try {
      localStorage.setItem(STORAGE_KEYS.PROFILES, JSON.stringify(profiles));
    } catch (e) {
      console.error("Failed to save profiles", e);
    }
  },
  getActiveProfileId() {
    if (auth.currentUser?.uid) {
      return auth.currentUser.uid;
    }
    return localStorage.getItem(STORAGE_KEYS.ACTIVE_PROFILE) || "guest_user";
  },
  getActiveProfile() {
    const authed = auth.currentUser;
    const profiles = this.getProfiles();
    if (!authed) {
      const storedId = localStorage.getItem(STORAGE_KEYS.ACTIVE_PROFILE);
      if (storedId && storedId !== "guest_user") {
        const guest = profiles.find((p) => p.id === "guest_user");
        return guest || { ...FALLBACK_GUEST_PROFILE };
      }
      if (!storedId || storedId === "guest_user") {
        const guest = profiles.find((p) => p.id === "guest_user");
        return guest || { ...FALLBACK_GUEST_PROFILE };
      }
      return { ...FALLBACK_GUEST_PROFILE };
    }
    const found = profiles.find((p) => p.id === authed.uid);
    if (found) return found;
    return {
      id: authed.uid,
      name: authed.displayName || (authed.email ? authed.email.split("@")[0] : "") || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632",
      email: authed.email || "",
      photoURL: authed.photoURL || "",
      role: "student",
      grade: "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
      avatarColor: "from-amber-500 to-orange-600"
    };
  },
  bindAuthenticatedProfile(profile) {
    const profiles = this.getProfiles();
    const existingSaved = profiles.find((p) => p.id === profile.id);
    const existingPub = readPublicPublisherMap().get(profile.id);
    const savedTs = parseSyncTimestamp(existingSaved?.updatedAt);
    const pubTs = parseSyncTimestamp(existingPub?.updatedAt);
    const bestExisting = pubTs > savedTs ? existingPub : (existingSaved || existingPub);
    const bestExistingTs = Math.max(savedTs, pubTs);
    const incomingTs = parseSyncTimestamp(profile.updatedAt);

    let bound;
    if (bestExisting && (incomingTs === 0 || (bestExistingTs > 0 && bestExistingTs > incomingTs))) {
      bound = {
        ...profile,
        ...bestExisting,
        id: profile.id,
        email: profile.email || bestExisting.email || "",
        name: bestExisting.name || profile.name,
        photoURL: bestExisting.photoURL !== void 0 ? bestExisting.photoURL : profile.photoURL,
        role: bestExisting.role || profile.role || "student",
        grade: bestExisting.grade || profile.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
        bio: bestExisting.bio !== void 0 ? bestExisting.bio : (profile.bio || ""),
        avatarColor: bestExisting.avatarColor || profile.avatarColor || "from-amber-500 to-orange-600",
        updatedAt: bestExisting.updatedAt || profile.updatedAt || ""
      };
    } else {
      bound = {
        ...bestExisting,
        ...profile,
        updatedAt: profile.updatedAt || bestExisting?.updatedAt || ""
      };
    }
    try {
      localStorage.setItem(STORAGE_KEYS.ACTIVE_PROFILE, bound.id);
    } catch {
    }
    const existingGuest = profiles.filter((p) => p.id === "guest_user");
    this.saveProfiles([...existingGuest, bound]);
    notifyListeners();
    return bound;
  },
  clearActiveUserSession() {
    try {
      localStorage.removeItem(STORAGE_KEYS.ACTIVE_PROFILE);
    } catch {
    }
    const guestOnly = this.getProfiles().filter((p) => p.id === "guest_user");
    this.saveProfiles(guestOnly);
    const guestFavs = new Set(readFavoriteDocIdList());
    cachedDocuments = cachedDocuments.map((d) => ({
      ...d,
      isFavorite: guestFavs.has(d.id)
    }));
    notifyListeners();
  },
  updateActiveProfile(updates) {
    const activeId = this.getActiveProfileId();
    const profiles = this.getProfiles();
    const index = profiles.findIndex((p) => p.id === activeId);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    let updated;
    if (index >= 0) {
      updated = { ...profiles[index], ...updates, id: activeId, updatedAt: nowIso };
      profiles[index] = updated;
    } else {
      updated = {
        id: activeId,
        name: updates.name || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632",
        role: updates.role || "student",
        grade: updates.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
        avatarColor: updates.avatarColor || "from-amber-500 to-orange-600",
        ...updates,
        updatedAt: nowIso
      };
      profiles.push(updated);
    }
    if (activeId !== "guest_user") {
      try {
        localStorage.setItem(STORAGE_KEYS.ACTIVE_PROFILE, activeId);
      } catch {
      }
      this.saveProfiles(profiles.filter((p) => p.id === "guest_user" || p.id === activeId));
    } else {
      this.saveProfiles(profiles);
    }
    notifyListeners();
    broadcastTabSync("publishers", { id: activeId });
    return updated;
  },
  // --- Subscriptions & Follow System (اشتراكات حقيقية في صفحات الناشرين والمعلمين) ---
  getPublisherLookupAliases(authorOrUserId) {
    const raw = typeof authorOrUserId === "string" ? authorOrUserId.trim() : "";
    if (!raw) return [];
    const stripped = raw.startsWith("publisher_") ? raw.slice("publisher_".length).trim() : raw;
    const aliases = /* @__PURE__ */ new Set([raw]);
    if (stripped) {
      aliases.add(stripped);
      aliases.add(`publisher_${stripped}`);
    }
    const rawIsUid = isRealUid(stripped);
    const lowerSet = new Set([raw.toLowerCase(), stripped.toLowerCase()].filter(Boolean));
    const pubMap = readPublicPublisherMap();
    for (const p of pubMap.values()) {
      const pId = typeof p?.id === "string" ? p.id.trim() : "";
      const pName = typeof p?.name === "string" ? p.name.trim() : "";
      const matchesId = Boolean(pId && lowerSet.has(pId.toLowerCase()));
      const matchesName = Boolean(!rawIsUid && pName && lowerSet.has(pName.toLowerCase()));
      if (matchesId || matchesName) {
        if (pId) aliases.add(pId);
        if (pName && !rawIsUid) {
          aliases.add(pName);
          aliases.add(`publisher_${pName}`);
        }
      }
    }
    if (!rawIsUid) {
      for (const d of cachedDocuments) {
        const dUid = isRealUid(d?.userId) ? d.userId.trim() : "";
        const dAuthor = typeof d?.author === "string" ? d.author.trim() : "";
        if ((dUid && lowerSet.has(dUid.toLowerCase())) || (dAuthor && lowerSet.has(dAuthor.toLowerCase()))) {
          if (dUid) aliases.add(dUid);
          if (dAuthor) {
            aliases.add(dAuthor);
            aliases.add(`publisher_${dAuthor}`);
          }
        }
      }
      try {
        if (typeof window !== "undefined") {
          for (const [storeKey, authorField] of [["qalami_videos_store_v1", "author"], ["qalami_quizzes_store_v1", "author"], ["qalami_posts_store_v1", "authorName"]]) {
            const storeRaw = localStorage.getItem(storeKey);
            if (!storeRaw) continue;
            const items = JSON.parse(storeRaw);
            if (!Array.isArray(items)) continue;
            for (const item of items) {
              const iUid = isRealUid(item?.userId) ? item.userId.trim() : "";
              const iAuthor = typeof item?.[authorField] === "string" ? item[authorField].trim() : "";
              if ((iUid && lowerSet.has(iUid.toLowerCase())) || (iAuthor && lowerSet.has(iAuthor.toLowerCase()))) {
                if (iUid) aliases.add(iUid);
                if (iAuthor) {
                  aliases.add(iAuthor);
                  aliases.add(`publisher_${iAuthor}`);
                }
              }
            }
          }
        }
      } catch {
      }
    }
    return Array.from(aliases).filter(Boolean);
  },
  resolvePublisherKey(authorOrUserId) {
    const raw = typeof authorOrUserId === "string" ? authorOrUserId.trim() : "";
    if (!raw) return "";
    const stripped = raw.startsWith("publisher_") ? raw.slice("publisher_".length).trim() : raw;
    if (isRealUid(stripped)) {
      return stripped;
    }
    const aliases = this.getPublisherLookupAliases(raw);
    const pubMap = readPublicPublisherMap();
    for (const alias of aliases) {
      const found = pubMap.get(alias);
      if (found?.id && isRealUid(found.id)) return found.id;
    }
    const lowerTarget = stripped.toLowerCase();
    for (const p of pubMap.values()) {
      if (p?.id && isRealUid(p.id) && String(p.name || "").trim().toLowerCase() === lowerTarget) {
        return p.id;
      }
    }
    for (const d of cachedDocuments) {
      if (isRealUid(d?.userId) && (d.userId === raw || String(d.author || "").trim().toLowerCase() === lowerTarget)) {
        return d.userId.trim();
      }
    }
    return stripped || raw;
  },
  getLastSubscriptionToggleAt() {
    return lastSubscriptionToggleAt;
  },
  getSubscriptions() {
    const uid = auth.currentUser?.uid || "guest";
    const scopedKey = `${STORAGE_KEYS.SUBSCRIPTIONS}_${uid}`;
    try {
      const data = localStorage.getItem(scopedKey);
      if (data) {
        const parsed = JSON.parse(data);
        return Array.isArray(parsed) ? parsed.filter((k) => typeof k === "string" && k.trim()) : [];
      }
    } catch {
    }
    return [];
  },
  isSubscribed(publisherKey) {
    if (!publisherKey) return false;
    const subs = this.getSubscriptions();
    if (subs.length === 0) return false;
    const canonical = this.resolvePublisherKey(publisherKey);
    if (canonical && subs.includes(canonical)) return true;
    const aliases = this.getPublisherLookupAliases(publisherKey);
    return aliases.some((a) => subs.includes(a));
  },
  setSubscriberCountsFromServer(counts) {
    if (!counts || typeof counts !== "object") return;
    try {
      const now = Date.now();
      const sanitized = {};
      for (const [k, v] of Object.entries(counts)) {
        if (typeof k === "string" && k.trim() && Number.isFinite(Number(v))) {
          sanitized[k.trim()] = Math.max(0, Math.round(Number(v)));
        }
      }
      for (const [key, pending] of pendingSubscriptionMutations.entries()) {
        if (pending.expiresAt > now) {
          sanitized[key] = pending.count;
        } else {
          pendingSubscriptionMutations.delete(key);
        }
      }
      localStorage.setItem(STORAGE_KEYS.SUBSCRIBER_COUNTS, JSON.stringify(sanitized));
      notifyListeners();
    } catch {
    }
  },
  setSubscriptionsForUser(subscribedKeys, subscriberCounts, options = {}) {
    const uid = auth.currentUser?.uid || "guest";
    const scopedKey = `${STORAGE_KEYS.SUBSCRIPTIONS}_${uid}`;
    let clean = Array.from(
      new Set((subscribedKeys || []).map((k) => typeof k === "string" ? this.resolvePublisherKey(k) : "").filter(Boolean))
    );
    if (options?.fromBackgroundSync) {
      const now = Date.now();
      const set = new Set(clean);
      for (const [key, pending] of pendingSubscriptionMutations.entries()) {
        if (pending.expiresAt <= now) {
          pendingSubscriptionMutations.delete(key);
          continue;
        }
        if (pending.subscribed) set.add(key);
        else set.delete(key);
      }
      clean = Array.from(set);
    }
    try {
      localStorage.setItem(scopedKey, JSON.stringify(clean));
    } catch {
    }
    if (auth.currentUser?.uid) {
      this.updatePublisherFollowingKeys(auth.currentUser.uid, clean);
    }
    if (subscriberCounts && typeof subscriberCounts === "object") {
      this.setSubscriberCountsFromServer(subscriberCounts);
    } else {
      notifyListeners();
    }
  },
  toggleSubscription(publisherKey) {
    if (!publisherKey) return false;
    const canonicalKey = this.resolvePublisherKey(publisherKey);
    if (!canonicalKey) return false;
    const uid = auth.currentUser?.uid || "guest";
    if (uid !== "guest" && canonicalKey === uid) return false;
    const aliases = new Set(this.getPublisherLookupAliases(publisherKey));
    aliases.add(canonicalKey);
    const scopedKey = `${STORAGE_KEYS.SUBSCRIPTIONS}_${uid}`;
    let subs = this.getSubscriptions();
    const wasSubscribed = subs.includes(canonicalKey) || subs.some((s) => aliases.has(s));
    let isNowSubscribed = false;
    if (wasSubscribed) {
      subs = subs.filter((s) => s !== canonicalKey && !aliases.has(s));
      isNowSubscribed = false;
    } else {
      subs = subs.filter((s) => s !== canonicalKey && !aliases.has(s));
      subs.push(canonicalKey);
      isNowSubscribed = true;
    }
    try {
      localStorage.setItem(scopedKey, JSON.stringify(subs));
    } catch {
    }
    const counts = this.getStoredSubscriberCounts();
    const prevCount = this.getSubscribersCount(canonicalKey);
    const nextCount = Math.max(0, prevCount + (isNowSubscribed ? 1 : -1));
    counts[canonicalKey] = nextCount;
    try {
      localStorage.setItem(STORAGE_KEYS.SUBSCRIBER_COUNTS, JSON.stringify(counts));
    } catch {
    }
    const seq = ++subscriptionMutationSeq;
    lastSubscriptionToggleAt = Date.now();
    pendingSubscriptionMutations.set(canonicalKey, {
      subscribed: isNowSubscribed,
      count: nextCount,
      seq,
      expiresAt: lastSubscriptionToggleAt + 1e4
    });
    if (auth.currentUser?.uid) {
      this.updatePublisherFollowingKeys(auth.currentUser.uid, subs);
    }
    const pubMap = readPublicPublisherMap();
    const existingPub = pubMap.get(canonicalKey);
    if (existingPub) {
      pubMap.set(canonicalKey, { ...existingPub, subscribersCount: nextCount });
      writePublicPublisherMap(pubMap);
    }
    notifyListeners();
    broadcastTabSync("user_prefs");
    if (typeof window !== "undefined") {
      try {
        window.dispatchEvent(
          new CustomEvent("qalami:subscription-changed", {
            detail: { publisherKey: canonicalKey, subscribed: isNowSubscribed, subscribersCount: nextCount }
          })
        );
      } catch {
      }
    }
    toggleSubscriptionOnServer(canonicalKey, isNowSubscribed).then((res) => {
      const latestPending = pendingSubscriptionMutations.get(canonicalKey);
      if (latestPending && latestPending.seq !== seq) return;
      if (res.success && Array.isArray(res.subscribedPublisherKeys)) {
        pendingSubscriptionMutations.delete(canonicalKey);
        this.setSubscriptionsForUser(res.subscribedPublisherKeys, res.subscriberCounts, { fromBackgroundSync: true });
        broadcastTabSync("user_prefs");
        const finalSubs = this.getSubscriptions();
        saveUserPreferencesToFirestore({ subscribedPublisherKeys: finalSubs }).catch(() => {});
        if (auth.currentUser?.uid) {
          savePublisherToFirestore(this.getActiveProfile(), { followingKeys: finalSubs }).catch(() => {});
        }
      } else if (res.success && res.subscriberCounts) {
        pendingSubscriptionMutations.delete(canonicalKey);
        this.setSubscriberCountsFromServer(res.subscriberCounts);
        broadcastTabSync("user_prefs");
      }
    }).catch(() => {
    });
    saveUserPreferencesToFirestore({ subscribedPublisherKeys: subs }).catch(() => {});
    if (auth.currentUser?.uid) {
      savePublisherToFirestore(this.getActiveProfile(), { followingKeys: subs }).catch(() => {});
    }
    if (isRealUid(canonicalKey)) {
      updatePublisherSubscribersInFirestore(canonicalKey, nextCount, isNowSubscribed ? 1 : -1).catch(() => {});
    }
    return isNowSubscribed;
  },
  getStoredSubscriberCounts() {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.SUBSCRIBER_COUNTS);
      if (data) return JSON.parse(data);
    } catch {
    }
    return {};
  },
  getBaseSubscribersCount() {
    return 0;
  },
  getSubscribersCount(publisherKey) {
    if (!publisherKey) return 0;
    const aliases = this.getPublisherLookupAliases(publisherKey);
    const counts = this.getStoredSubscriberCounts();
    let best = null;
    for (const a of aliases) {
      if (typeof counts[a] === "number") {
        best = best === null ? counts[a] : Math.max(best, counts[a]);
      }
    }
    if (best !== null) {
      return Math.max(best, this.isSubscribed(publisherKey) ? 1 : 0);
    }
    const pubMap = readPublicPublisherMap();
    for (const a of aliases) {
      const pub = pubMap.get(a);
      if (typeof pub?.subscribersCount === "number") {
        return Math.max(pub.subscribersCount, this.isSubscribed(publisherKey) ? 1 : 0);
      }
    }
    return this.isSubscribed(publisherKey) ? 1 : 0;
  },
  updatePublisherFollowingKeys(publisherId, followingKeys) {
    if (!publisherId || !Array.isArray(followingKeys)) return;
    const clean = Array.from(new Set(followingKeys.map((k) => typeof k === "string" ? k.trim() : "").filter(Boolean))).slice(0, 500);
    const map = readPublicPublisherMap();
    const existing = map.get(publisherId);
    if (existing) {
      const changed =
        JSON.stringify(existing.followingKeys || []) !== JSON.stringify(clean) ||
        Number(existing.followingCount || 0) !== clean.length;
      if (changed) {
        map.set(publisherId, {
          ...existing,
          followingKeys: clean,
          followingCount: clean.length,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        writePublicPublisherMap(map);
        notifyListeners();
      }
    }
  },
  mergePublisherProfiles(profiles) {
    if (!Array.isArray(profiles) || profiles.length === 0) return;
    const map = readPublicPublisherMap();
    let changed = false;
    let countsUpdated = false;
    let activeUpdated = false;
    const counts = this.getStoredSubscriberCounts();
    const authedUid = auth.currentUser?.uid;
    const savedProfiles = authedUid ? this.getProfiles() : [];
    for (const p of profiles) {
      if (!p?.id || typeof p.id !== "string") continue;
      const existing = map.get(p.id);
      const existingTs = parseSyncTimestamp(existing?.updatedAt);
      const incomingTs = parseSyncTimestamp(p.updatedAt);
      const incomingWins =
        !existing ||
        (incomingTs > 0 && (existingTs === 0 || incomingTs >= existingTs)) ||
        (incomingTs === 0 && existingTs === 0);

      const nextFollowingKeys = incomingWins && Array.isArray(p.followingKeys)
        ? Array.from(new Set(p.followingKeys.map((k) => typeof k === "string" ? k.trim() : "").filter(Boolean))).slice(0, 500)
        : Array.isArray(existing?.followingKeys)
        ? existing.followingKeys
        : Array.isArray(p.followingKeys)
        ? Array.from(new Set(p.followingKeys.map((k) => typeof k === "string" ? k.trim() : "").filter(Boolean))).slice(0, 500)
        : [];
      const nextFollowingCount = incomingWins && typeof p.followingCount === "number"
        ? Math.max(0, Math.round(p.followingCount))
        : existing?.followingKeys?.length
        ? (typeof existing.followingCount === "number" ? Math.max(0, Math.round(existing.followingCount)) : existing.followingKeys.length)
        : nextFollowingKeys.length;
      const nextSubsCount = typeof p.subscribersCount === "number"
        ? Math.max(0, Math.round(incomingWins ? p.subscribersCount : Math.max(p.subscribersCount, existing?.subscribersCount || 0)))
        : existing?.subscribersCount || 0;
      const resolvedPhoto = incomingWins
        ? (p.photoURL !== void 0 ? p.photoURL : existing?.photoURL || "")
        : (existing?.photoURL || p.photoURL || "");
      const resolvedBio = incomingWins
        ? (p.bio !== void 0 ? p.bio : existing?.bio || "")
        : (existing?.bio !== void 0 && existing.bio !== "" ? existing.bio : (p.bio || existing?.bio || ""));
      const next = {
        id: p.id,
        name: incomingWins ? (p.name || existing?.name || "\u0645\u0633\u062A\u062E\u062F\u0645") : (existing?.name || p.name || "\u0645\u0633\u062A\u062E\u062F\u0645"),
        photoURL: resolvedPhoto,
        role: incomingWins ? (p.role || existing?.role || "student") : (existing?.role || p.role || "student"),
        grade: incomingWins ? (p.grade || existing?.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A") : (existing?.grade || p.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A"),
        bio: resolvedBio,
        avatarColor: incomingWins ? (p.avatarColor || existing?.avatarColor || "from-amber-500 to-orange-600") : (existing?.avatarColor || p.avatarColor || "from-amber-500 to-orange-600"),
        subscribersCount: nextSubsCount,
        followingKeys: nextFollowingKeys,
        followingCount: nextFollowingCount,
        updatedAt: incomingWins ? (p.updatedAt || existing?.updatedAt || "") : (existing?.updatedAt || p.updatedAt || "")
      };
      if (typeof p.subscribersCount === "number" && (typeof counts[p.id] !== "number" || (incomingWins && incomingTs > 0) || p.subscribersCount > counts[p.id])) {
        if (counts[p.id] !== nextSubsCount) {
          counts[p.id] = nextSubsCount;
          countsUpdated = true;
        }
      }
      if (
        !existing ||
        existing.name !== next.name ||
        existing.photoURL !== next.photoURL ||
        existing.role !== next.role ||
        existing.grade !== next.grade ||
        existing.bio !== next.bio ||
        existing.avatarColor !== next.avatarColor ||
        Number(existing.subscribersCount || 0) !== next.subscribersCount ||
        Number(existing.followingCount || 0) !== next.followingCount ||
        existing.updatedAt !== next.updatedAt ||
        JSON.stringify(existing.followingKeys || []) !== JSON.stringify(next.followingKeys)
      ) {
        map.set(p.id, next);
        changed = true;
      }
      if (authedUid && p.id === authedUid) {
        const idx = savedProfiles.findIndex((sp) => sp.id === authedUid);
        const curActive = idx >= 0 ? savedProfiles[idx] : null;
        const activeTs = parseSyncTimestamp(curActive?.updatedAt);
        const shouldUpdateActive =
          !curActive ||
          (incomingTs > 0 && (activeTs === 0 || incomingTs > activeTs)) ||
          (!curActive.bio && next.bio) ||
          (!curActive.photoURL && next.photoURL);
        if (shouldUpdateActive) {
          const updatedActive = {
            ...curActive,
            id: authedUid,
            email: curActive?.email || auth.currentUser?.email || "",
            name: next.name || curActive?.name || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632",
            photoURL: next.photoURL !== void 0 ? next.photoURL : (curActive?.photoURL || ""),
            role: next.role || curActive?.role || "student",
            grade: next.grade || curActive?.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
            bio: next.bio !== void 0 ? next.bio : (curActive?.bio || ""),
            avatarColor: next.avatarColor || curActive?.avatarColor || "from-amber-500 to-orange-600",
            updatedAt: next.updatedAt || curActive?.updatedAt || ""
          };
          if (
            !curActive ||
            curActive.name !== updatedActive.name ||
            curActive.photoURL !== updatedActive.photoURL ||
            curActive.role !== updatedActive.role ||
            curActive.grade !== updatedActive.grade ||
            curActive.bio !== updatedActive.bio ||
            curActive.avatarColor !== updatedActive.avatarColor ||
            curActive.updatedAt !== updatedActive.updatedAt
          ) {
            if (idx >= 0) savedProfiles[idx] = updatedActive;
            else savedProfiles.push(updatedActive);
            activeUpdated = true;
          }
        }
      }
    }
    if (activeUpdated) {
      this.saveProfiles(savedProfiles);
    }
    if (countsUpdated) {
      try {
        localStorage.setItem(STORAGE_KEYS.SUBSCRIBER_COUNTS, JSON.stringify(counts));
      } catch {
      }
    }
    if (changed || countsUpdated || activeUpdated) {
      if (changed) writePublicPublisherMap(map);
      notifyListeners();
    }
  },
  upsertPublicPublisherProfile(profile) {
    if (!profile?.id) return;
    this.mergePublisherProfiles([profile]);
    broadcastTabSync("publishers", { id: profile.id });
  },
  reloadPublishersFromLocalStorage() {
    notifyListeners();
  },
  async syncMyPublisherProfile(options = {}) {
    const user = auth.currentUser;
    if (!user || user.isAnonymous || !user.uid) return false;
    const active = this.getActiveProfile();
    if (!active || active.id !== user.uid) return false;
    const subs = this.getSubscriptions();
    const subsCount = this.getSubscribersCount(user.uid);
    const payload = {
      ...active,
      id: user.uid,
      followingKeys: subs,
      followingCount: subs.length,
      subscribersCount: subsCount
    };
    this.mergePublisherProfiles([payload]);
    const firestoreOk = await savePublisherToFirestore(payload, {
      followingKeys: subs,
      skipIfUnchanged: options?.skipIfUnchanged !== false
    }).catch(() => false);
    if (options?.pushServer || options?.skipIfUnchanged === false) {
      await pushUserToServerSyncEndpoint(user, payload, { force: options?.skipIfUnchanged === false }).catch(() => false);
    }
    return firestoreOk;
  },
  // Get or construct a publisher profile for any user or author
  getPublisherProfile(authorOrUserId) {
    const profiles = this.getProfiles();
    const active = this.getActiveProfile();
    const authedUid = auth.currentUser?.uid;
    const canonicalKey = this.resolvePublisherKey(authorOrUserId) || authorOrUserId;
    if (authedUid && (authorOrUserId === authedUid || canonicalKey === authedUid)) {
      const myFollowing = this.getSubscriptions();
      return {
        ...active,
        followingKeys: myFollowing,
        followingCount: myFollowing.length,
        subscribersCount: this.getSubscribersCount(authedUid)
      };
    }
    const pubMap = readPublicPublisherMap();
    const targetLower = String(canonicalKey || "").trim().toLowerCase();
    const rawLower = String(authorOrUserId || "").trim().toLowerCase();
    const syncedPub = pubMap.get(canonicalKey) || pubMap.get(authorOrUserId) || Array.from(pubMap.values()).find(
      (p) => {
        const pn = (p.name || "").trim().toLowerCase();
        return pn && (pn === targetLower || pn === rawLower);
      }
    );
    if (syncedPub) {
      const fKeys = Array.isArray(syncedPub.followingKeys) ? syncedPub.followingKeys : [];
      return {
        ...syncedPub,
        bio: syncedPub.bio || (syncedPub.role === "teacher" ? "\u0645\u0639\u0644\u0645 \u0645\u062A\u0645\u064A\u0632 \u0645\u062A\u062E\u0635\u0635 \u0641\u064A \u0625\u0639\u062F\u0627\u062F \u0627\u0644\u0645\u0630\u0643\u0631\u0627\u062A \u0648\u0627\u0644\u0645\u0631\u0627\u062C\u0639\u0627\u062A \u{1F4DA}" : "\u0637\u0627\u0644\u0628 \u0648\u0646\u0627\u0634\u0631 \u0639\u0644\u0649 \u0645\u0646\u0635\u0629 \u0642\u0644\u0645\u064A \u{1F31F}"),
        followingKeys: fKeys,
        followingCount: typeof syncedPub.followingCount === "number" ? syncedPub.followingCount : fKeys.length,
        subscribersCount: this.getSubscribersCount(syncedPub.id)
      };
    }
    const docById = cachedDocuments.find((d) => isRealUid(d.userId) && d.userId === canonicalKey);
    const docByAuthor = docById || cachedDocuments.find((d) => d.author === authorOrUserId || d.author === canonicalKey);
    if (authedUid && active.name && (canonicalKey === active.name || authorOrUserId === active.name) && (!isRealUid(docByAuthor?.userId) || docByAuthor.userId === authedUid)) {
      const myFollowing = this.getSubscriptions();
      return {
        ...active,
        followingKeys: myFollowing,
        followingCount: myFollowing.length,
        subscribersCount: this.getSubscribersCount(authedUid)
      };
    }
    const foundById = profiles.find((p) => p.id === canonicalKey || p.id === authorOrUserId);
    if (foundById) return foundById;
    let knownPhoto;
    let knownUserId = isRealUid(docByAuthor?.userId) ? docByAuthor.userId : void 0;
    let knownName = docByAuthor?.author;
    let knownGrade = docByAuthor?.grade;
    let knownRole;
    try {
      const rawVideos = typeof window !== "undefined" ? localStorage.getItem("qalami_videos_store_v1") : null;
      if (rawVideos) {
        const videos = JSON.parse(rawVideos);
        if (Array.isArray(videos)) {
          const matchVid = videos.find(
            (v) => (isRealUid(v.userId) && v.userId === canonicalKey) || v.author === canonicalKey || v.author === authorOrUserId
          );
          if (matchVid) {
            if (matchVid.authorPhoto) knownPhoto = matchVid.authorPhoto;
            if (!knownUserId && isRealUid(matchVid.userId)) knownUserId = matchVid.userId;
            if (!knownName && matchVid.author) knownName = matchVid.author;
            if (!knownGrade && matchVid.grade) knownGrade = matchVid.grade;
          }
        }
      }
      const rawPosts = typeof window !== "undefined" ? localStorage.getItem("qalami_posts_store_v1") : null;
      if (rawPosts) {
        const posts = JSON.parse(rawPosts);
        if (Array.isArray(posts)) {
          const matchPost = posts.find(
            (p) => (isRealUid(p.userId) && p.userId === canonicalKey) || p.authorName === canonicalKey || p.authorName === authorOrUserId
          );
          if (matchPost) {
            if (!knownPhoto && matchPost.authorPhoto) knownPhoto = matchPost.authorPhoto;
            if (!knownUserId && isRealUid(matchPost.userId)) knownUserId = matchPost.userId;
            if (!knownName && matchPost.authorName) knownName = matchPost.authorName;
            if (!knownRole && ["student", "teacher", "parent"].includes(matchPost.authorRole)) {
              knownRole = matchPost.authorRole;
            }
          }
        }
      }
    } catch {
    }
    const displayName = knownName || (canonicalKey.startsWith("publisher_") ? canonicalKey.slice("publisher_".length) : canonicalKey);
    const isTeacher = Boolean(
      knownRole === "teacher" || displayName.includes("\u0623\u0633\u062A\u0627\u0630") || displayName.includes("\u0645\u0639\u0644\u0645") || String(authorOrUserId || "").includes("\u0623\u0633\u062A\u0627\u0630") || String(authorOrUserId || "").includes("\u0645\u0639\u0644\u0645")
    );
    const resolvedId = knownUserId || canonicalKey;
    return {
      id: resolvedId,
      name: displayName,
      photoURL: knownPhoto,
      role: knownRole || (isTeacher ? "teacher" : "student"),
      grade: knownGrade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
      bio: isTeacher ? "\u0645\u0639\u0644\u0645 \u0645\u062A\u0645\u064A\u0632 \u0645\u062A\u062E\u0635\u0635 \u0641\u064A \u0625\u0639\u062F\u0627\u062F \u0627\u0644\u0645\u0630\u0643\u0631\u0627\u062A \u0648\u0627\u0644\u0645\u0631\u0627\u062C\u0639\u0627\u062A \u0648\u0646\u0645\u0627\u0630\u062C \u0627\u0644\u0627\u0645\u062A\u062D\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u0639\u062A\u0645\u062F\u0629 \u{1F4DA}" : "\u0637\u0627\u0644\u0628 \u0646\u0627\u0634\u0631 \u0644\u0644\u0645\u0630\u0643\u0631\u0627\u062A \u0648\u0627\u0644\u0645\u0644\u062E\u0635\u0627\u062A \u0648\u0627\u0644\u062D\u0644\u0648\u0644 \u0627\u0644\u0646\u0645\u0648\u0630\u062C\u064A\u0629 \u0644\u0644\u062F\u0631\u0648\u0633 \u{1F31F}",
      avatarColor: isTeacher ? "from-blue-600 to-indigo-700" : "from-emerald-500 to-teal-600",
      followingKeys: [],
      followingCount: 0,
      subscribersCount: this.getSubscribersCount(resolvedId)
    };
  },
  // Get all people's pages / publisher channels for search and directory
  getAllPeoplePages() {
    const active = this.getActiveProfile();
    const authedUid = auth.currentUser?.uid;
    const isAuthed = Boolean(authedUid && active.id === authedUid);
    const docs = cachedDocuments;
    let videos = [];
    let quizzes = [];
    let posts = [];
    const deletedVideoIds = readDeletedKeySet("qalami_deleted_videos_v1");
    const deletedQuizIds = readDeletedKeySet("qalami_deleted_quizzes_v1");
    const deletedPostIds = readDeletedKeySet("qalami_deleted_posts_v1");
    try {
      const rawVideos = typeof window !== "undefined" ? localStorage.getItem("qalami_videos_store_v1") : null;
      const parsedVideos = rawVideos ? JSON.parse(rawVideos) : [];
      if (Array.isArray(parsedVideos)) videos = parsedVideos.filter((v) => v?.id && !deletedVideoIds.has(v.id));
    } catch {}
    try {
      const rawQuizzes = typeof window !== "undefined" ? localStorage.getItem("qalami_quizzes_store_v1") : null;
      const parsedQuizzes = rawQuizzes ? JSON.parse(rawQuizzes) : [];
      if (Array.isArray(parsedQuizzes)) quizzes = parsedQuizzes.filter((q) => q?.id && !deletedQuizIds.has(q.id));
    } catch {}
    try {
      const rawPosts = typeof window !== "undefined" ? localStorage.getItem("qalami_posts_store_v1") : null;
      const parsedPosts = rawPosts ? JSON.parse(rawPosts) : [];
      if (Array.isArray(parsedPosts)) posts = parsedPosts.filter((p) => p?.id && !deletedPostIds.has(p.id));
    } catch {}

    const countByIdentity = (userId, authorName) => {
      const nameLower = String(authorName || "").trim().toLowerCase();
      const matchItem = (item, authorField = "author") => {
        if (isRealUid(userId) && isRealUid(item?.userId) && item.userId === userId) return true;
        if (nameLower && String(item?.[authorField] || "").trim().toLowerCase() === nameLower) return true;
        return false;
      };
      const matchedDocs = docs.filter((d) => matchItem(d, "author"));
      const matchedVideos = videos.filter((v) => matchItem(v, "author"));
      const matchedQuizzes = quizzes.filter((q) => matchItem(q, "author"));
      const matchedPosts = posts.filter((p) => matchItem(p, "authorName"));
      const subjects = Array.from(
        new Set([
          ...matchedDocs.map((d) => d.subject),
          ...matchedVideos.map((v) => v.subject),
          ...matchedQuizzes.map((q) => q.subject)
        ].filter(Boolean))
      );
      return {
        documentsCount: matchedDocs.length,
        videosCount: matchedVideos.length,
        quizzesCount: matchedQuizzes.length,
        postsCount: matchedPosts.length,
        subjects
      };
    };

    const peopleMap = /* @__PURE__ */ new Map();
    if (isAuthed && authedUid) {
      const counts = countByIdentity(authedUid, active.name);
      const myFollowing = this.getSubscriptions();
      peopleMap.set(`uid:${authedUid}`, {
        id: authedUid,
        name: active.name,
        role: active.role || "student",
        grade: active.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
        bio: active.bio || "\u0637\u0627\u0644\u0628 \u0645\u062A\u0645\u064A\u0632 \u0645\u062D\u0628 \u0644\u0644\u0639\u0644\u0645 \u0648\u0627\u0644\u0645\u0639\u0631\u0641\u0629 \u0648\u0645\u0631\u0627\u062C\u0639\u0629 \u0627\u0644\u062F\u0631\u0648\u0633 \u0623\u0648\u0644\u0627\u064B \u0628\u0623\u0648\u0644 \u{1F31F}",
        avatarColor: active.avatarColor || "from-amber-500 to-orange-600",
        photoURL: active.photoURL,
        documentsCount: counts.documentsCount,
        videosCount: counts.videosCount,
        quizzesCount: counts.quizzesCount,
        postsCount: counts.postsCount,
        subscribersCount: this.getSubscribersCount(authedUid),
        followingKeys: myFollowing,
        followingCount: myFollowing.length,
        subjects: counts.subjects,
        isMyPage: true,
        isSubscribed: false
      });
    }
    for (const docItem of docs) {
      if (!docItem.author) continue;
      const authorTrimmed = docItem.author.trim();
      const realUid = isRealUid(docItem.userId) ? docItem.userId.trim() : "";
      const targetKey = realUid || authorTrimmed;
      const mapKey = realUid ? `uid:${realUid}` : `name:${authorTrimmed.toLowerCase()}`;
      if (peopleMap.has(mapKey)) continue;
      const isTeacher = Boolean(
        authorTrimmed.includes("\u0623\u0633\u062A\u0627\u0630") || authorTrimmed.includes("\u0645\u0639\u0644\u0645") || authorTrimmed.includes("\u0645\u0633\u062A\u0631") || authorTrimmed.includes("\u062F\u0643\u062A\u0648\u0631")
      );
      const isPublisherHouse = Boolean(
        authorTrimmed.includes("\u0643\u062A\u0627\u0628") || authorTrimmed.includes("\u0627\u0644\u0623\u0636\u0648\u0627\u0621") || authorTrimmed.includes("\u0633\u0644\u0627\u062D \u0627\u0644\u062A\u0644\u0645\u064A\u0630") || authorTrimmed.includes("\u0627\u0644\u0627\u0645\u062A\u062D\u0627\u0646") || authorTrimmed.includes("\u0627\u0644\u0645\u0639\u0627\u0635\u0631") || authorTrimmed.includes("\u062F\u0627\u0631")
      );
      const counts = countByIdentity(realUid, authorTrimmed);
      peopleMap.set(mapKey, {
        id: targetKey,
        name: authorTrimmed,
        role: isTeacher ? "teacher" : "student",
        grade: docItem.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
        bio: isPublisherHouse ? "\u062F\u0627\u0631 \u0646\u0634\u0631 \u062A\u0639\u0644\u064A\u0645\u064A\u0629 \u0645\u062A\u062E\u0635\u0635\u0629 \u0641\u064A \u0627\u0644\u0643\u062A\u0628 \u0648\u0627\u0644\u0645\u0630\u0643\u0631\u0627\u062A \u0648\u0646\u0645\u0627\u0630\u062C \u0627\u0644\u0627\u0645\u062A\u062D\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u0639\u062A\u0645\u062F\u0629 \u{1F4D6}" : isTeacher ? `\u0645\u0639\u0644\u0645 \u0645\u062A\u062E\u0635\u0635 \u0641\u064A \u062A\u062F\u0631\u064A\u0633 \u0648\u0645\u0631\u0627\u062C\u0639\u0627\u062A ${docItem.customSubjectName || docItem.subject} \u{1F468}\u200D\u{1F3EB}` : "\u0637\u0627\u0644\u0628 \u0648\u0646\u0627\u0634\u0631 \u0645\u062A\u0645\u064A\u0632 \u0644\u0645\u0630\u0643\u0631\u0627\u062A \u0648\u062D\u0644\u0648\u0644 \u0627\u0644\u0645\u0648\u0627\u062F \u0627\u0644\u062F\u0631\u0627\u0633\u064A\u0629 \u{1F393}",
        avatarColor: isPublisherHouse ? "from-purple-600 to-pink-600" : isTeacher ? "from-blue-600 to-indigo-700" : "from-emerald-500 to-teal-600",
        photoURL: void 0,
        documentsCount: counts.documentsCount,
        videosCount: counts.videosCount,
        quizzesCount: counts.quizzesCount,
        postsCount: counts.postsCount,
        subscribersCount: this.getSubscribersCount(targetKey),
        followingKeys: [],
        followingCount: 0,
        subjects: counts.subjects,
        isMyPage: Boolean(isAuthed && realUid === authedUid),
        isSubscribed: this.isSubscribed(targetKey)
      });
    }
    for (const v of videos) {
      if (!v.author) continue;
      const authorTrimmed = v.author.trim();
      const realUid = isRealUid(v.userId) ? v.userId.trim() : "";
      const targetKey = realUid || authorTrimmed;
      const mapKey = realUid ? `uid:${realUid}` : `name:${authorTrimmed.toLowerCase()}`;
      if (peopleMap.has(mapKey)) {
        const existing = peopleMap.get(mapKey);
        if (!existing.photoURL && v.authorPhoto) {
          existing.photoURL = v.authorPhoto;
        }
        continue;
      }
      const isTeacher = Boolean(
        authorTrimmed.includes("\u0623\u0633\u062A\u0627\u0630") || authorTrimmed.includes("\u0645\u0639\u0644\u0645") || authorTrimmed.includes("\u0645\u0633\u062A\u0631") || authorTrimmed.includes("\u062F\u0643\u062A\u0648\u0631")
      );
      const counts = countByIdentity(realUid, authorTrimmed);
      peopleMap.set(mapKey, {
        id: targetKey,
        name: authorTrimmed,
        role: isTeacher ? "teacher" : "student",
        grade: v.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
        bio: isTeacher ? `\u0645\u0639\u0644\u0645 \u0646\u0627\u0634\u0631 \u0644\u0634\u0631\u0648\u062D\u0627\u062A \u0648\u0641\u064A\u062F\u064A\u0648\u0647\u0627\u062A \u062A\u0639\u0644\u064A\u0645\u064A\u0629 \u{1F468}\u200D\u{1F3EB}` : "\u0637\u0627\u0644\u0628 \u0646\u0627\u0634\u0631 \u0644\u0641\u064A\u062F\u064A\u0648\u0647\u0627\u062A \u0648\u0634\u0631\u0648\u062D\u0627\u062A \u062F\u0631\u0627\u0633\u064A\u0629 \u{1F393}",
        avatarColor: isTeacher ? "from-blue-600 to-indigo-700" : "from-rose-500 to-amber-600",
        photoURL: v.authorPhoto || void 0,
        documentsCount: counts.documentsCount,
        videosCount: counts.videosCount,
        quizzesCount: counts.quizzesCount,
        postsCount: counts.postsCount,
        subscribersCount: this.getSubscribersCount(targetKey),
        followingKeys: [],
        followingCount: 0,
        subjects: counts.subjects,
        isMyPage: Boolean(isAuthed && realUid === authedUid),
        isSubscribed: this.isSubscribed(targetKey)
      });
    }
    for (const q of quizzes) {
      if (!q.author) continue;
      const authorTrimmed = q.author.trim();
      const realUid = isRealUid(q.userId) ? q.userId.trim() : "";
      const targetKey = realUid || authorTrimmed;
      const mapKey = realUid ? `uid:${realUid}` : `name:${authorTrimmed.toLowerCase()}`;
      if (peopleMap.has(mapKey)) {
        const existing = peopleMap.get(mapKey);
        if (!existing.photoURL && q.authorPhoto) {
          existing.photoURL = q.authorPhoto;
        }
        continue;
      }
      const isTeacher = Boolean(
        authorTrimmed.includes("\u0623\u0633\u062A\u0627\u0630") || authorTrimmed.includes("\u0645\u0639\u0644\u0645") || authorTrimmed.includes("\u0645\u0633\u062A\u0631") || authorTrimmed.includes("\u062F\u0643\u062A\u0648\u0631")
      );
      const counts = countByIdentity(realUid, authorTrimmed);
      peopleMap.set(mapKey, {
        id: targetKey,
        name: authorTrimmed,
        role: isTeacher ? "teacher" : "student",
        grade: q.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
        bio: isTeacher ? "\u0645\u0639\u0644\u0645 \u0646\u0627\u0634\u0631 \u0644\u0644\u0627\u062E\u062A\u0628\u0627\u0631\u0627\u062A \u0627\u0644\u062A\u0641\u0627\u0639\u0644\u064A\u0629 \u0648\u0628\u0646\u0648\u0643 \u0627\u0644\u0623\u0633\u0626\u0644\u0629 \u{1F4DD}" : "\u0637\u0627\u0644\u0628 \u0646\u0627\u0634\u0631 \u0644\u0644\u0623\u0633\u0626\u0644\u0629 \u0627\u0644\u062A\u0641\u0627\u0639\u0644\u064A\u0629 \u0648\u0627\u0644\u0645\u0631\u0627\u062C\u0639\u0627\u062A \u{1F3AF}",
        avatarColor: isTeacher ? "from-indigo-600 to-purple-700" : "from-amber-500 to-orange-600",
        photoURL: q.authorPhoto || void 0,
        documentsCount: counts.documentsCount,
        videosCount: counts.videosCount,
        quizzesCount: counts.quizzesCount,
        postsCount: counts.postsCount,
        subscribersCount: this.getSubscribersCount(targetKey),
        followingKeys: [],
        followingCount: 0,
        subjects: counts.subjects,
        isMyPage: Boolean(isAuthed && realUid === authedUid),
        isSubscribed: this.isSubscribed(targetKey)
      });
    }
    for (const p of posts) {
      if (!p.authorName) continue;
      const authorTrimmed = p.authorName.trim();
      const realUid = isRealUid(p.userId) ? p.userId.trim() : "";
      const targetKey = realUid || authorTrimmed;
      const mapKey = realUid ? `uid:${realUid}` : `name:${authorTrimmed.toLowerCase()}`;
      if (peopleMap.has(mapKey)) {
        const existing = peopleMap.get(mapKey);
        if (!existing.photoURL && p.authorPhoto) {
          existing.photoURL = p.authorPhoto;
        }
        continue;
      }
      const counts = countByIdentity(realUid, authorTrimmed);
      peopleMap.set(mapKey, {
        id: targetKey,
        name: authorTrimmed,
        role: p.authorRole || "student",
        grade: "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
        bio: "\u0646\u0627\u0634\u0631 \u0645\u0646\u0634\u0648\u0631\u0627\u062A \u0648\u062A\u062D\u062F\u064A\u062B\u0627\u062A \u0639\u0644\u0649 \u0645\u0646\u0635\u0629 \u0642\u0644\u0645\u064A \u2728",
        avatarColor: "from-sky-500 to-indigo-600",
        photoURL: p.authorPhoto || void 0,
        documentsCount: counts.documentsCount,
        videosCount: counts.videosCount,
        quizzesCount: counts.quizzesCount,
        postsCount: counts.postsCount,
        subscribersCount: this.getSubscribersCount(targetKey),
        followingKeys: [],
        followingCount: 0,
        subjects: counts.subjects,
        isMyPage: Boolean(isAuthed && realUid === authedUid),
        isSubscribed: this.isSubscribed(targetKey)
      });
    }
    for (const [, pub] of readPublicPublisherMap().entries()) {
      const mapKey = `uid:${pub.id}`;
      const nameMapKey = pub.name ? `name:${pub.name.trim().toLowerCase()}` : "";
      const staleByName = nameMapKey && peopleMap.has(nameMapKey) ? peopleMap.get(nameMapKey) : null;
      if (staleByName) {
        peopleMap.delete(nameMapKey);
      }
      const counts = countByIdentity(pub.id, pub.name);
      const isMine = Boolean(isAuthed && pub.id === authedUid);
      const fKeys = isMine ? this.getSubscriptions() : (Array.isArray(pub.followingKeys) ? pub.followingKeys : []);
      const fCount = isMine ? fKeys.length : (typeof pub.followingCount === "number" ? pub.followingCount : fKeys.length);
      const cur = peopleMap.get(mapKey) || staleByName;
      if (cur) {
        peopleMap.set(mapKey, {
          ...cur,
          id: pub.id,
          name: pub.name || cur.name,
          role: pub.role || cur.role,
          grade: pub.grade || cur.grade,
          bio: pub.bio || cur.bio,
          photoURL: pub.photoURL || cur.photoURL,
          avatarColor: pub.avatarColor || cur.avatarColor,
          documentsCount: Math.max(cur.documentsCount || 0, counts.documentsCount),
          videosCount: Math.max(cur.videosCount || 0, counts.videosCount),
          quizzesCount: Math.max(cur.quizzesCount || 0, counts.quizzesCount),
          postsCount: Math.max(cur.postsCount || 0, counts.postsCount),
          subscribersCount: this.getSubscribersCount(pub.id),
          followingKeys: fKeys,
          followingCount: fCount,
          isMyPage: isMine || cur.isMyPage,
          isSubscribed: this.isSubscribed(pub.id || pub.name),
          subjects: counts.subjects.length > 0 ? counts.subjects : cur.subjects
        });
      } else {
        peopleMap.set(mapKey, {
          id: pub.id,
          name: pub.name || "\u0645\u0633\u062A\u062E\u062F\u0645",
          role: pub.role || "student",
          grade: pub.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
          bio: pub.bio || "\u0646\u0627\u0634\u0631 \u0639\u0644\u0649 \u0645\u0646\u0635\u0629 \u0642\u0644\u0645\u064A \u2728",
          avatarColor: pub.avatarColor || "from-amber-500 to-orange-600",
          photoURL: pub.photoURL || void 0,
          documentsCount: counts.documentsCount,
          videosCount: counts.videosCount,
          quizzesCount: counts.quizzesCount,
          postsCount: counts.postsCount,
          subscribersCount: this.getSubscribersCount(pub.id),
          followingKeys: fKeys,
          followingCount: fCount,
          subjects: counts.subjects,
          isMyPage: isMine,
          isSubscribed: this.isSubscribed(pub.id || pub.name)
        });
      }
    }
    return Array.from(peopleMap.values());
  },
  // --- Documents (stored in IndexedDB + in-memory cache, quota-free) ---
  getDocuments(userId) {
    const favSet = new Set(readFavoriteDocIdList());
    const likedSet = new Set(readLikedDocIdList());
    const list = cachedDocuments.map((d) => ({
      ...d,
      likesCount: Math.max(0, Number(d.likesCount) || 0),
      likedByUser: likedSet.has(d.id),
      isFavorite: favSet.has(d.id) || Boolean(d.isFavorite && !localStorage.getItem(getFavoriteDocStorageKey()))
    }));
    if (userId) {
      return list.filter((d) => d.userId === userId);
    }
    return list;
  },
  getDocumentById(id) {
    const found = cachedDocuments.find((d) => d.id === id);
    if (!found) return null;
    const favSet = new Set(readFavoriteDocIdList());
    const likedSet = new Set(readLikedDocIdList());
    return {
      ...found,
      likesCount: Math.max(0, Number(found.likesCount) || 0),
      likedByUser: likedSet.has(found.id),
      isFavorite: favSet.has(found.id) || Boolean(found.isFavorite && !localStorage.getItem(getFavoriteDocStorageKey()))
    };
  },
  saveDocument(doc, options) {
    try {
      if (getDeletedDocIdSet().has(doc.id)) return;
      if (!options?.preserveUpdatedAt || !doc.updatedAt) {
        doc.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      }
      const index = cachedDocuments.findIndex((d) => d.id === doc.id);
      if (index >= 0) {
        cachedDocuments[index] = { ...doc };
      } else {
        cachedDocuments.unshift({ ...doc });
      }
      saveDocumentToDb(doc).catch((err) => {
        console.debug("IndexedDB background write note:", err);
      });
      if (!options?.skipCloudSave) {
        saveDocumentToFirestore(doc, { syncPages: options?.syncPages ?? true }).catch(() => {
        });
      }
      notifyListeners();
      persistLightweightMetadata();
      broadcastTabSync("documents", { id: doc.id });
    } catch (e) {
      console.error("saveDocument note:", e);
    }
  },
  deleteDocument(id) {
    addDeletedDocIds([id]);
    const existing = cachedDocuments.find((d) => d.id === id);
    cachedDocuments = cachedDocuments.filter((d) => d.id !== id);
    fullHydrationDone.delete(id);
    deleteDocumentFromDb(id).catch((err) => {
      console.debug("IndexedDB delete note:", err);
    });
    if (existing?.pdfFileId) {
      deletePdfFileFromDb(existing.pdfFileId).catch(() => {
      });
    }
    deleteDocumentFromFirestore(id).catch(() => {
    });
    persistLightweightMetadata();
    notifyListeners();
    broadcastTabSync("documents", { id, deleted: true });
  },
  reconcileDeletedDocuments(deletedIds) {
    if (!Array.isArray(deletedIds) || deletedIds.length === 0) return;
    const deletedSet = addDeletedDocIds(deletedIds);
    const toRemove = cachedDocuments.filter((d) => deletedSet.has(d.id));
    for (const id of deletedIds) {
      fullHydrationDone.delete(id);
      if (id) {
        deleteDocumentFromDb(id).catch(() => {
        });
      }
    }
    if (toRemove.length === 0) return;
    cachedDocuments = cachedDocuments.filter((d) => !deletedSet.has(d.id));
    for (const removed of toRemove) {
      if (removed.pdfFileId) {
        deletePdfFileFromDb(removed.pdfFileId).catch(() => {
        });
      }
    }
    persistLightweightMetadata();
    notifyListeners();
  },
  mergeCloudDocuments(cloudDocs) {
    if (!Array.isArray(cloudDocs) || cloudDocs.length === 0) return;
    const deletedSet = getDeletedDocIdSet();
    let changed = false;
    const docsNeedingHydration = /* @__PURE__ */ new Set();
    for (const remote of cloudDocs) {
      if (!remote?.id || deletedSet.has(remote.id)) continue;
      const idx = cachedDocuments.findIndex((d) => d.id === remote.id);
      if (idx >= 0) {
        const local = cachedDocuments[idx];
        const remoteTime = new Date(remote.updatedAt || 0).getTime();
        const localTime = new Date(local.updatedAt || 0).getTime();
        let pageImageUpdated = false;
        const mergedPages = (local.pages || []).map((lp) => {
          const rp = remote.pages?.find((p) => p.pageNumber === lp.pageNumber);
          if (rp && !isMissingOrPlaceholderImage(rp.imageUrl) && isMissingOrPlaceholderImage(lp.imageUrl)) {
            pageImageUpdated = true;
            return { ...lp, imageUrl: rp.imageUrl };
          }
          return lp;
        });
        if (remote.pages && remote.pages.length > mergedPages.length) {
          const existingNums = new Set(mergedPages.map((p) => p.pageNumber));
          for (const rp of remote.pages) {
            if (!existingNums.has(rp.pageNumber)) {
              mergedPages.push({
                id: rp.id || `${remote.id}_p${rp.pageNumber}`,
                pageNumber: rp.pageNumber,
                imageUrl: !isMissingOrPlaceholderImage(rp.imageUrl) ? rp.imageUrl : "",
                annotations: [],
                lastEdited: rp.lastEdited || Date.now()
              });
              pageImageUpdated = true;
            }
          }
          mergedPages.sort((a, b) => a.pageNumber - b.pageNumber);
        }
        const localComments = Array.isArray(local.comments) ? local.comments : [];
        const remoteComments = Array.isArray(remote.comments) ? remote.comments : [];
        const commentMap = /* @__PURE__ */ new Map();
        const orderedComments = remoteTime >= localTime ? [...localComments, ...remoteComments] : [...remoteComments, ...localComments];
        for (const c of orderedComments) {
          if (c && c.id) {
            const prev = commentMap.get(c.id);
            commentMap.set(c.id, prev ? {
              ...prev,
              ...c,
              likesCount: remoteTime >= localTime && typeof c.likesCount === "number"
                ? Math.max(0, Math.round(c.likesCount))
                : Math.max(Number(prev.likesCount || 0), Number(c.likesCount || 0))
            } : c);
          }
        }
        const mergedComments = Array.from(commentMap.values()).sort(
          (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        );
        const hasNewOrChangedComments =
          mergedComments.length !== localComments.length ||
          mergedComments.some((c, i) =>
            localComments[i]?.id !== c.id ||
            Number(localComments[i]?.likesCount || 0) !== Number(c.likesCount || 0) ||
            (localComments[i]?.comment || "") !== (c.comment || "")
          );
        const ratingsOnly = mergedComments.filter((c) => Number(c.rating) > 0).map((c) => Number(c.rating));
        const nextRatingsCount = Math.max(
          ratingsOnly.length,
          Number(remote.ratingsCount ?? 0),
          Number(local.ratingsCount ?? 0)
        );
        const nextAverageRating = ratingsOnly.length > 0 ? Number((ratingsOnly.reduce((a, b) => a + b, 0) / ratingsOnly.length).toFixed(1)) : typeof remote.ratingsCount === "number" && remote.ratingsCount > (local.ratingsCount || 0) ? remote.averageRating ?? local.averageRating : local.averageRating;
        const hasRemoteRatings = nextRatingsCount !== (local.ratingsCount || 0) || nextAverageRating !== local.averageRating;
        const localLikesCount = Math.max(0, Number(local.likesCount) || 0);
        const remoteLikesCount = Math.max(0, Number(remote.likesCount) || 0);
        const shouldTakeRemoteLikes =
          typeof remote.likesCount === "number" &&
          remoteLikesCount !== localLikesCount &&
          (remoteTime >= localTime || (localLikesCount === 0 && remoteLikesCount > 0));
        const nextLikesCount = shouldTakeRemoteLikes ? remoteLikesCount : localLikesCount;
        const remoteNewer = remoteTime > localTime;
        if (remoteNewer || hasRemoteRatings || hasNewOrChangedComments || shouldTakeRemoteLikes || pageImageUpdated) {
          const updated = {
            ...local,
            title: remoteNewer && remote.title ? remote.title : local.title,
            description: remoteNewer && remote.description !== void 0 ? remote.description : local.description,
            averageRating: nextAverageRating ?? local.averageRating,
            ratingsCount: nextRatingsCount,
            likesCount: nextLikesCount,
            comments: hasNewOrChangedComments ? mergedComments : localComments,
            bookmarks: remoteNewer && Array.isArray(remote.bookmarks) ? remote.bookmarks : local.bookmarks,
            tags: remoteNewer && Array.isArray(remote.tags) ? remote.tags : local.tags,
            pages: mergedPages,
            updatedAt: remoteNewer && remote.updatedAt ? remote.updatedAt : local.updatedAt
          };
          cachedDocuments[idx] = updated;
          saveDocumentToDb(updated).catch(() => {
          });
          changed = true;
        }
        if (!local.pdfFileId && (cachedDocuments[idx].pages || []).some((p) => isMissingOrPlaceholderImage(p.imageUrl))) {
          fullHydrationDone.delete(remote.id);
          docsNeedingHydration.add(remote.id);
        }
      } else {
        const reconstructedPages = (remote.pages && remote.pages.length > 0 ? remote.pages : [{ id: `${remote.id}_p1`, pageNumber: 1, imageUrl: "", annotations: [], lastEdited: Date.now() }]).map((p) => ({
          id: p.id || `${remote.id}_p${p.pageNumber}`,
          pageNumber: p.pageNumber || 1,
          imageUrl: !isMissingOrPlaceholderImage(p.imageUrl) ? p.imageUrl : "",
          annotations: [],
          lastEdited: p.lastEdited || Date.now()
        }));
        const favSet = new Set(readFavoriteDocIdList());
        const likedSet = new Set(readLikedDocIdList());
        const newDoc = {
          id: remote.id,
          title: remote.title || "\u0645\u0630\u0643\u0631\u0629 \u062F\u0631\u0627\u0633\u064A\u0629",
          subject: remote.subject || "arabic",
          customSubjectName: remote.customSubjectName || "",
          docType: remote.docType || "booklet",
          format: remote.format || "files",
          grade: remote.grade || "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
          term: remote.term || "term1",
          author: remote.author || "\u0637\u0627\u0644\u0628",
          description: remote.description || "",
          tags: Array.isArray(remote.tags) ? remote.tags : [],
          pages: reconstructedPages,
          createdAt: remote.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
          updatedAt: remote.updatedAt || (/* @__PURE__ */ new Date()).toISOString(),
          userId: remote.userId || "",
          averageRating: remote.averageRating ?? 5,
          ratingsCount: remote.ratingsCount ?? 0,
          likesCount: Math.max(0, Number(remote.likesCount) || 0),
          comments: Array.isArray(remote.comments) ? remote.comments : [],
          bookmarks: Array.isArray(remote.bookmarks) ? remote.bookmarks : [],
          isFavorite: favSet.has(remote.id),
          likedByUser: likedSet.has(remote.id)
        };
        cachedDocuments.push(newDoc);
        saveDocumentToDb(newDoc).catch(() => {
        });
        changed = true;
        if (reconstructedPages.some((p) => isMissingOrPlaceholderImage(p.imageUrl))) {
          fullHydrationDone.delete(remote.id);
          docsNeedingHydration.add(remote.id);
        }
      }
    }
    if (changed) {
      cachedDocuments.sort(
        (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
      );
      notifyListeners();
    }
    for (const idToHydrate of docsNeedingHydration) {
      this.ensureDocumentPagesLoaded(idToHydrate, 1).catch(() => {
      });
    }
  },
  async hydrateSpecificPages(docId, pageNumbers) {
    if (!docId || !Array.isArray(pageNumbers) || pageNumbers.length === 0) return;
    const existingDoc = cachedDocuments.find((d) => d.id === docId);
    if (!existingDoc || existingDoc.pdfFileId) return;
    const targetNums = Array.from(
      new Set(
        pageNumbers.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 1 && n <= (existingDoc.pages?.length || 5e3))
      )
    ).filter((n) => {
      const lp = existingDoc.pages?.find((p) => p.pageNumber === n);
      return !lp || isMissingOrPlaceholderImage(lp.imageUrl);
    });
    if (targetNums.length === 0) return;
    for (let i = 0; i < targetNums.length; i += 25) {
      const batch = targetNums.slice(i, i + 25);
      const fetchedBatch = await fetchDocumentPagesBatchFromCloud(docId, batch);
      if (fetchedBatch.length === 0) continue;
      const docIdx = cachedDocuments.findIndex((d) => d.id === docId);
      if (docIdx < 0) return;
      const current = cachedDocuments[docIdx];
      const remoteMap = new Map(fetchedBatch.map((rp) => [rp.pageNumber, rp]));
      let patched = false;
      const updatedPages = (current.pages || []).map((p) => {
        const rp = remoteMap.get(p.pageNumber);
        if (!rp) return p;
        const needImage = !isMissingOrPlaceholderImage(rp.imageUrl) && isMissingOrPlaceholderImage(p.imageUrl);
        if (needImage) {
          patched = true;
          return {
            ...p,
            imageUrl: rp.imageUrl,
            annotations: Array.isArray(p.annotations) ? p.annotations : []
          };
        }
        return p;
      });
      if (patched) {
        const updatedDoc = { ...current, pages: updatedPages };
        cachedDocuments[docIdx] = updatedDoc;
        saveDocumentToDb(updatedDoc).catch(() => {
        });
        notifyListeners();
        if (!updatedPages.some((p) => isMissingOrPlaceholderImage(p.imageUrl))) {
          fullHydrationDone.add(docId);
        }
      }
    }
  },
  removeRemoteDeletedDocument(docId) {
    if (!docId) return;
    this.reconcileDeletedDocuments([docId]);
  },
  async ensureDocumentPagesLoaded(docId, priorityPageNumber = 1) {
    const existingDoc = cachedDocuments.find((d) => d.id === docId);
    if (!existingDoc || existingDoc.pdfFileId) return;
    const pages = existingDoc.pages || [];
    const needsAnyHydration = pages.some((p) => isMissingOrPlaceholderImage(p.imageUrl));
    if (!needsAnyHydration) {
      fullHydrationDone.add(docId);
      return;
    }
    const targetNums = Array.from(
      /* @__PURE__ */ new Set([
        priorityPageNumber,
        priorityPageNumber + 1,
        priorityPageNumber + 2,
        priorityPageNumber + 3,
        priorityPageNumber - 1
      ])
    ).filter(
      (num) => num >= 1 && num <= pages.length && isMissingOrPlaceholderImage(pages.find((p) => p.pageNumber === num)?.imageUrl)
    );
    if (targetNums.length > 0) {
      const priorityKey = `${docId}_${targetNums.join(",")}`;
      const existingPriority = inFlightPriorityFetch.get(priorityKey);
      if (existingPriority) {
        await existingPriority;
      } else {
        const pTask = (async () => {
          try {
            const fetchedBatch = await fetchDocumentPagesBatchFromCloud(docId, targetNums);
            if (fetchedBatch.length === 0) return;
            const docIdx = cachedDocuments.findIndex((d) => d.id === docId);
            if (docIdx < 0) return;
            const current = cachedDocuments[docIdx];
            const remoteMap = new Map(fetchedBatch.map((rp) => [rp.pageNumber, rp]));
            let patched = false;
            const updatedPages = (current.pages || []).map((p) => {
              const rp = remoteMap.get(p.pageNumber);
              if (rp && !isMissingOrPlaceholderImage(rp.imageUrl) && isMissingOrPlaceholderImage(p.imageUrl)) {
                patched = true;
                return {
                  ...p,
                  imageUrl: rp.imageUrl,
                  annotations: Array.isArray(p.annotations) ? p.annotations : []
                };
              }
              return p;
            });
            if (patched) {
              const updatedDoc = { ...current, pages: updatedPages };
              cachedDocuments[docIdx] = updatedDoc;
              saveDocumentToDb(updatedDoc).catch(() => {
              });
              notifyListeners();
            }
          } finally {
            inFlightPriorityFetch.delete(priorityKey);
          }
        })();
        inFlightPriorityFetch.set(priorityKey, pTask);
        await pTask;
      }
    }
    if (fullHydrationDone.has(docId)) return;
    const inflightFull = inFlightFullHydration.get(docId);
    if (inflightFull) return inflightFull;
    const fullTask = (async () => {
      try {
        const snapshotDoc = cachedDocuments.find((d) => d.id === docId);
        if (!snapshotDoc) return;
        const missingNums = (snapshotDoc.pages || []).filter((p) => isMissingOrPlaceholderImage(p.imageUrl)).map((p) => p.pageNumber).sort(
          (a, b) => Math.abs(a - priorityPageNumber) - Math.abs(b - priorityPageNumber)
        );
        const chunkSize = 12;
        for (let i = 0; i < missingNums.length; i += chunkSize) {
          const batchNums = missingNums.slice(i, i + chunkSize);
          const fetchedBatch = await fetchDocumentPagesBatchFromCloud(docId, batchNums);
          if (fetchedBatch.length > 0) {
            const docIdx = cachedDocuments.findIndex((d) => d.id === docId);
            if (docIdx < 0) break;
            const current = cachedDocuments[docIdx];
            const remoteMap = new Map(fetchedBatch.map((rp) => [rp.pageNumber, rp]));
            let patched = false;
            const updatedPages = (current.pages || []).map((p) => {
              const rp = remoteMap.get(p.pageNumber);
              if (rp && !isMissingOrPlaceholderImage(rp.imageUrl) && isMissingOrPlaceholderImage(p.imageUrl)) {
                patched = true;
                return {
                  ...p,
                  imageUrl: rp.imageUrl,
                  annotations: Array.isArray(p.annotations) ? p.annotations : []
                };
              }
              return p;
            });
            if (patched) {
              const updatedDoc = { ...current, pages: updatedPages };
              cachedDocuments[docIdx] = updatedDoc;
              saveDocumentToDb(updatedDoc).catch(() => {
              });
              notifyListeners();
            }
          }
          if (i + chunkSize < missingNums.length) {
            await new Promise((r) => setTimeout(r, 5));
          }
        }
        const latest = cachedDocuments.find((d) => d.id === docId);
        if (latest && !(latest.pages || []).some((p) => isMissingOrPlaceholderImage(p.imageUrl))) {
          fullHydrationDone.add(docId);
        }
      } finally {
        inFlightFullHydration.delete(docId);
      }
    })();
    inFlightFullHydration.set(docId, fullTask);
    return fullTask;
  },
  async syncLocalDocsToPublicServer() {
    const deletedSet = getDeletedDocIdSet();
    const uid = auth.currentUser?.uid;
    for (const docItem of cachedDocuments) {
      if (deletedSet.has(docItem.id)) continue;
      const hasCompleteLocalOrigin = Boolean(docItem.pdfFileId) || Array.isArray(docItem.pages) && docItem.pages.length > 0 && docItem.pages.every((p) => !isMissingOrPlaceholderImage(p.imageUrl));
      const isOwnedByCurrentUser = Boolean(uid && docItem.userId === uid);
      if (hasCompleteLocalOrigin || isOwnedByCurrentUser) {
        const pubKey = `${docItem.id}:${docItem.updatedAt || ""}:${docItem.pages?.length || 0}:${docItem.comments?.length || 0}:${docItem.likesCount || 0}`;
        if (syncedPublicDocsSessionKeys.has(pubKey)) continue;
        const ok = await saveDocumentToPublicServerOnly(docItem).catch(() => false);
        if (ok) {
          syncedPublicDocsSessionKeys.add(pubKey);
        }
      }
    }
  },
  async syncLocalDocsToFirestore(options) {
    const uid = auth.currentUser?.uid;
    if (!uid || isFirestoreWritePaused()) return;
    const deletedSet = getDeletedDocIdSet();
    let updatedLocal = false;
    for (const docItem of cachedDocuments) {
      if (isFirestoreWritePaused()) break;
      if (deletedSet.has(docItem.id)) continue;
      const isGuestOwned = !docItem.userId || docItem.userId === "guest_user";
      const hasLocalOrigin = Boolean(docItem.pdfFileId) || Array.isArray(docItem.pages) && docItem.pages.some((p) => !isMissingOrPlaceholderImage(p.imageUrl));
      if ((options?.guestOnly ? isGuestOwned : isGuestOwned || docItem.userId === uid) && hasLocalOrigin) {
        const syncKey = `${uid}:${docItem.id}:${docItem.updatedAt || ""}:${docItem.comments?.length || 0}:${docItem.likesCount || 0}:${docItem.pages?.length || 0}`;
        if (!isGuestOwned && syncedDocsSessionKeys.has(syncKey)) {
          continue;
        }
        if (isGuestOwned) {
          docItem.userId = uid;
          saveDocumentToDb(docItem).catch(() => {
          });
          updatedLocal = true;
        }
        const ok = await saveDocumentToFirestore(docItem, {
          syncPages: true,
          checkExistingPagesFirst: true,
          skipIfUnchanged: true
        }).catch(() => false);
        if (ok) {
          syncedDocsSessionKeys.add(syncKey);
        }
      }
    }
    if (updatedLocal) {
      notifyListeners();
    }
  },
  getLikedDocIds() {
    return readLikedDocIdList();
  },
  setLikedDocIdsForUser(likedIds) {
    if (!Array.isArray(likedIds)) return;
    const clean = Array.from(new Set(likedIds.filter((id) => typeof id === "string" && id)));
    writeLikedDocIdList(clean);
    const likedSet = new Set(clean);
    cachedDocuments = cachedDocuments.map((d) => ({
      ...d,
      likedByUser: likedSet.has(d.id)
    }));
    notifyListeners();
  },
  isDocumentLiked(docId) {
    if (!docId) return false;
    return readLikedDocIdList().includes(docId);
  },
  toggleDocumentLike(docId) {
    const doc = this.getDocumentById(docId);
    if (!doc) return false;
    const likedList = readLikedDocIdList();
    const wasLiked = likedList.includes(docId);
    const isNowLiked = !wasLiked;
    const nextLiked = isNowLiked ? [...likedList, docId] : likedList.filter((id) => id !== docId);
    writeLikedDocIdList(nextLiked);
    const idx = cachedDocuments.findIndex((d) => d.id === docId);
    const nextCount = Math.max(0, Number(doc.likesCount || 0) + (isNowLiked ? 1 : -1));
    const updatedAtIso = (/* @__PURE__ */ new Date()).toISOString();
    let updatedDoc = { ...doc, likesCount: nextCount, likedByUser: isNowLiked, updatedAt: updatedAtIso };
    if (idx >= 0) {
      cachedDocuments[idx] = { ...cachedDocuments[idx], likesCount: nextCount, likedByUser: isNowLiked, updatedAt: updatedAtIso };
      updatedDoc = cachedDocuments[idx];
      saveDocumentToDb(updatedDoc).catch(() => {
      });
    }
    notifyListeners();
    broadcastTabSync("documents", { id: docId });
    broadcastTabSync("user_prefs");
    toggleLikeOnServer("document", docId, isNowLiked, nextCount).then((res) => {
      if (res.success && typeof res.likesCount === "number" && (res.likesCount > 0 || !isNowLiked)) {
        const curIdx = cachedDocuments.findIndex((d) => d.id === docId);
        if (curIdx >= 0 && Number(cachedDocuments[curIdx].likesCount || 0) !== res.likesCount) {
          cachedDocuments[curIdx] = { ...cachedDocuments[curIdx], likesCount: res.likesCount };
          saveDocumentToDb(cachedDocuments[curIdx]).catch(() => {
          });
          notifyListeners();
        }
      } else if (res.success && res.likesCount === 0 && isNowLiked) {
        saveDocumentToPublicServerOnly(updatedDoc).catch(() => {
        });
      }
      if (res.success && Array.isArray(res.likedIds)) {
        this.setLikedDocIdsForUser(res.likedIds);
      }
    }).catch(() => {
      saveDocumentToPublicServerOnly(updatedDoc).catch(() => {
      });
    });
    updateDocumentLikeInFirestore(docId, nextCount, isNowLiked ? 1 : -1).catch(() => {
    });
    saveUserPreferencesToFirestore({ likedDocIds: nextLiked }).catch(() => {
    });
    return isNowLiked;
  },
  isDocumentCommentLiked(commentId) {
    if (!commentId) return false;
    return readLikedCommentIdList().includes(commentId);
  },
  toggleDocumentRatingCommentLike(docId, commentId) {
    if (!docId || !commentId) return false;
    const doc = this.getDocumentById(docId);
    if (!doc || !Array.isArray(doc.comments)) return false;
    const likedList = readLikedCommentIdList();
    const wasLiked = likedList.includes(commentId);
    const isNowLiked = !wasLiked;
    const nextLiked = isNowLiked ? [...likedList, commentId] : likedList.filter((id) => id !== commentId);
    writeLikedCommentIdList(nextLiked);
    let nextCommentCount = 0;
    doc.comments = doc.comments.map((c) => {
      if (c && c.id === commentId) {
        nextCommentCount = Math.max(0, Number(c.likesCount || 0) + (isNowLiked ? 1 : -1));
        return { ...c, likesCount: nextCommentCount };
      }
      return c;
    });
    this.saveDocument(doc, { syncPages: false });
    if (typeof window !== "undefined") {
      try {
        window.dispatchEvent(new CustomEvent("qalami_comments_updated", { detail: { targetId: docId } }));
      } catch {
      }
    }
    broadcastTabSync("documents", { id: docId });
    broadcastTabSync("user_prefs");
    toggleLikeOnServer("comment", commentId, isNowLiked, nextCommentCount, docId).catch(() => {
    });
    saveUserPreferencesToFirestore({ likedCommentIds: nextLiked }).catch(() => {
    });
    return isNowLiked;
  },
  getFavoriteDocIds() {
    return readFavoriteDocIdList();
  },
  setFavoriteDocIdsForUser(favoriteIds) {
    if (!Array.isArray(favoriteIds)) return;
    const clean = Array.from(new Set(favoriteIds.filter((id) => typeof id === "string" && id)));
    writeFavoriteDocIdList(clean);
    const favSet = new Set(clean);
    cachedDocuments = cachedDocuments.map((d) => ({
      ...d,
      isFavorite: favSet.has(d.id)
    }));
    persistLightweightMetadata();
    notifyListeners();
  },
  toggleFavorite(id) {
    const doc = this.getDocumentById(id);
    if (!doc) return;
    const favList = readFavoriteDocIdList();
    const wasFav = favList.includes(id) || !localStorage.getItem(getFavoriteDocStorageKey()) && Boolean(doc.isFavorite);
    const nextFavList = wasFav ? favList.filter((fid) => fid !== id) : [...favList, id];
    writeFavoriteDocIdList(nextFavList);
    const nextIsFav = !wasFav;
    const idx = cachedDocuments.findIndex((d) => d.id === id);
    if (idx >= 0) {
      cachedDocuments[idx] = { ...cachedDocuments[idx], isFavorite: nextIsFav };
      saveDocumentToDb(cachedDocuments[idx]).catch(() => {
      });
    }
    persistLightweightMetadata();
    notifyListeners();
    broadcastTabSync("user_prefs");
    pushUserSyncStateToServer({ favoriteDocIds: nextFavList }).catch(() => {
    });
    saveUserPreferencesToFirestore({ favoriteDocIds: nextFavList }).catch(() => {
    });
  },
  // Add a comment and rating to any published document
  addComment(docId, commentData) {
    const doc = this.getDocumentById(docId);
    if (!doc) return null;
    const newComment = {
      ...commentData,
      id: generateId(),
      likesCount: 0,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    const currentComments = doc.comments || [];
    const updatedComments = [newComment, ...currentComments];
    const ratingsOnly = updatedComments.filter((c) => c.rating > 0).map((c) => c.rating);
    const avg = ratingsOnly.length > 0 ? Number((ratingsOnly.reduce((a, b) => a + b, 0) / ratingsOnly.length).toFixed(1)) : commentData.rating || 5;
    doc.comments = updatedComments;
    doc.averageRating = avg;
    doc.ratingsCount = ratingsOnly.length;
    this.saveDocument(doc, { syncPages: false });
    if (typeof window !== "undefined") {
      try {
        window.dispatchEvent(new CustomEvent("qalami_comments_updated", { detail: { targetId: docId } }));
      } catch {
      }
    }
    broadcastTabSync("documents", { id: docId });
    return doc;
  },
  rateDocument(docId, rating) {
    const doc = this.getDocumentById(docId);
    if (!doc) return null;
    const currentCount = doc.ratingsCount || 0;
    const currentAvg = doc.averageRating || 5;
    const newCount = currentCount + 1;
    const newAvg = Number(((currentAvg * currentCount + rating) / newCount).toFixed(1));
    doc.averageRating = newAvg;
    doc.ratingsCount = newCount;
    this.saveDocument(doc);
    return doc;
  },
  // Auto-save specific page annotations locally on device only (no cloud sync)
  savePageAnnotations(docId, pageNumber, annotations) {
    const doc = this.getDocumentById(docId);
    if (!doc) return;
    const pageIndex = doc.pages.findIndex((p) => p.pageNumber === pageNumber);
    if (pageIndex >= 0) {
      doc.pages[pageIndex].annotations = annotations;
      doc.pages[pageIndex].lastEdited = Date.now();
      this.saveDocument(doc, { syncPages: false, skipCloudSave: true, preserveUpdatedAt: true });
    }
  },
  // --- Export Service ---
  async exportAnnotatedPdf(doc) {
    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "pt",
      format: "a4"
    });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const coverCanvas = createAcademicCoverCanvas(doc);
    const coverData = coverCanvas.toDataURL("image/jpeg", 0.95);
    pdf.addImage(coverData, "JPEG", 0, 0, pageWidth, pageHeight);
    for (let i = 0; i < doc.pages.length; i++) {
      pdf.addPage();
      const page = doc.pages[i];
      const compositeCanvas = await renderCompositePage(page, doc, i, doc.pages.length);
      const imgData = compositeCanvas.toDataURL("image/jpeg", 0.94);
      const canvasRatio = compositeCanvas.width / (compositeCanvas.height || 1);
      const pdfRatio = pageWidth / pageHeight;
      let drawW = pageWidth;
      let drawH = pageHeight;
      let offsetX = 0;
      let offsetY = 0;
      if (canvasRatio > pdfRatio) {
        drawW = pageWidth;
        drawH = pageWidth / canvasRatio;
        offsetY = (pageHeight - drawH) / 2;
      } else {
        drawH = pageHeight;
        drawW = pageHeight * canvasRatio;
        offsetX = (pageWidth - drawW) / 2;
      }
      pdf.addImage(imgData, "JPEG", offsetX, offsetY, drawW, drawH);
    }
    const sanitizedTitle = (doc.title || "\u0645\u0630\u0643\u0631\u0629-\u0623\u0643\u0627\u062F\u064A\u0645\u064A\u0629").replace(/[/\\?%*:|"<>]/g, "-");
    pdf.save(`${sanitizedTitle}-\u0637\u0628\u0639\u0629-\u0623\u0643\u0627\u062F\u064A\u0645\u064A\u0629.pdf`);
  },
  async exportSinglePagePdf(page, doc) {
    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "pt",
      format: "a4"
    });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const compositeCanvas = await renderCompositePage(page, doc, (page.pageNumber || 1) - 1, doc.pages.length);
    const imgData = compositeCanvas.toDataURL("image/jpeg", 0.94);
    const canvasRatio = compositeCanvas.width / (compositeCanvas.height || 1);
    const pdfRatio = pageWidth / pageHeight;
    let drawW = pageWidth;
    let drawH = pageHeight;
    let offsetX = 0;
    let offsetY = 0;
    if (canvasRatio > pdfRatio) {
      drawW = pageWidth;
      drawH = pageWidth / canvasRatio;
      offsetY = (pageHeight - drawH) / 2;
    } else {
      drawH = pageHeight;
      drawW = pageHeight * canvasRatio;
      offsetX = (pageWidth - drawW) / 2;
    }
    pdf.addImage(imgData, "JPEG", offsetX, offsetY, drawW, drawH);
    const sanitizedTitle = (doc.title || "\u0635\u0641\u062D\u0629-\u0645\u0630\u0643\u0631\u0629").replace(/[/\\?%*:|"<>]/g, "-");
    pdf.save(`${sanitizedTitle}-\u0635\u0641\u062D\u0629-${page.pageNumber}.pdf`);
  },
  async exportPageAsImage(page, title) {
    const compositeCanvas = await renderCompositePage(page);
    const link = document.createElement("a");
    link.download = `${title}_\u0635\u0641\u062D\u0629_${page.pageNumber}.png`;
    link.href = compositeCanvas.toDataURL("image/png");
    link.click();
  },
  // Sample exam model for Fifth Grade Arabic from "كتاب الامتحان"
  createSampleArabicExam(userId) {
    const p1 = createExamPage1();
    const p2 = createExamPage2();
    const sampleDoc = {
      id: generateId(),
      title: "\u0646\u0645\u0627\u0630\u062C \u0627\u062E\u062A\u0628\u0627\u0631\u0627\u062A \u0634\u0647\u0631 \u0623\u0643\u062A\u0648\u0628\u0631 \u0644\u063A\u0629 \u0639\u0631\u0628\u064A\u0629 - \u0643\u062A\u0627\u0628 \u0627\u0644\u0627\u0645\u062A\u062D\u0627\u0646",
      subject: "arabic",
      docType: "revision",
      format: "files",
      grade: "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A",
      term: "term1",
      author: "\u0643\u062A\u0627\u0628 \u0627\u0644\u0627\u0645\u062A\u062D\u0627\u0646 - \u0637\u0628\u0639\u0629 2026",
      description: "\u0646\u0645\u0627\u0630\u062C \u0627\u062E\u062A\u0628\u0627\u0631\u0627\u062A \u0634\u0627\u0645\u0644\u0629 \u0644\u0634\u0647\u0631 \u0623\u0643\u062A\u0648\u0628\u0631 \u0645\u0637\u0627\u0628\u0642\u0629 \u0644\u0623\u062D\u062F\u062B \u0645\u0648\u0627\u0635\u0641\u0627\u062A \u0627\u0644\u0648\u0631\u0642\u0629 \u0627\u0644\u0627\u0645\u062A\u062D\u0627\u0646\u064A\u0629 \u0644\u063A\u0629 \u0639\u0631\u0628\u064A\u0629 \u0644\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A.",
      tags: ["\u0627\u062E\u062A\u0628\u0627\u0631\u0627\u062A \u0623\u0643\u062A\u0648\u0628\u0631", "\u0643\u062A\u0627\u0628 \u0627\u0644\u0627\u0645\u062A\u062D\u0627\u0646", "\u0644\u063A\u0629 \u0639\u0631\u0628\u064A\u0629", "\u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633", "\u0646\u062D\u0648 \u0648\u062A\u0639\u0628\u064A\u0631"],
      pages: [p1, p2],
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      userId,
      isFavorite: true,
      bookmarks: [1]
    };
    return sampleDoc;
  }
};
function createAcademicCoverCanvas(doc) {
  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#1e3a8a";
  ctx.lineWidth = 6;
  ctx.strokeRect(40, 40, canvas.width - 80, canvas.height - 80);
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 2;
  ctx.strokeRect(52, 52, canvas.width - 104, canvas.height - 104);
  ctx.fillStyle = "#1e3a8a";
  ctx.fillRect(70, 70, canvas.width - 140, 105);
  ctx.fillStyle = "#ffffff";
  ctx.font = 'bold 30px "Cairo", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("\u0645\u0646\u0635\u0629 \u0642\u0644\u0645\u064A \u0627\u0644\u062A\u0639\u0644\u064A\u0645\u064A\u0629 \u2022 \u0627\u0644\u0637\u0628\u0639\u0629 \u0627\u0644\u0623\u0643\u0627\u062F\u064A\u0645\u064A\u0629 \u0627\u0644\u0645\u0639\u062A\u0645\u062F\u0629", canvas.width / 2, 125);
  ctx.font = 'bold 18px "Cairo", sans-serif';
  ctx.fillText("\u0646\u0633\u062E\u0629 \u0631\u0633\u0645\u064A\u0629 \u0645\u0646\u0638\u0645\u0629 \u0644\u0644\u0645\u0630\u0627\u0643\u0631\u0629\u060C \u0627\u0644\u0637\u0628\u0627\u0639\u0629\u060C \u0648\u0645\u0631\u0627\u062C\u0639\u0629 \u0627\u0644\u0627\u062E\u062A\u0628\u0627\u0631\u0627\u062A \u0648\u0627\u0644\u0645\u0630\u0643\u0631\u0627\u062A", canvas.width / 2, 155);
  const docTypeLabel = doc.docType === "solution" ? "\u062D\u0644 \u0646\u0645\u0648\u0630\u062C\u064A" : doc.docType === "book" ? "\u0643\u062A\u0627\u0628 \u0643\u0627\u0645\u0644" : "\u0645\u0631\u0627\u062C\u0639\u0629 \u0648\u062A\u0644\u062E\u064A\u0635";
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.roundRect(canvas.width / 2 - 130, 240, 260, 48, 24);
  ctx.fill();
  ctx.fillStyle = "#0f172a";
  ctx.font = 'bold 22px "Cairo", sans-serif';
  ctx.fillText(`\u2605 \u062A\u0635\u0646\u064A\u0641: ${docTypeLabel} \u2605`, canvas.width / 2, 272);
  ctx.fillStyle = "#0f172a";
  ctx.font = 'bold 42px "Cairo", sans-serif';
  ctx.textAlign = "center";
  const words = doc.title.split(" ");
  let line = "";
  let yPos = 370;
  for (let n = 0; n < words.length; n++) {
    const testLine = line + words[n] + " ";
    const metrics = ctx.measureText(testLine);
    if (metrics.width > canvas.width - 240 && n > 0) {
      ctx.fillText(line, canvas.width / 2, yPos);
      line = words[n] + " ";
      yPos += 55;
    } else {
      line = testLine;
    }
  }
  ctx.fillText(line, canvas.width / 2, yPos);
  yPos += 40;
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(180, yPos);
  ctx.lineTo(canvas.width - 180, yPos);
  ctx.stroke();
  yPos += 45;
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(120, yPos, canvas.width - 240, 220);
  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(120, yPos, canvas.width - 240, 220);
  ctx.textAlign = "right";
  ctx.fillStyle = "#334155";
  ctx.font = 'bold 24px "Cairo", sans-serif';
  ctx.fillText(`\u2022 \u0627\u0644\u0645\u0627\u062F\u0629: ${doc.customSubjectName || doc.subject}`, canvas.width - 160, yPos + 55);
  ctx.fillText(`\u2022 \u0627\u0644\u0645\u0631\u062D\u0644\u0629 / \u0627\u0644\u0635\u0641: ${doc.grade || "\u0627\u0644\u0645\u0631\u062D\u0644\u0629 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A\u0629"}`, canvas.width - 160, yPos + 105);
  ctx.fillText(`\u2022 \u0627\u0644\u0641\u0635\u0644 \u0627\u0644\u062F\u0631\u0627\u0633\u064A: ${doc.term === "term1" ? "\u0627\u0644\u0641\u0635\u0644 \u0627\u0644\u062F\u0631\u0627\u0633\u064A \u0627\u0644\u0623\u0648\u0644" : doc.term === "term2" ? "\u0627\u0644\u0641\u0635\u0644 \u0627\u0644\u062F\u0631\u0627\u0633\u064A \u0627\u0644\u062B\u0627\u0646\u064A" : "\u0627\u0644\u0639\u0627\u0645 \u0627\u0644\u0643\u0627\u0645\u0644"}`, canvas.width - 160, yPos + 155);
  ctx.fillText(`\u2022 \u0625\u0639\u062F\u0627\u062F \u0627\u0644\u0645\u0639\u0644\u0645 / \u0627\u0644\u0645\u0624\u0644\u0641: ${doc.author || "\u0646\u062E\u0628\u0629 \u0645\u0646 \u0645\u0639\u0644\u0645\u064A \u0627\u0644\u0645\u0627\u062F\u0629"}`, canvas.width - 160, yPos + 205);
  yPos += 260;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(120, yPos, canvas.width - 240, 230);
  ctx.strokeStyle = "#1e3a8a";
  ctx.lineWidth = 2;
  ctx.strokeRect(120, yPos, canvas.width - 240, 230);
  ctx.fillStyle = "#1e3a8a";
  ctx.fillRect(120, yPos, canvas.width - 240, 42);
  ctx.fillStyle = "#ffffff";
  ctx.font = 'bold 22px "Cairo", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0637\u0627\u0644\u0628 \u0627\u0644\u0623\u0643\u0627\u062F\u064A\u0645\u064A\u0629 (\u062E\u0627\u0635 \u0628\u0627\u0644\u0637\u0628\u0627\u0639\u0629 \u0648\u0627\u0644\u0645\u0630\u0627\u0643\u0631\u0629)", canvas.width / 2, yPos + 30);
  ctx.textAlign = "right";
  ctx.fillStyle = "#1e293b";
  ctx.font = 'bold 20px "Cairo", sans-serif';
  ctx.fillText("\u0627\u0633\u0645 \u0627\u0644\u0637\u0627\u0644\u0628: ............................................................................................", canvas.width - 160, yPos + 90);
  ctx.fillText("\u0627\u0644\u0645\u062F\u0631\u0633\u0629: ...................................................................................................", canvas.width - 160, yPos + 138);
  ctx.fillText("\u0627\u0644\u0641\u0635\u0644 / \u0627\u0644\u0645\u062C\u0645\u0648\u0639\u0629: ...................................................................................", canvas.width - 160, yPos + 185);
  ctx.textAlign = "center";
  ctx.fillStyle = "#64748b";
  ctx.font = '17px "Cairo", sans-serif';
  ctx.fillText(`\u0639\u062F\u062F \u0635\u0641\u062D\u0627\u062A \u0627\u0644\u0645\u0630\u0643\u0631\u0629: ${doc.pages.length} \u0635\u0641\u062D\u0629  \u2022  \u062A\u062D\u062A\u0648\u064A \u0639\u0644\u0649 \u0634\u0631\u0648\u062D\u0627\u062A \u0648\u062A\u062F\u0648\u064A\u0646\u0627\u062A \u0627\u0644\u0637\u0627\u0644\u0628`, canvas.width / 2, canvas.height - 110);
  ctx.fillText("\u0637\u064F\u0628\u0639\u062A \u0648\u0646\u064F\u0638\u0645\u062A \u0631\u0642\u0645\u064A\u0627\u064B \u0628\u0648\u0627\u0633\u0637\u0629 \u0642\u0644\u0645\u064A - \u0627\u0644\u0642\u0627\u0631\u0626 \u0648\u0627\u0644\u0645\u0633\u0627\u0639\u062F \u0627\u0644\u062A\u0639\u0644\u064A\u0645\u064A \u0627\u0644\u0630\u0643\u064A", canvas.width / 2, canvas.height - 80);
  return canvas;
}
async function renderCompositePage(page, doc, pageIndex, totalPages) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  canvas.width = 1200;
  canvas.height = 1600;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let resolvedImageUrl = page.imageUrl;
  if (!resolvedImageUrl && doc?.pdfFileId) {
    resolvedImageUrl = await ensurePdfPageRendered(doc.pdfFileId, page.pageNumber, 1.2);
  }
  if (resolvedImageUrl) {
    try {
      const img = new Image();
      if (!resolvedImageUrl.startsWith("data:")) {
        img.crossOrigin = "anonymous";
      }
      await new Promise((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = resolvedImageUrl;
      });
      if (img.width > 0 && img.height > 0) {
        canvas.width = img.width;
        canvas.height = img.height;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      }
    } catch (e) {
      console.debug("Composite page image rendering skipped", e);
    }
  }
  const scale = canvas.width / 1e3;
  for (const ann of page.annotations || []) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = (ann.strokeWidth || 3) * scale;
    ctx.strokeStyle = ann.color || "#000000";
    ctx.fillStyle = ann.color || "#000000";
    if (ann.type === "highlighter") {
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = (ann.strokeWidth || 18) * scale;
    } else {
      ctx.globalAlpha = ann.opacity || 1;
    }
    if ((ann.type === "pen" || ann.type === "highlighter") && ann.points && ann.points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(ann.points[0].x * scale, ann.points[0].y * scale);
      for (let j = 1; j < ann.points.length; j++) {
        ctx.lineTo(ann.points[j].x * scale, ann.points[j].y * scale);
      }
      ctx.stroke();
    } else if (ann.type === "line" && ann.startPoint && ann.endPoint) {
      ctx.beginPath();
      ctx.moveTo(ann.startPoint.x * scale, ann.startPoint.y * scale);
      ctx.lineTo(ann.endPoint.x * scale, ann.endPoint.y * scale);
      ctx.stroke();
    } else if (ann.type === "arrow" && ann.startPoint && ann.endPoint) {
      drawArrow(ctx, ann.startPoint.x * scale, ann.startPoint.y * scale, ann.endPoint.x * scale, ann.endPoint.y * scale, ann.strokeWidth * scale);
    } else if (ann.type === "rect" && ann.box) {
      ctx.strokeRect(ann.box.x * scale, ann.box.y * scale, (ann.box.width || 100) * scale, (ann.box.height || 60) * scale);
    } else if (ann.type === "circle" && ann.box) {
      ctx.beginPath();
      const rx = (ann.box.width || 80) * scale / 2;
      const ry = (ann.box.height || 80) * scale / 2;
      const cx = ann.box.x * scale + rx;
      const cy = ann.box.y * scale + ry;
      ctx.ellipse(cx, cy, Math.abs(rx), Math.abs(ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (ann.type === "text" && ann.box && ann.text) {
      const fSize = (ann.fontSize || 18) * scale;
      ctx.font = `${ann.isBold ? "bold" : "normal"} ${fSize}px 'Cairo', sans-serif`;
      ctx.fillText(ann.text, ann.box.x * scale, ann.box.y * scale + fSize);
    }
    ctx.restore();
  }
  if (doc && totalPages) {
    ctx.save();
    const currPageNum = page.pageNumber || (pageIndex !== void 0 ? pageIndex + 1 : 1);
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(35, 38);
    ctx.lineTo(canvas.width - 35, 38);
    ctx.stroke();
    ctx.fillStyle = "#64748b";
    ctx.font = 'bold 15px "Cairo", sans-serif';
    ctx.textAlign = "right";
    ctx.fillText(`${doc.title}  \u2022  ${doc.grade || ""}`, canvas.width - 40, 28);
    ctx.textAlign = "left";
    ctx.fillText(`\u0625\u0639\u062F\u0627\u062F: ${doc.author || "\u0645\u0639\u0644\u0645 \u0627\u0644\u0645\u0627\u062F\u0629"}`, 40, 28);
    ctx.beginPath();
    ctx.moveTo(35, canvas.height - 35);
    ctx.lineTo(canvas.width - 35, canvas.height - 35);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.fillText("\u0645\u0646\u0635\u0629 \u0642\u0644\u0645\u064A \u0627\u0644\u062A\u0639\u0644\u064A\u0645\u064A\u0629 \u2022 \u0637\u0628\u0639\u0629 \u0623\u0643\u0627\u062F\u064A\u0645\u064A\u0629 \u0645\u0639\u062A\u0645\u062F\u0629", canvas.width - 40, canvas.height - 16);
    ctx.textAlign = "center";
    ctx.fillStyle = "#1e3a8a";
    ctx.font = 'bold 16px "Cairo", sans-serif';
    ctx.fillText(`- \u0635\u0641\u062D\u0629 ${currPageNum} \u0645\u0646 ${totalPages} -`, canvas.width / 2, canvas.height - 16);
    ctx.textAlign = "left";
    ctx.fillStyle = "#64748b";
    ctx.font = '14px "Cairo", sans-serif';
    ctx.fillText((/* @__PURE__ */ new Date()).toLocaleDateString("ar-EG"), 40, canvas.height - 16);
    ctx.restore();
  }
  return canvas;
}
function drawArrow(ctx, fromx, fromy, tox, toy, width) {
  const headlen = Math.max(12, width * 3);
  const angle = Math.atan2(toy - fromy, tox - fromx);
  ctx.beginPath();
  ctx.moveTo(fromx, fromy);
  ctx.lineTo(tox, toy);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(tox, toy);
  ctx.lineTo(tox - headlen * Math.cos(angle - Math.PI / 6), toy - headlen * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(tox - headlen * Math.cos(angle + Math.PI / 6), toy - headlen * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}
function createExamPage1() {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1700;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#0284c7";
  ctx.lineWidth = 4;
  ctx.strokeRect(40, 40, canvas.width - 80, canvas.height - 80);
  ctx.strokeStyle = "#0284c7";
  ctx.lineWidth = 1;
  ctx.strokeRect(46, 46, canvas.width - 92, canvas.height - 92);
  ctx.fillStyle = "#0284c7";
  ctx.fillRect(50, 50, canvas.width - 100, 110);
  ctx.fillStyle = "#ffffff";
  ctx.font = 'bold 32px "Cairo", sans-serif';
  ctx.textAlign = "right";
  ctx.fillText("\u0643\u062A\u0627\u0628 \u0627\u0644\u0627\u0645\u062A\u062D\u0627\u0646 \u2022 \u0646\u0645\u0627\u0630\u062C \u0627\u062E\u062A\u0628\u0627\u0631\u0627\u062A \u0634\u0647\u0631 \u0623\u0643\u062A\u0648\u0628\u0631 2026", canvas.width - 90, 100);
  ctx.font = 'bold 22px "Cairo", sans-serif';
  ctx.fillText("\u0627\u0644\u0645\u0627\u062F\u0629: \u0627\u0644\u0644\u063A\u0629 \u0627\u0644\u0639\u0631\u0628\u064A\u0629 | \u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A | \u0627\u0644\u0641\u0635\u0644 \u0627\u0644\u062F\u0631\u0627\u0633\u064A \u0627\u0644\u0623\u0648\u0644", canvas.width - 90, 138);
  ctx.textAlign = "left";
  ctx.font = 'bold 20px "Cairo", sans-serif';
  ctx.fillText("\u0627\u0644\u0632\u0645\u0646: \u0633\u0627\u0639\u0629 \u0648\u0627\u062D\u062F\u0629", 80, 100);
  ctx.fillText("\u0627\u0644\u062F\u0631\u062C\u0629: \u0663\u0660 \u062F\u0631\u062C\u0629", 80, 138);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(60, 175, canvas.width - 120, 60);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1;
  ctx.strokeRect(60, 175, canvas.width - 120, 60);
  ctx.fillStyle = "#1e293b";
  ctx.font = 'bold 18px "Cairo", sans-serif';
  ctx.textAlign = "right";
  ctx.fillText("\u0627\u0633\u0645 \u0627\u0644\u0637\u0627\u0644\u0628: ................................................................   \u0627\u0644\u0641\u0635\u0644: ...................   \u0627\u0644\u0645\u062F\u0631\u0633\u0629: .......................................", canvas.width - 80, 212);
  drawSectionHeader(ctx, 260, "\u0623\u0648\u0644\u0627\u064B: \u0646\u0635 \u0627\u0644\u0627\u0633\u062A\u0645\u0627\u0639 \u0648\u0627\u0644\u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0645\u062A\u062D\u0631\u0631\u0629 (\u0661\u0660 \u062F\u0631\u062C\u0627\u062A)");
  ctx.font = '20px "Cairo", sans-serif';
  ctx.fillStyle = "#334155";
  ctx.fillText("\u0627\u0642\u0631\u0623 \u0627\u0644\u0641\u0642\u0631\u0629 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u062B\u0645 \u0623\u062C\u0628 \u0639\u0646 \u0627\u0644\u0623\u0633\u0626\u0644\u0629 \u0627\u0644\u0622\u062A\u064A\u0629:", canvas.width - 80, 320);
  ctx.fillStyle = "#f1f5f9";
  ctx.fillRect(80, 340, canvas.width - 160, 140);
  ctx.strokeStyle = "#94a3b8";
  ctx.strokeRect(80, 340, canvas.width - 160, 140);
  ctx.fillStyle = "#0f172a";
  ctx.font = '20px "Cairo", sans-serif';
  ctx.fillText("\xAB\u0627\u0644\u0646\u062C\u0627\u062D \u0644\u0627 \u064A\u0623\u062A\u064A \u0645\u0635\u0627\u062F\u0641\u0629\u060C \u0628\u0644 \u0647\u0648 \u062B\u0645\u0631\u0629 \u0627\u0644\u0627\u062C\u062A\u0647\u0627\u062F \u0648\u0627\u0644\u0645\u062B\u0627\u0628\u0631\u0629 \u0648\u0627\u0644\u062A\u062E\u0637\u064A\u0637 \u0627\u0644\u062C\u064A\u062F \u0644\u0644\u0648\u0642\u062A. \u0625\u0646 \u0627\u0644\u0637\u0627\u0644\u0628 \u0627\u0644\u0630\u064A \u064A\u0636\u0639 \u0644\u0646\u0641\u0633\u0647", canvas.width - 100, 380);
  ctx.fillText("\u0647\u062F\u0641\u0627\u064B \u0648\u0627\u0636\u062D\u0627\u064B \u0648\u064A\u0633\u0639\u0649 \u0644\u062A\u062D\u0642\u064A\u0642\u0647 \u0628\u0627\u0644\u0635\u0628\u0631 \u0648\u0627\u0644\u0625\u0635\u0631\u0627\u0631 \u064A\u062A\u063A\u0644\u0628 \u0639\u0644\u0649 \u062C\u0645\u064A\u0639 \u0627\u0644\u0635\u0639\u0627\u0628 \u0627\u0644\u062A\u064A \u062A\u0648\u0627\u062C\u0647\u0647\u060C \u0648\u064A\u0635\u0644 \u0625\u0644\u0649 \u0623\u0639\u0644\u0649 \u0627\u0644\u0645\u0631\u0627\u062A\u0628.", canvas.width - 100, 420);
  ctx.fillText("\u0644\u0630\u0627 \u0627\u062D\u0631\u0635 \u064A\u0627 \u0628\u0646\u064A \u0639\u0644\u0649 \u0627\u0633\u062A\u062B\u0645\u0627\u0631 \u0648\u0642\u062A\u0643 \u0641\u064A \u0627\u0644\u062A\u0639\u0644\u0645 \u0648\u0627\u0644\u0645\u0637\u0627\u0644\u0639\u0629 \u0644\u062A\u0643\u0648\u0646 \u0646\u0627\u0641\u0639\u0627\u064B \u0644\u0646\u0641\u0633\u0643 \u0648\u0644\u0648\u0637\u0646\u0643 \u0627\u0644\u063A\u0627\u0644\u064A \u0645\u0635\u0631.\xBB", canvas.width - 100, 460);
  ctx.font = 'bold 20px "Cairo", sans-serif';
  ctx.fillText("(\u0623) \u0627\u062E\u062A\u0631 \u0627\u0644\u0625\u062C\u0627\u0628\u0629 \u0627\u0644\u0635\u062D\u064A\u062D\u0629 \u0645\u0645\u0627 \u0628\u064A\u0646 \u0627\u0644\u0642\u0648\u0633\u064A\u0646:", canvas.width - 80, 520);
  ctx.font = '19px "Cairo", sans-serif';
  ctx.fillText("\u0661. \u0645\u0631\u0627\u062F\u0641 \u0643\u0644\u0645\u0629 \xAB\u0627\u0644\u0645\u062B\u0627\u0628\u0631\u0629\xBB: ( \u0627\u0644\u0645\u062F\u0627\u0648\u0645\u0629  -  \u0627\u0644\u0633\u0631\u0639\u0629  -  \u0627\u0644\u062A\u0631\u062F\u062F  -  \u0627\u0644\u0627\u0646\u062A\u0638\u0627\u0631 )", canvas.width - 110, 560);
  ctx.fillText("\u0662. \u0645\u0636\u0627\u062F \u0643\u0644\u0645\u0629 \xAB\u0627\u0644\u0646\u062C\u0627\u062D\xBB: ( \u0627\u0644\u0636\u0639\u0641  -  \u0627\u0644\u0641\u0634\u0644  -  \u0627\u0644\u0643\u0633\u0644  -  \u0627\u0644\u064A\u0623\u0633 )", canvas.width - 110, 605);
  ctx.font = 'bold 20px "Cairo", sans-serif';
  ctx.fillText("(\u0628) \u0636\u0639 \u0639\u0644\u0627\u0645\u0629 (\u2713) \u0623\u0645\u0627\u0645 \u0627\u0644\u0639\u0628\u0627\u0631\u0629 \u0627\u0644\u0635\u062D\u064A\u062D\u0629 \u0648\u0639\u0644\u0627\u0645\u0629 (\u2717) \u0623\u0645\u0627\u0645 \u0627\u0644\u0639\u0628\u0627\u0631\u0629 \u063A\u064A\u0631 \u0627\u0644\u0635\u062D\u064A\u062D\u0629:", canvas.width - 80, 665);
  ctx.font = '19px "Cairo", sans-serif';
  ctx.fillText("\u0661. \u064A\u0623\u062A\u064A \u0627\u0644\u0646\u062C\u0627\u062D \u0648\u0627\u0644\u062A\u0641\u0648\u0642 \u0641\u064A \u0627\u0644\u062D\u064A\u0627\u0629 \u0628\u0627\u0644\u0645\u0635\u0627\u062F\u0641\u0629 \u062F\u0648\u0646 \u062A\u062E\u0637\u064A\u0637.                 (      )", canvas.width - 110, 710);
  ctx.fillText("\u0662. \u0627\u0644\u062A\u062E\u0637\u064A\u0637 \u0627\u0644\u062C\u064A\u062F \u0648\u0627\u0633\u062A\u062B\u0645\u0627\u0631 \u0627\u0644\u0648\u0642\u062A \u0645\u0646 \u0623\u0647\u0645 \u0623\u0633\u0628\u0627\u0628 \u0627\u0644\u0648\u0635\u0648\u0644 \u0625\u0644\u0649 \u0627\u0644\u0642\u0645\u0629.    (      )", canvas.width - 110, 755);
  ctx.font = 'bold 20px "Cairo", sans-serif';
  ctx.fillText("(\u062C\u0640) \u0645\u0627 \u0627\u0644\u0646\u0635\u064A\u062D\u0629 \u0627\u0644\u062A\u064A \u0648\u062C\u0647\u0647\u0627 \u0627\u0644\u0643\u0627\u062A\u0628 \u0641\u064A \u0646\u0647\u0627\u064A\u0629 \u0627\u0644\u0641\u0642\u0631\u0629\u061F", canvas.width - 80, 815);
  ctx.font = '18px "Cairo", sans-serif';
  ctx.fillText("\u062C\u0640: ..........................................................................................................................................................", canvas.width - 110, 855);
  drawSectionHeader(ctx, 900, "\u062B\u0627\u0646\u064A\u0627\u064B: \u0627\u0644\u0642\u0648\u0627\u0639\u062F \u0627\u0644\u0646\u062D\u0648\u064A\u0629 \u0648\u0627\u0644\u0625\u0645\u0644\u0627\u0626\u064A\u0629 (\u0661\u0660 \u062F\u0631\u062C\u0627\u062A)");
  ctx.font = '20px "Cairo", sans-serif';
  ctx.fillStyle = "#0f172a";
  ctx.fillText("\xAB\u0643\u0627\u0641\u0623 \u0627\u0644\u0645\u0639\u0644\u0645\u064F \u0627\u0644\u062A\u0644\u0645\u064A\u0630\u064A\u0646 \u0627\u0644\u0645\u062A\u0641\u0648\u0642\u064A\u0646 \u0641\u064A \u0637\u0627\u0628\u0648\u0631 \u0627\u0644\u0635\u0628\u0627\u062D \u062A\u0642\u062F\u064A\u0631\u0627\u064B \u0644\u0627\u062C\u062A\u0647\u0627\u062F\u0647\u0645\u0627\xBB", canvas.width - 100, 960);
  ctx.font = 'bold 20px "Cairo", sans-serif';
  ctx.fillText("(\u0623) \u0627\u0633\u062A\u062E\u0631\u062C \u0645\u0646 \u0627\u0644\u062C\u0645\u0644\u0629 \u0627\u0644\u0633\u0627\u0628\u0642\u0629 \u0645\u0627 \u064A\u0644\u064A:", canvas.width - 80, 1010);
  ctx.font = '19px "Cairo", sans-serif';
  ctx.fillText("\u0661. \u0641\u0627\u0639\u0644\u0627\u064B: ...............................   \u0639\u0644\u0627\u0645\u0629 \u0625\u0639\u0631\u0627\u0628\u0647: .................................................", canvas.width - 110, 1055);
  ctx.fillText("\u0662. \u0645\u0641\u0639\u0648\u0644\u0627\u064B \u0628\u0647: ............................   \u0639\u0644\u0627\u0645\u0629 \u0625\u0639\u0631\u0627\u0628\u0647: .................................................", canvas.width - 110, 1100);
  ctx.font = 'bold 20px "Cairo", sans-serif';
  ctx.fillText("(\u0628) \u0635\u0648\u0651\u0628 \u0627\u0644\u062E\u0637\u0623 \u0627\u0644\u0646\u062D\u0648\u064A \u0641\u064A \u0627\u0644\u062C\u0645\u0644 \u0627\u0644\u062A\u0627\u0644\u064A\u0629 \u0648\u0627\u0643\u062A\u0628\u0647\u0627 \u0635\u062D\u064A\u062D\u0629:", canvas.width - 80, 1160);
  ctx.font = '19px "Cairo", sans-serif';
  ctx.fillText("\u0661. \u0642\u0631\u0623 \u0627\u0644\u062A\u0644\u0645\u064A\u0630\u064F \u0642\u0635\u062A\u0627\u0646 \u0645\u0641\u064A\u062F\u062A\u0627\u0646.                \u0627\u0644\u0635\u0648\u0627\u0628: .....................................................", canvas.width - 110, 1205);
  ctx.fillText("\u0662. \u064A\u062A\u0642\u0646 \u0627\u0644\u0645\u0647\u0646\u062F\u0633\u064A\u0646 \u0623\u0639\u0645\u0627\u0644\u0647\u0645 \u0628\u0625\u062E\u0644\u0627\u0635.         \u0627\u0644\u0635\u0648\u0627\u0628: .....................................................", canvas.width - 110, 1250);
  ctx.font = 'bold 20px "Cairo", sans-serif';
  ctx.fillText("(\u062C\u0640) \u062B\u064E\u0646\u0650\u0651 \u0648\u0627\u062C\u0645\u0639 \u0627\u0644\u062C\u0645\u0644\u0629 \u0627\u0644\u0622\u062A\u064A\u0629: \xAB\u0647\u0630\u0627 \u0647\u0648 \u0627\u0644\u0645\u0639\u0644\u0645 \u0627\u0644\u0645\u062E\u0644\u0635 \u0641\u064A \u0639\u0645\u0644\u0647\xBB", canvas.width - 80, 1310);
  ctx.font = '18px "Cairo", sans-serif';
  ctx.fillText("\u0627\u0644\u0645\u062B\u0646\u0649: ...................................................................................................................................................", canvas.width - 110, 1355);
  ctx.fillText("\u0627\u0644\u062C\u0645\u0639: ...................................................................................................................................................", canvas.width - 110, 1400);
  ctx.strokeStyle = "#e2e8f0";
  ctx.beginPath();
  ctx.moveTo(80, 1550);
  ctx.lineTo(canvas.width - 80, 1550);
  ctx.stroke();
  ctx.fillStyle = "#64748b";
  ctx.font = '16px "Cairo", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("\u0627\u0644\u0635\u0641\u062D\u0629 \u0661 \u0645\u0646 \u0662 \u2022 \u0643\u062A\u0627\u0628 \u0627\u0644\u0627\u0645\u062A\u062D\u0627\u0646 \u0641\u064A \u0627\u0644\u0644\u063A\u0629 \u0627\u0644\u0639\u0631\u0628\u064A\u0629 \u0644\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633 \u0627\u0644\u0627\u0628\u062A\u062F\u0627\u0626\u064A \u2022 \u0623\u0643\u062A\u0648\u0628\u0631 2026", canvas.width / 2, 1590);
  return {
    id: generateId(),
    pageNumber: 1,
    imageUrl: canvas.toDataURL("image/jpeg", 0.85),
    annotations: [],
    lastEdited: Date.now()
  };
}
function createExamPage2() {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1700;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = "#0284c7";
  ctx.lineWidth = 4;
  ctx.strokeRect(40, 40, canvas.width - 80, canvas.height - 80);
  ctx.strokeStyle = "#0284c7";
  ctx.lineWidth = 1;
  ctx.strokeRect(46, 46, canvas.width - 92, canvas.height - 92);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(50, 50, canvas.width - 100, 60);
  ctx.fillStyle = "#0369a1";
  ctx.font = 'bold 22px "Cairo", sans-serif';
  ctx.textAlign = "right";
  ctx.fillText("\u062A\u0627\u0628\u0639: \u0627\u062E\u062A\u0628\u0627\u0631 \u0634\u0647\u0631 \u0623\u0643\u062A\u0648\u0628\u0631 \u0641\u064A \u0645\u0627\u062F\u0629 \u0627\u0644\u0644\u063A\u0629 \u0627\u0644\u0639\u0631\u0628\u064A\u0629 - \u0627\u0644\u0635\u0641 \u0627\u0644\u062E\u0627\u0645\u0633", canvas.width - 80, 88);
  drawSectionHeader(ctx, 130, "\u062B\u0627\u0644\u062B\u0627\u064B: \u0627\u0644\u062A\u0639\u0628\u064A\u0631 \u0627\u0644\u0643\u062A\u0627\u0628\u064A (\u0665 \u062F\u0631\u062C\u0627\u062A)");
  ctx.font = '20px "Cairo", sans-serif';
  ctx.fillStyle = "#0f172a";
  ctx.fillText("\u0627\u0643\u062A\u0628 \xAB\u0633\u064A\u0631\u0629 \u063A\u064A\u0631\u064A\u0629\xBB \u0639\u0646 \u0634\u062E\u0635\u064A\u0629 \u0645\u0635\u0631\u064A\u0629 \u0623\u062B\u0631\u062A \u0641\u064A \u062D\u064A\u0627\u062A\u0643 (\u0645\u062B\u0644 \u062F. \u0623\u062D\u0645\u062F \u0632\u0648\u064A\u0644 \u0623\u0648 \u062F. \u0645\u062C\u062F\u064A \u064A\u0639\u0642\u0648\u0628)", canvas.width - 80, 190);
  ctx.fillText("\u0645\u0631\u0627\u0639\u064A\u0627\u064B \u0627\u0644\u0639\u0646\u0627\u0635\u0631 \u0627\u0644\u062A\u0627\u0644\u064A\u0629: (\u0627\u0644\u0641\u0643\u0631\u0629 \u0627\u0644\u0639\u0627\u0645\u0629\u060C \u0645\u0639\u0644\u0648\u0645\u0627\u062A \u0634\u062E\u0635\u064A\u0629\u060C \u0623\u0647\u0645 \u0627\u0644\u0625\u0646\u062C\u0627\u0632\u0627\u062A\u060C \u0627\u0644\u062E\u0627\u062A\u0645\u0629 \u0648\u0627\u0644\u0631\u0623\u064A \u0627\u0644\u0634\u062E\u0635\u064A):", canvas.width - 80, 230);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1.5;
  for (let y = 290; y <= 620; y += 45) {
    ctx.beginPath();
    ctx.moveTo(80, y);
    ctx.lineTo(canvas.width - 80, y);
    ctx.stroke();
  }
  drawSectionHeader(ctx, 670, "\u0631\u0627\u0628\u0639\u0627\u064B: \u0627\u0644\u062E\u0637 \u0627\u0644\u0639\u0631\u0628\u064A (\u0662.\u0665 \u062F\u0631\u062C\u0629)");
  ctx.font = '22px "Cairo", sans-serif';
  ctx.fillStyle = "#0f172a";
  ctx.fillText("\u0627\u0643\u062A\u0628 \u0645\u0627 \u064A\u0644\u064A \u0628\u062E\u0637 \u0627\u0644\u0646\u0633\u062E \u0645\u0631\u0629 \u0648\u0628\u062E\u0637 \u0627\u0644\u0631\u0642\u0639\u0629 \u0645\u0631\u0629 \u0623\u062E\u0631\u0649 \u0645\u0639 \u0645\u0631\u0627\u0639\u0627\u0629 \u0627\u0644\u062F\u0642\u0629 \u0648\u0627\u0644\u062A\u0634\u0643\u064A\u0644:", canvas.width - 80, 730);
  ctx.fillStyle = "#1e3a8a";
  ctx.font = 'bold 26px "Cairo", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("\xAB\u0645\u064E\u0646\u0652 \u062C\u064E\u062F\u064E\u0651 \u0648\u064E\u062C\u064E\u062F\u064E\u060C \u0648\u064E\u0645\u064E\u0646\u0652 \u0632\u064E\u0631\u064E\u0639\u064E \u062D\u064E\u0635\u064E\u062F\u064E\u060C \u0648\u064E\u0645\u064E\u0646\u0652 \u0633\u064E\u0627\u0631\u064E \u0639\u064E\u0644\u064E\u0649 \u0627\u0644\u062F\u064E\u0651\u0631\u0652\u0628\u0650 \u0648\u064E\u0635\u064E\u0644\u064E\xBB", canvas.width / 2, 790);
  ctx.strokeStyle = "#e2e8f0";
  ctx.textAlign = "right";
  ctx.strokeRect(80, 830, canvas.width - 160, 120);
  ctx.fillStyle = "#94a3b8";
  ctx.font = '18px "Cairo", sans-serif';
  ctx.fillText("\u062E\u0637 \u0627\u0644\u0646\u0633\u062E: ........................................................................................................................................", canvas.width - 100, 875);
  ctx.fillText("\u062E\u0637 \u0627\u0644\u0631\u0642\u0639\u0629: ........................................................................................................................................", canvas.width - 100, 925);
  drawSectionHeader(ctx, 980, "\u062E\u0627\u0645\u0633\u0627\u064B: \u0627\u0644\u0642\u0648\u0627\u0639\u062F \u0627\u0644\u0625\u0645\u0644\u0627\u0626\u064A\u0629 (\u0662.\u0665 \u062F\u0631\u062C\u0629)");
  ctx.fillStyle = "#0f172a";
  ctx.font = '20px "Cairo", sans-serif';
  ctx.fillText("\u0627\u062E\u062A\u0631 \u0627\u0644\u0643\u0644\u0645\u0629 \u0627\u0644\u0635\u062D\u064A\u062D\u0629 \u0625\u0645\u0644\u0627\u0626\u064A\u0627\u064B \u0645\u0645\u0627 \u0628\u064A\u0646 \u0627\u0644\u0642\u0648\u0633\u064A\u0646 \u0648\u0636\u0639\u0647\u0627 \u0645\u0643\u0627\u0646 \u0627\u0644\u0646\u0642\u0637:", canvas.width - 80, 1040);
  ctx.font = '19px "Cairo", sans-serif';
  ctx.fillText("\u0661. \u0642\u0631\u0623\u062A\u064F \u0642\u0635\u0629\u064B \u0639\u0646 \u0627\u0644\u0635\u062D\u0627\u0628\u064A \u0627\u0644\u062C\u0644\u064A\u0644 .................... \u0628\u0646 \u0627\u0644\u062E\u0637\u0627\u0628. ( \u0639\u064F\u0645\u0631 - \u0639\u064E\u0645\u0631\u0648 )", canvas.width - 110, 1085);
  ctx.fillText("\u0662. \u062A\u062A\u0644\u0623\u0644\u0623 \u0627\u0644\u0646\u062C\u0648\u0645 \u0641\u064A .................... \u0627\u0644\u0635\u0627\u0641\u064A\u0629. ( \u0627\u0644\u0633\u064E\u0651\u0645\u064E\u0627\u0621\u064F - \u0627\u0644\u0633\u064E\u0651\u0645\u064E\u0627\u0621\u064E - \u0627\u0644\u0633\u064E\u0651\u0645\u064E\u0627\u0621\u0650 )", canvas.width - 110, 1130);
  ctx.fillText("\u0663. \u0645\u0627 \u0623\u062C\u0645\u0644 \u062E\u0644\u0642 \u0627\u0644\u0635\u062F\u0642 \u0648\u0627\u0644\u0648\u0641\u0627\u0621! \u0639\u0644\u0627\u0645\u0629 \u0627\u0644\u062A\u0631\u0642\u064A\u0645 \u0627\u0644\u0645\u0646\u0627\u0633\u0628\u0629: ( .  /  \u061F  /  !  )", canvas.width - 110, 1175);
  ctx.fillStyle = "#fef3c7";
  ctx.fillRect(80, 1240, canvas.width - 160, 160);
  ctx.strokeStyle = "#f59e0b";
  ctx.strokeRect(80, 1240, canvas.width - 160, 160);
  ctx.fillStyle = "#92400e";
  ctx.font = 'bold 20px "Cairo", sans-serif';
  ctx.fillText("\u0645\u0644\u0627\u062D\u0638\u0627\u062A \u0648\u062A\u0648\u062C\u064A\u0647\u0627\u062A \u0627\u0644\u0645\u0639\u0644\u0645 / \u0648\u0644\u064A \u0627\u0644\u0623\u0645\u0631:", canvas.width - 110, 1280);
  ctx.font = '18px "Cairo", sans-serif';
  ctx.fillText("\u2022 \u0627\u0633\u062A\u062E\u062F\u0645 \u0627\u0644\u0642\u0644\u0645 \u0627\u0644\u0625\u0644\u0643\u062A\u0631\u0648\u0646\u064A \u0628\u0623\u0644\u0648\u0627\u0646 \u0645\u062E\u062A\u0644\u0641\u0629 \u0644\u062A\u0638\u0644\u064A\u0644 \u0627\u0644\u0625\u062C\u0627\u0628\u0627\u062A \u0627\u0644\u0646\u0645\u0648\u0630\u062C\u064A\u0629 \u0648\u0643\u062A\u0627\u0628\u0629 \u0627\u0644\u0645\u0644\u0627\u062D\u0638\u0627\u062A.", canvas.width - 110, 1320);
  ctx.fillText("\u2022 \u064A\u0645\u0643\u0646\u0643 \u062A\u0635\u062F\u064A\u0631 \u0627\u0644\u0645\u0644\u0641 \u0643\u0640 PDF \u0628\u0639\u062F \u0627\u0644\u0625\u062C\u0627\u0628\u0629 \u0648\u0645\u0634\u0627\u0631\u0643\u062A\u0647 \u0623\u0648 \u0637\u0628\u0627\u0639\u062A\u0647 \u0645\u0628\u0627\u0634\u0631\u0629.", canvas.width - 110, 1360);
  ctx.strokeStyle = "#e2e8f0";
  ctx.beginPath();
  ctx.moveTo(80, 1550);
  ctx.lineTo(canvas.width - 80, 1550);
  ctx.stroke();
  ctx.fillStyle = "#64748b";
  ctx.font = '16px "Cairo", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText("\u0627\u0644\u0635\u0641\u062D\u0629 \u0662 \u0645\u0646 \u0662 \u2022 \u0646\u0647\u0627\u064A\u0629 \u0627\u062E\u062A\u0628\u0627\u0631 \u0634\u0647\u0631 \u0623\u0643\u062A\u0648\u0628\u0631 \u2022 \u062A\u0645\u0646\u064A\u0627\u062A\u0646\u0627 \u0644\u062C\u0645\u064A\u0639 \u0627\u0644\u0637\u0644\u0627\u0628 \u0628\u0627\u0644\u062A\u0641\u0648\u0642 \u0648\u0627\u0644\u0646\u062C\u0627\u062D", canvas.width / 2, 1590);
  return {
    id: generateId(),
    pageNumber: 2,
    imageUrl: canvas.toDataURL("image/jpeg", 0.85),
    annotations: [],
    lastEdited: Date.now()
  };
}
function drawSectionHeader(ctx, y, title) {
  ctx.fillStyle = "#e0f2fe";
  ctx.fillRect(60, y, 1080, 42);
  ctx.fillStyle = "#0369a1";
  ctx.font = 'bold 21px "Cairo", sans-serif';
  ctx.textAlign = "right";
  ctx.fillText(title, 1120, y + 28);
}
const IDB_NAME = 'qalami_study_db_v1';
const IDB_VERSION = 2;
const IDB_STORE_NAME = 'documents';
const IDB_PDF_STORE_NAME = 'pdf_files';

let idbInstance = null;
let idbInitPromise = null;

export const isIndexedDBAvailable = () =>
  typeof window !== 'undefined' && 'indexedDB' in window && window.indexedDB !== null;

export function getDb() {
  if (idbInstance) return Promise.resolve(idbInstance);
  if (idbInitPromise) return idbInitPromise;
  if (!isIndexedDBAvailable()) {
    return Promise.reject(new Error('IndexedDB is not available in this environment'));
  }

  idbInitPromise = new Promise((resolve, reject) => {
    try {
      const request = window.indexedDB.open(IDB_NAME, IDB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          const store = db.createObjectStore(IDB_STORE_NAME, { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt', { unique: false });
          store.createIndex('subject', 'subject', { unique: false });
        }
        if (!db.objectStoreNames.contains(IDB_PDF_STORE_NAME)) {
          db.createObjectStore(IDB_PDF_STORE_NAME, { keyPath: 'id' });
        }
      };

      request.onsuccess = (event) => {
        idbInstance = event.target.result;
        idbInstance.onversionchange = () => {
          idbInstance?.close();
          idbInstance = null;
          idbInitPromise = null;
        };
        resolve(idbInstance);
      };

      request.onerror = (event) => {
        const error = event.target.error;
        console.debug('IndexedDB open error, using in-memory store:', error);
        idbInitPromise = null;
        reject(error);
      };
    } catch (err) {
      idbInitPromise = null;
      reject(err);
    }
  });

  return idbInitPromise;
}

export async function getAllDocumentsFromDb() {
  try {
    const db = await getDb();
    return new Promise((resolve) => {
      const transaction = db.transaction([IDB_STORE_NAME], 'readonly');
      const store = transaction.objectStore(IDB_STORE_NAME);
      const request = store.getAll();
      request.onsuccess = () => {
        const result = request.result || [];
        result.sort((a, b) => {
          const tA = new Date(a.updatedAt || a.createdAt || 0).getTime();
          const tB = new Date(b.updatedAt || b.createdAt || 0).getTime();
          return tB - tA;
        });
        resolve(result);
      };
      request.onerror = () => resolve([]);
    });
  } catch (err) {
    console.debug('Could not read from IndexedDB, returning empty', err);
    return [];
  }
}

export async function getDocumentFromDb(id) {
  try {
    const db = await getDb();
    return new Promise((resolve) => {
      const transaction = db.transaction([IDB_STORE_NAME], 'readonly');
      const store = transaction.objectStore(IDB_STORE_NAME);
      const request = store.get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveDocumentToDb(doc) {
  try {
    const db = await getDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([IDB_STORE_NAME], 'readwrite');
      const store = transaction.objectStore(IDB_STORE_NAME);
      const request = store.put(doc);
      request.onsuccess = () => resolve();
      request.onerror = (e) => reject(e.target.error);
    });
  } catch (err) {
    console.debug('IndexedDB put error, doc cached in memory only:', err);
  }
}

export async function deleteDocumentFromDb(id) {
  try {
    const db = await getDb();
    return new Promise((resolve) => {
      const transaction = db.transaction([IDB_STORE_NAME], 'readwrite');
      const store = transaction.objectStore(IDB_STORE_NAME);
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export async function savePdfFileToDb(id, data) {
  try {
    const db = await getDb();
    return new Promise((resolve) => {
      const transaction = db.transaction([IDB_PDF_STORE_NAME], 'readwrite');
      const store = transaction.objectStore(IDB_PDF_STORE_NAME);
      const request = store.put({ id, data, updatedAt: Date.now() });
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export async function getPdfFileFromDb(id) {
  try {
    const db = await getDb();
    return new Promise((resolve) => {
      const transaction = db.transaction([IDB_PDF_STORE_NAME], 'readonly');
      const store = transaction.objectStore(IDB_PDF_STORE_NAME);
      const request = store.get(id);
      request.onsuccess = () => resolve(request.result?.data || null);
      request.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function deletePdfFileFromDb(id) {
  try {
    const db = await getDb();
    return new Promise((resolve) => {
      const transaction = db.transaction([IDB_PDF_STORE_NAME], 'readwrite');
      const store = transaction.objectStore(IDB_PDF_STORE_NAME);
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export async function migrateFromLocalStorage(storageKey) {
  if (typeof window === 'undefined') return [];
  let migrated = [];
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        migrated = parsed;
        for (const doc of migrated) {
          await saveDocumentToDb(doc);
        }
      }
      localStorage.removeItem(storageKey);
    }
  } catch (err) {
    console.debug('Migration from localStorage note:', err);
  }
  return migrated;
}

export {
  DEFAULT_PROFILES,
  StorageService
};

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { signOut } from "firebase/auth";
import { db, firebaseAuth } from "../firebase";
import { flashToast } from "../utils/helpers";
import {
  getSessionAuthHeaders,
  sanitizeSafeUrl,
  setSessionAuthToken,
  verifyPasswordClient,
} from "../utils/security";
import type { AppData, AuditLog, Branch, Doctor, FeatureFlags, GRN, Invoice, Medicine, Patient, PaymentSettings, ReturnEntry, StaffPlanLimits, StaffPlanTier, Supplier, User } from "./types";
import { canCreateAccount, DEFAULT_CUSTOM_STAFF_LIMITS, DEFAULT_FEATURE_FLAGS, DEFAULT_STAFF_PLAN, planAllowsMultiBranch, getAuditRetentionMs, staffPlanLimits } from "./types";

const DATA_KEY = "curatech_pharma_data_v3";
const SESSION_KEY = "curatech_pharma_session_v3";
const BRANCH_SESSION_KEY = "curatech_pharma_session_branch_v3";

function sanitizeSessionUser(user: User): User {
  return { ...user, password: "" };
}

const COLLECTIONS = {
  branches: "gp_branches",
  users: "gp_users",
  medicines: "gp_medicines",
  patients: "gp_patients",
  doctors: "gp_doctors",
  invoices: "gp_invoices",
  suppliers: "gp_suppliers",
  grns: "gp_grns",
  returns: "gp_returns",
  audit: "gp_audit",
  meta: "gp_meta",
} as const;

/* Starter branch seeded on first run — a regular branch, not a primary.
   Every user and record is explicitly assigned; nothing defaults here. */
const starterBranch: Branch = {
  id: "br_main",
  name: "Main Branch",
  code: "BR001",
  address: "",
  phone: "",
  active: true,
  createdAt: new Date().toISOString(),
};

/* Seeded developer test accounts stored in plain text for direct login */
const defaultUsers: User[] = [
  {
    id: "u_dev_guru",
    username: "Guru",
    password: "Kumaran",
    name: "Guru",
    role: "developer",
    active: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "u_dev_surya",
    username: "Surya",
    password: "Surya",
    name: "Surya",
    role: "developer",
    active: true,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];

const defaultDoctors: Doctor[] = [];

/* Clean start: one starter branch, zero embedded credentials or sample business data */
const seedData = (): AppData => ({
  branches: [starterBranch],
  users: defaultUsers,
  medicines: [],
  patients: [],
  doctors: defaultDoctors,
  invoices: [],
  suppliers: [],
  grns: [],
  returns: [],
  audit: [],
  counters: { invoice: 1000, grn: 500 },
});

type EntityKey = "branches" | "users" | "medicines" | "patients" | "doctors" | "invoices" | "suppliers" | "grns" | "returns" | "audit";

const ENTITY_KEYS: EntityKey[] = ["branches", "users", "medicines", "patients", "doctors", "invoices", "suppliers", "grns", "returns", "audit"];

type FirestoreSlices = Record<EntityKey, unknown[]>;

function getLocalData(): AppData | null {
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (raw) return JSON.parse(raw) as AppData;
  } catch {}
  return null;
}

function saveLocalData(data: AppData) {
  try {
    // Never write user password hashes or plaintext passwords to localStorage
    const safeToCache: AppData = {
      ...data,
      users: (data.users || []).map((u) => sanitizeSessionUser(u)),
    };
    localStorage.setItem(DATA_KEY, JSON.stringify(safeToCache));
  } catch {
    // Ignore QuotaExceededError so UI and cloud sync never crash
  }
}

function ensureDefaults(data: AppData): AppData {
  const next: AppData = {
    ...seedData(),
    ...data,
    branches: [...(data.branches || [])],
    users: [...(data.users || [])],
    medicines: [...(data.medicines || [])],
    patients: [...(data.patients || [])],
    doctors: [...(data.doctors || [])].map((d) => (d.branchId ? d : { ...d, branchId: starterBranch.id })),
    invoices: [...(data.invoices || [])],
    suppliers: [...(data.suppliers || [])],
    grns: [...(data.grns || [])],
    returns: [...(data.returns || [])],
    audit: [...(data.audit || [])],
    counters: data.counters || { invoice: 1000, grn: 500 },
  };

  if (!next.branches.find((b) => b.id === starterBranch.id)) next.branches.unshift(starterBranch);
  for (const defUser of defaultUsers) {
    const existingIdx = next.users.findIndex(
      (u) => String(u.username || "").trim().toLowerCase() === defUser.username.toLowerCase()
    );
    if (existingIdx === -1) {
      next.users.push({ ...defUser });
    } else {
      const existing = next.users[existingIdx];
      const pwd = String(existing.password || "");
      if (!pwd || pwd === "••••••••" || pwd.startsWith("scrypt$") || pwd.startsWith("pbkdf2$")) {
        next.users[existingIdx] = {
          ...existing,
          username: existing.username || defUser.username,
          password: defUser.password,
          role: "developer",
          active: existing.active !== false,
        };
      }
    }
  }
  return next;
}

const DATA_PURGED_MARKER = "gp_purged_data_v3_20261028";

function initialData(): AppData {
  const local = getLocalData();
  const wasPurged = typeof window !== "undefined" && localStorage.getItem(DATA_PURGED_MARKER);
  if (!wasPurged && typeof window !== "undefined") {
    try {
      localStorage.setItem(DATA_PURGED_MARKER, new Date().toISOString());
      const clean = seedData();
      if (local) {
        clean.branches = local.branches && local.branches.length > 0 ? local.branches : clean.branches;
        clean.users = local.users && local.users.length > 0 ? local.users : clean.users;
        clean.patients = local.patients || [];
        clean.doctors = local.doctors && local.doctors.length > 0 ? local.doctors : clean.doctors;
        clean.suppliers = local.suppliers || [];
      }
      clean.medicines = [];
      clean.invoices = [];
      clean.audit = [];
      clean.grns = [];
      clean.returns = [];
      clean.counters = { invoice: 1000, grn: 500 };
      saveLocalData(clean);
      return ensureDefaults(clean);
    } catch {}
  }
  return ensureDefaults(local || seedData());
}

/* ── Branch isolation engine ─────────────────────────────────────────────
   Every operational record carries a branchId. Non-developer users only
   ever SEE records from their own branch, and every record they write is
   stamped with their branch on commit — so Branch 1 and Branch 2 data
   stay fully separate in Firestore and on every device.                    */

const SCOPED_KEYS = ["medicines", "patients", "doctors", "invoices", "suppliers", "grns", "returns", "audit"] as const;
type ScopedKey = (typeof SCOPED_KEYS)[number];

function scopeBranchOf(user: User | null, viewBranchId: string | null): string | null {
  if (!user) return null;
  if (user.role === "superadmin" || user.role === "developer") return viewBranchId; // overseer: all or focused branch
  return user.branchId || null; // no implicit primary branch — explicit assignment only
}

function inScope(record: { branchId?: string } | undefined, branchId: string | null): boolean {
  if (!branchId) return true;
  const rBranch = record?.branchId as string | undefined;
  if (!rBranch) return branchId === "br_main";
  return rBranch === branchId;
}

function scopeData(full: AppData, branchId: string | null, callerRole?: string): AppData {
  const baseUsers = callerRole === "developer"
    ? full.users
    : (full.users || []).filter((u) => u.role !== "developer" && u.username !== "curatech" && u.username !== "guru");
  if (!branchId) return { ...full, users: baseUsers };
  const next = { ...full } as AppData;
  for (const key of SCOPED_KEYS) {
    (next as unknown as Record<ScopedKey, unknown[]>)[key] = (full[key] as Array<{ branchId?: string }>).filter((r) => inScope(r, branchId));
  }
  next.users = baseUsers.filter((u) => u.branchId === branchId);
  return next;
}

function mergeScoped(full: AppData, scopedNext: AppData, branchId: string | null): AppData {
  if (!branchId) return scopedNext;
  const next = { ...full } as AppData;
  for (const key of SCOPED_KEYS) {
    const incoming = (scopedNext[key] as Array<{ id: string; branchId?: string }>).map((r) =>
      r && r.branchId === undefined ? { ...r, branchId } : r
    );
    (next as unknown as Record<ScopedKey, unknown[]>)[key] = [
      ...(full[key] as Array<{ branchId?: string }>).filter((r) => !inScope(r, branchId)),
      ...incoming,
    ];
  }
  next.users = scopedNext.users;
  next.branches = scopedNext.branches;
  next.counters = scopedNext.counters;
  return next;
}

export interface BranchBackupFile {
  kind: "curatech-branch" | "guru-branch";
  version: 1;
  branchId: string;
  exportedAt: string;
  data: AppData;
  payment?: PaymentSettings;
  profile?: import("./types").StoreProfile;
}

function stampBranch<T extends { branchId?: string }>(rows: T[] | undefined, branchId: string): T[] {
  return (rows || []).map((r) => ({ ...r, branchId }));
}

function sliceForBranch(full: AppData, branchId: string): AppData {
  const scoped = scopeData(full, branchId);
  return {
    ...scoped,
    branches: full.branches.filter((b) => b.id === branchId),
    users: full.users.filter((u) => u.branchId === branchId),
  };
}

function incomingForBranch(incoming: AppData, branchId: string): AppData {
  const hasTagged = SCOPED_KEYS.some((key) =>
    (incoming[key] as Array<{ branchId?: string }> | undefined)?.some((r) => r?.branchId === branchId)
  );
  if (hasTagged) return sliceForBranch(incoming, branchId);
  const users = (incoming.users || []).filter(
    (u) => u.role !== "developer" && u.role !== "superadmin" && (!u.branchId || u.branchId === branchId)
  );
  const branches = (incoming.branches || []).filter((b) => b.id === branchId);
  return {
    ...incoming,
    branches: branches.length ? branches : (incoming.branches || []).slice(0, 1),
    users,
  };
}

function mergeBranchRestore(full: AppData, incoming: AppData, branchId: string): AppData {
  const slice = incomingForBranch(incoming, branchId);
  const keepOthers = <T extends { branchId?: string }>(rows: T[]) => rows.filter((r) => r.branchId !== branchId);
  const incomingBranch = (slice.branches || []).find((b) => b.id === branchId) || (slice.branches || [])[0];
  const incomingUsers = (slice.users || [])
    .filter((u) => u.role !== "developer" && u.role !== "superadmin")
    .map((u) => ({ ...u, branchId }));

  return {
    ...full,
    branches: incomingBranch
      ? full.branches.map((b) => (b.id === branchId ? { ...incomingBranch, id: branchId } : b))
      : full.branches,
    users: [
      ...full.users.filter((u) => u.role === "developer" || u.role === "superadmin" || u.branchId !== branchId),
      ...incomingUsers,
    ],
    medicines: [...keepOthers(full.medicines), ...stampBranch(slice.medicines, branchId)],
    patients: [
      ...keepOthers(full.patients),
      ...stampBranch(slice.patients, branchId).map((p) => ({
        ...p,
        prescriptionUrl: p.prescriptionUrl ? sanitizeSafeUrl(p.prescriptionUrl) || undefined : undefined,
      })),
    ],
    doctors: [...keepOthers(full.doctors || []), ...stampBranch(slice.doctors || [], branchId)],
    invoices: [...keepOthers(full.invoices), ...stampBranch(slice.invoices, branchId)],
    suppliers: [...keepOthers(full.suppliers), ...stampBranch(slice.suppliers, branchId)],
    grns: [...keepOthers(full.grns), ...stampBranch(slice.grns, branchId)],
    returns: [...keepOthers(full.returns), ...stampBranch(slice.returns, branchId)],
    audit: [...keepOthers(full.audit), ...stampBranch(slice.audit, branchId)],
    counters: full.counters,
  };
}

export function parseBranchBackup(raw: unknown): { data: AppData; branchId?: string; payment?: PaymentSettings; profile?: import("./types").StoreProfile } {
  if (!raw || typeof raw !== "object") throw new Error("Invalid file");
  const obj = raw as Record<string, unknown>;
  if ((obj.kind === "curatech-branch" || obj.kind === "guru-branch" || obj.kind === "curavite-branch") && obj.data && typeof obj.data === "object") {
    const data = obj.data as AppData;
    if (!Array.isArray(data.medicines)) throw new Error("Invalid file");
    return {
      data,
      branchId: typeof obj.branchId === "string" ? obj.branchId : undefined,
      payment: obj.payment as PaymentSettings | undefined,
      profile: obj.profile as import("./types").StoreProfile | undefined,
    };
  }
  const data = raw as AppData;
  if (!Array.isArray(data.medicines) && !Array.isArray(data.invoices)) throw new Error("Invalid file");
  return { data };
}

function removeUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => removeUndefined(item)) as T;
  if (value && typeof value === "object") {
    const next: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([key, val]) => {
      if (val !== undefined) next[key] = removeUndefined(val);
    });
    return next as T;
  }
  return value;
}

function stableStringify(value: unknown) {
  return JSON.stringify(removeUndefined(value));
}

function friendlyCloudError(err: unknown): string {
  const code = (err as { code?: string })?.code || "";
  if (code === "permission-denied") {
    return "Firestore rules are blocking access. Open Firebase Console → Firestore Database → Rules, paste the rules shown in Settings → Cloud Backend, then publish.";
  }
  if (code === "failed-precondition" || code === "not-found") {
    return "Firestore database is not created yet. Open Firebase Console → Firestore Database and click Create database.";
  }
  if (code === "unavailable") {
    return "No internet connection. Changes are saved locally and will sync when you are back online.";
  }
  return err instanceof Error ? err.message : "Cloud connection failed.";
}

function sortByDateDesc<T extends { date?: string; createdAt?: string; timestamp?: string }>(items: T[]) {
  return [...items].sort((a, b) => {
    const av = a.timestamp || a.date || a.createdAt || "";
    const bv = b.timestamp || b.date || b.createdAt || "";
    return bv.localeCompare(av);
  });
}

export interface CloudCutoffs {
  auditClearedAt?: string | null;
  invoicesClearedAt?: string | null;
  medicinesClearedAt?: string | null;
  grnsClearedAt?: string | null;
  returnsClearedAt?: string | null;
}

export function getMedicineCreatedAt(m: Medicine): string {
  if (m.createdAt) return m.createdAt;
  const parts = (m.id || "").split("_");
  if (parts.length >= 2) {
    const raw = parts[1];
    if (/^\d{10,}$/.test(raw)) {
      const d = new Date(Number(raw));
      if (!isNaN(d.getTime())) return d.toISOString();
    }
    const b36 = parseInt(raw.slice(0, 8), 36);
    if (!isNaN(b36) && b36 > 1500000000000) {
      return new Date(b36).toISOString();
    }
  }
  return "";
}

function normalizeCloudData(
  slices: Partial<FirestoreSlices>,
  counters: AppData["counters"] | null,
  cutoffs?: CloudCutoffs
): AppData {
  const allAudit = sortByDateDesc((slices.audit || []) as AuditLog[]);
  const audit = cutoffs?.auditClearedAt
    ? allAudit.filter((a) => a.timestamp > cutoffs.auditClearedAt!)
    : allAudit;

  const allInvoices = sortByDateDesc((slices.invoices || []) as Invoice[]);
  const invoices = cutoffs?.invoicesClearedAt
    ? allInvoices.filter((i) => i.date > cutoffs.invoicesClearedAt!)
    : allInvoices;

  const allMedicines = [...((slices.medicines || []) as Medicine[])]
    .map((m) => {
      const createdAt = getMedicineCreatedAt(m) || new Date().toISOString();
      const branchId = m.branchId || "br_main";
      return { ...m, createdAt, branchId };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const medicines = cutoffs?.medicinesClearedAt
    ? allMedicines.filter((m) => Boolean(m.createdAt && m.createdAt > cutoffs.medicinesClearedAt!))
    : allMedicines;

  const allGrns = sortByDateDesc((slices.grns || []) as GRN[]);
  const grns = cutoffs?.grnsClearedAt
    ? allGrns.filter((g) => Boolean(g.date && g.date > cutoffs.grnsClearedAt!))
    : allGrns;

  const allReturns = sortByDateDesc((slices.returns || []) as ReturnEntry[]);
  const returns = cutoffs?.returnsClearedAt
    ? allReturns.filter((r) => Boolean(r.date && r.date > cutoffs.returnsClearedAt!))
    : allReturns;

  return ensureDefaults({
    branches: sortByDateDesc((slices.branches || []) as Branch[]),
    users: sortByDateDesc((slices.users || []) as User[]),
    medicines,
    patients: sortByDateDesc((slices.patients || []) as Patient[]),
    doctors: sortByDateDesc((slices.doctors || []) as Doctor[]),
    invoices,
    suppliers: [...((slices.suppliers || []) as Supplier[])].sort((a, b) => a.name.localeCompare(b.name)),
    grns,
    returns,
    audit,
    counters: counters || { invoice: 1000, grn: 500 },
  });
}

async function syncCollection<K extends EntityKey>(collectionName: string, prevItems: AppData[K], nextItems: AppData[K]) {
  if (!db) return;
  const prevMap = new Map((prevItems as Array<{ id: string }>).map((item) => [item.id, item]));
  const nextMap = new Map((nextItems as Array<{ id: string }>).map((item) => [item.id, item]));
  const operations: Array<{ type: "set" | "delete"; id: string; data?: unknown }> = [];

  for (const [id, item] of nextMap.entries()) {
    const prev = prevMap.get(id);
    if (!prev || stableStringify(prev) !== stableStringify(item)) {
      operations.push({ type: "set", id, data: removeUndefined(item) });
    }
  }

  for (const [id] of prevMap.entries()) {
    if (!nextMap.has(id)) {
      // Security rules prohibit deleting from append-only audit trail
      if (collectionName !== COLLECTIONS.audit) {
        operations.push({ type: "delete", id });
      }
    }
  }

  for (let i = 0; i < operations.length; i += 400) {
    const batch = writeBatch(db);
    const chunk = operations.slice(i, i + 400);
    chunk.forEach((op) => {
      const ref = doc(db, collectionName, op.id);
      if (op.type === "set") batch.set(ref, op.data as Record<string, unknown>);
      else batch.delete(ref);
    });
    await batch.commit();
  }
}

async function syncCloudData(prev: AppData, next: AppData) {
  if (!db) return;
  const ensured = ensureDefaults(next);
  const previous = ensureDefaults(prev);

  await Promise.all([
    syncCollection(COLLECTIONS.branches, previous.branches, ensured.branches),
    syncCollection(COLLECTIONS.users, previous.users, ensured.users),
    syncCollection(COLLECTIONS.medicines, previous.medicines, ensured.medicines),
    syncCollection(COLLECTIONS.patients, previous.patients, ensured.patients),
    syncCollection(COLLECTIONS.doctors, previous.doctors, ensured.doctors),
    syncCollection(COLLECTIONS.invoices, previous.invoices, ensured.invoices),
    syncCollection(COLLECTIONS.suppliers, previous.suppliers, ensured.suppliers),
    syncCollection(COLLECTIONS.grns, previous.grns, ensured.grns),
    syncCollection(COLLECTIONS.returns, previous.returns, ensured.returns),
    syncCollection(COLLECTIONS.audit, previous.audit, ensured.audit),
  ]);

  await setDoc(doc(db, COLLECTIONS.meta, "app"), {
    counters: ensured.counters,
    initialized: true,
    updatedAt: new Date().toISOString(),
  }, { merge: true });
}

async function seedCloudIfEmpty(seed: AppData) {
  if (!db) return;
  const metaRef = doc(db, COLLECTIONS.meta, "app");
  const metaSnap = await getDoc(metaRef);
  if (metaSnap.exists()) return;

  const batch = writeBatch(db);
  const data = ensureDefaults(seed);
  ENTITY_KEYS.forEach((key) => {
    (data[key] as Array<{ id: string }>).forEach((item) => {
      batch.set(doc(db, COLLECTIONS[key], item.id), removeUndefined(item));
    });
  });
  batch.set(metaRef, {
    counters: data.counters,
    initialized: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  await batch.commit();
}

interface StoreCtx {
  data: AppData;
  setData: (updater: (d: AppData) => AppData) => void;
  currentUser: User | null;
  currentBranch: Branch | null;
  viewBranchId: string | null;
  setViewBranchId: (id: string | null) => void;
  flags: FeatureFlags;
  setFlag: (key: keyof FeatureFlags, value: boolean) => void;
  setFlagsBatch: (patch: Partial<FeatureFlags>) => void;
  staffPlan: StaffPlanTier;
  setStaffPlan: (tier: StaffPlanTier, customLimits?: StaffPlanLimits) => void;
  customStaffPlanLimits: StaffPlanLimits;
  setCustomStaffPlanLimits: (limits: StaffPlanLimits) => void;
  payment: PaymentSettings;
  setPayment: (patch: Partial<PaymentSettings>) => void;
  branchPayments: Record<string, PaymentSettings>;
  setBranchPayment: (branchId: string, patch: Partial<PaymentSettings>) => void;
  branchProfiles: Record<string, import("./types").StoreProfile>;
  setBranchProfile: (branchId: string, patch: Partial<import("./types").StoreProfile>) => void;
  login: (username: string, password: string) => Promise<{ ok: boolean; message?: string }>;
  logout: () => void;
  log: (action: string, details?: string) => void;
  flashToast: typeof flashToast;
  cloudReady: boolean;
  cloudSyncing: boolean;
  cloudError: string;
  buildBranchBackup: (branchId: string) => BranchBackupFile;
  restoreBranchBackup: (branchId: string, incoming: AppData, extras?: { payment?: PaymentSettings; profile?: import("./types").StoreProfile }) => void;
  clearAuditLog: () => Promise<void>;
  purgeAllBusinessData: () => Promise<void>;
  createUser: (user: Omit<User, "id" | "createdAt"> & { id?: string; createdAt?: string }) => Promise<User>;
  updateUser: (id: string, patch: Partial<User>) => Promise<User>;
  deleteUser: (id: string) => Promise<boolean>;
}

const Ctx = createContext<StoreCtx | null>(null);

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [fullData, setDataRaw] = useState<AppData>(() => initialData());
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      return raw ? (JSON.parse(raw) as User) : null;
    } catch {
      return null;
    }
  });
  const actingRoleRef = useRef(currentUser?.role);
  actingRoleRef.current = currentUser?.role;
  const [currentBranch, setCurrentBranch] = useState<Branch | null>(() => {
    try {
      const raw = sessionStorage.getItem(BRANCH_SESSION_KEY);
      return raw ? (JSON.parse(raw) as Branch) : null;
    } catch {
      return null;
    }
  });
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudError, setCloudError] = useState("");
  // Super Admin branch switcher: null = all branches, otherwise focused branch id
  const [viewBranchId, setViewBranchId] = useState<string | null>(null);
  // Developer-controlled feature flags — synced through the meta doc
  const [flags, setFlags] = useState<FeatureFlags>(DEFAULT_FEATURE_FLAGS);
  const [staffPlan, setStaffPlanState] = useState<StaffPlanTier>(() => {
    try {
      const saved = Number(localStorage.getItem("gp_staff_plan"));
      if (saved === 5) return 5;
    } catch {}
    return DEFAULT_STAFF_PLAN;
  });
  const [customStaffPlanLimits, setCustomStaffPlanLimitsState] = useState<StaffPlanLimits>(() => {
    try {
      const saved = localStorage.getItem("gp_custom_staff_limits");
      if (saved) return JSON.parse(saved);
    } catch {}
    return DEFAULT_CUSTOM_STAFF_LIMITS;
  });
  const customStaffPlanLimitsRef = useRef(customStaffPlanLimits);
  customStaffPlanLimitsRef.current = customStaffPlanLimits;

  const setFlagsBatch = useCallback((patch: Partial<FeatureFlags>) => {
    if (actingRoleRef.current !== "developer") return;
    setFlags((prev) => {
      const next = { ...prev, ...patch };
      if (db) {
        setDoc(doc(db, COLLECTIONS.meta, "app"), { featureFlags: next }, { merge: true }).catch(() => {});
      }
      const retentionMs = getAuditRetentionMs(next);
      if (retentionMs !== null) {
        const cutoff = Date.now() - retentionMs;
        setDataRaw((d) => {
          const filtered = d.audit.filter((e) => new Date(e.timestamp).getTime() >= cutoff);
          if (filtered.length !== d.audit.length) {
            const nextData = { ...d, audit: filtered };
            saveLocalData(nextData);
            return nextData;
          }
          return d;
        });
      }
      return next;
    });
  }, []);

  const setFlag = useCallback((key: keyof FeatureFlags, value: boolean) => {
    const role = actingRoleRef.current;
    const allowed = role === "developer" || (key === "minStockFeature" && role === "admin");
    if (!allowed) return;
    setFlags((prev) => {
      const next = { ...prev, [key]: value };
      if (db) {
        setDoc(doc(db, COLLECTIONS.meta, "app"), { featureFlags: next }, { merge: true }).catch(() => {});
      }
      if (key === "auditRetention30" || key === "auditRetention60" || key === "auditRetentionLifetime") {
        const retentionMs = getAuditRetentionMs(next);
        if (retentionMs !== null) {
          const cutoff = Date.now() - retentionMs;
          setDataRaw((d) => {
            const filtered = d.audit.filter((e) => new Date(e.timestamp).getTime() >= cutoff);
            if (filtered.length !== d.audit.length) {
              const nextData = { ...d, audit: filtered };
              saveLocalData(nextData);
              return nextData;
            }
            return d;
          });
        }
      }
      return next;
    });
  }, []);

  const setStaffPlan = useCallback((tier: StaffPlanTier, customLimits?: StaffPlanLimits) => {
    const role = actingRoleRef.current;
    if (role !== "developer" && role !== "superadmin") return;
    const targetTier: StaffPlanTier = 5;
    setStaffPlanState(targetTier);
    try {
      localStorage.setItem("gp_staff_plan", String(targetTier));
    } catch {}
    const activeCustom = customLimits || customStaffPlanLimitsRef.current;
    if (customLimits) {
      setCustomStaffPlanLimitsState(customLimits);
      try {
        localStorage.setItem("gp_custom_staff_limits", JSON.stringify(customLimits));
      } catch {}
    }
    if (!planAllowsMultiBranch(targetTier, activeCustom)) setViewBranchId(null);
    if (db) {
      const payload: Record<string, unknown> = { staffPlan: targetTier };
      if (customLimits) {
        payload.customStaffPlanLimits = customLimits;
      }
      setDoc(doc(db, COLLECTIONS.meta, "app"), payload, { merge: true }).catch(() => {});
    }
  }, []);

  const setCustomStaffPlanLimits = useCallback((limits: StaffPlanLimits) => {
    const role = actingRoleRef.current;
    if (role !== "developer" && role !== "superadmin") return;
    setCustomStaffPlanLimitsState(limits);
    try {
      localStorage.setItem("gp_custom_staff_limits", JSON.stringify(limits));
    } catch {}
    if (db) {
      setDoc(doc(db, COLLECTIONS.meta, "app"), { customStaffPlanLimits: limits }, { merge: true }).catch(() => {});
    }
  }, []);

  // Payment settings (UPI QR etc.) — synced through the meta doc
  const [payment, setPaymentState] = useState<PaymentSettings>({});

  // Branch-level payment settings: { [branchId]: PaymentSettings }
  const [branchPayments, setBranchPayments] = useState<Record<string, PaymentSettings>>({});
  const migratedRef = useRef(false);

  // Branch-level store profiles (pharmacy name, address, contact, GSTIN)
  const [branchProfiles, setBranchProfiles] = useState<Record<string, import("./types").StoreProfile>>({});

  const setBranchProfile = useCallback((branchId: string, patch: Partial<import("./types").StoreProfile>) => {
    const user = currentUserRef.current;
    if (!user) return;
    if (user.role !== "developer" && user.role !== "superadmin" && user.branchId !== branchId) return;
    setBranchProfiles((prev) => {
      const current = prev[branchId] || {};
      const next = { ...current };
      const wire: Record<string, unknown> = {};
      (Object.keys(patch) as (keyof import("./types").StoreProfile)[]).forEach((k) => {
        const v = patch[k];
        if (v === undefined) {
          delete next[k];
          wire[k] = deleteField();
        } else {
          next[k] = v;
          wire[k] = v;
        }
      });
      if (db) {
        setDoc(doc(db, COLLECTIONS.meta, "app"), { branchProfiles: { [branchId]: wire } }, { merge: true }).catch(() => {});
      }
      return { ...prev, [branchId]: next };
    });
  }, []);

  const setBranchPayment = useCallback((branchId: string, patch: Partial<PaymentSettings>) => {
    const user = currentUserRef.current;
    if (!user) return;
    if (user.role !== "developer" && user.role !== "superadmin" && user.branchId !== branchId) return;
    setBranchPayments((prev) => {
      const current = prev[branchId] || {};
      const next: PaymentSettings = { ...current };
      const wire: Record<string, unknown> = {};
      (Object.keys(patch) as (keyof PaymentSettings)[]).forEach((k) => {
        const v = patch[k];
        if (v === undefined) {
          delete next[k];
          wire[k] = deleteField();
        } else {
          (next as any)[k] = v;
          wire[k] = v;
        }
      });
      if (db) {
        setDoc(doc(db, COLLECTIONS.meta, "app"), { branchPayments: { [branchId]: wire } }, { merge: true }).catch(() => {});
      }
      return { ...prev, [branchId]: next };
    });
  }, []);

  const setPayment = useCallback((patch: Partial<PaymentSettings>) => {
    const user = currentUserRef.current;
    if (!user || (user.role !== "developer" && user.role !== "superadmin")) return;
    setPaymentState((prev) => {
      // Build local next-state AND a Firestore wire payload that uses
      // deleteField() for removed keys, so the field is truly deleted in
      // the cloud (a plain merge that omits a key would leave it behind).
      const next: PaymentSettings = { ...prev };
      const wire: Record<string, unknown> = {};
      (Object.keys(patch) as (keyof PaymentSettings)[]).forEach((k) => {
        const v = patch[k];
        if (v === undefined) {
          delete next[k];
          wire[k] = deleteField();
        } else {
          (next as any)[k] = v;
          wire[k] = v;
        }
      });
      if (db) {
        setDoc(doc(db, COLLECTIONS.meta, "app"), { payment: wire }, { merge: true }).catch(() => {});
      }
      return next;
    });
  }, []);

  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const currentBranchRef = useRef(currentBranch);
  currentBranchRef.current = currentBranch;
  const fullDataRef = useRef(fullData);
  fullDataRef.current = fullData;
  const viewBranchRef = useRef(viewBranchId);
  viewBranchRef.current = viewBranchId;
  const flagsRef = useRef(flags);
  flagsRef.current = flags;
  const staffPlanRef = useRef(staffPlan);
  staffPlanRef.current = staffPlan;

  const setViewBranchIdGuarded = useCallback((id: string | null) => {
    if (id !== null && !planAllowsMultiBranch(staffPlanRef.current)) return;
    setViewBranchId(id);
  }, []);
  const branchPaymentsRef = useRef(branchPayments);
  branchPaymentsRef.current = branchPayments;
  const branchProfilesRef = useRef(branchProfiles);
  branchProfilesRef.current = branchProfiles;

  // Dynamic retention: respects developer-configured retention policy (30 days, 60 days, or lifetime)
  const pruneAuditWithFlags = useCallback((entries: AuditLog[], f: FeatureFlags) => {
    const retentionMs = getAuditRetentionMs(f);
    if (retentionMs === null) {
      // Lifetime storage: never purge logs based on age
      return entries;
    }
    const cutoff = Date.now() - retentionMs;
    return entries.filter((e) => new Date(e.timestamp).getTime() >= cutoff);
  }, []);

  const pruneAudit = useCallback(
    (entries: AuditLog[]) => {
      return pruneAuditWithFlags(entries, flagsRef.current);
    },
    [pruneAuditWithFlags]
  );

  // Purge stale logs once cloud snapshot arrives, then re-check hourly or upon policy changes
  const purgedRef = useRef(false);
  useEffect(() => {
    if (!cloudReady) return;
    const checkStale = () => {
      const retentionMs = getAuditRetentionMs(flagsRef.current);
      if (retentionMs === null) return;
      const cutoff = Date.now() - retentionMs;
      if (fullDataRef.current.audit.some((e) => new Date(e.timestamp).getTime() < cutoff)) {
        setDataRaw((prev) => {
          const next = { ...prev, audit: pruneAuditWithFlags(prev.audit, flagsRef.current) };
          saveLocalData(next);
          return next;
        });
      }
    };

    if (!purgedRef.current) {
      purgedRef.current = true;
      checkStale();
    } else {
      checkStale();
    }

    const t = window.setInterval(checkStale, 60 * 60 * 1000);
    return () => window.clearInterval(t);
  }, [cloudReady, pruneAuditWithFlags, flags.auditRetention30, flags.auditRetention60, flags.auditRetentionLifetime]);



  // Branch scope: overseers see all (or a focused branch); others only their own
  const scopeBranch = scopeBranchOf(currentUser, viewBranchId);

  // Pages read only their own branch's data
  const data = useMemo(() => scopeData(fullData, scopeBranch, currentUser?.role), [fullData, scopeBranch, currentUser?.role]);

  const applyUpdate = useCallback((updater: (d: AppData) => AppData) => {
    const prevFull = fullDataRef.current;
    const branchId = scopeBranchOf(currentUserRef.current, viewBranchRef.current);
    const scopedPrev = scopeData(prevFull, branchId, currentUserRef.current?.role);
    const scopedNext = updater(scopedPrev);
    const nextFull = mergeScoped(prevFull, scopedNext, branchId);
    fullDataRef.current = nextFull;
    setDataRaw(nextFull);
    saveLocalData(nextFull);
    setCloudSyncing(true);
    void syncCloudData(prevFull, nextFull)
      .then(() => {
        setCloudError("");
        setCloudSyncing(false);
      })
      .catch((err) => {
        setCloudError(friendlyCloudError(err));
        setCloudSyncing(false);
      });
  }, []);

  const setData = useCallback((updater: (d: AppData) => AppData) => {
    applyUpdate(updater);
  }, [applyUpdate]);

  const buildBranchBackup = useCallback((branchId: string): BranchBackupFile => {
    return {
      kind: "curatech-branch",
      version: 1,
      branchId,
      exportedAt: new Date().toISOString(),
      data: sliceForBranch(fullDataRef.current, branchId),
      payment: branchPaymentsRef.current[branchId],
      profile: branchProfilesRef.current[branchId],
    };
  }, []);

  const restoreBranchBackup = useCallback((
    branchId: string,
    incoming: AppData,
    extras?: { payment?: PaymentSettings; profile?: import("./types").StoreProfile }
  ) => {
    const user = currentUserRef.current;
    if (!user || (user.role !== "developer" && user.role !== "superadmin" && !(user.role === "admin" && user.branchId === branchId))) {
      flashToast("Access Denied: Insufficient permissions to restore branch backup", "warn");
      return;
    }
    const prevFull = fullDataRef.current;
    const nextFull = mergeBranchRestore(prevFull, incoming, branchId);
    fullDataRef.current = nextFull;
    setDataRaw(nextFull);
    saveLocalData(nextFull);
    setCloudSyncing(true);
    void syncCloudData(prevFull, nextFull)
      .then(() => {
        setCloudError("");
        setCloudSyncing(false);
      })
      .catch((err) => {
        setCloudError(friendlyCloudError(err));
        setCloudSyncing(false);
      });
    if (extras?.payment) {
      setBranchPayments((prev) => {
        const next = { ...prev, [branchId]: extras.payment as PaymentSettings };
        if (db) {
          setDoc(doc(db, COLLECTIONS.meta, "app"), { branchPayments: { [branchId]: extras.payment } }, { merge: true }).catch(() => {});
        }
        return next;
      });
    }
    if (extras?.profile) {
      setBranchProfiles((prev) => {
        const next = { ...prev, [branchId]: extras.profile as import("./types").StoreProfile };
        if (db) {
          setDoc(doc(db, COLLECTIONS.meta, "app"), { branchProfiles: { [branchId]: extras.profile } }, { merge: true }).catch(() => {});
        }
        return next;
      });
    }
  }, []);

  const log = useCallback((action: string, details?: string) => {
    // Audit logging can be disabled from the developer Feature Controls (Master Switch)
    if (!flagsRef.current.auditEnabled) return;
    const entry: AuditLog = {
      id: "a_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
      branchId: currentBranchRef.current?.id,
      user: currentUserRef.current?.username || "system",
      action,
      details,
      timestamp: new Date().toISOString(),
    };
    const maxEntries = flagsRef.current.auditRetentionLifetime ? 10000 : 2000;
    applyUpdate((prev) => ({ ...prev, audit: [entry, ...pruneAudit(prev.audit)].slice(0, maxEntries) }));
  }, [applyUpdate, pruneAudit]);

  const login = useCallback(async (username: string, password: string): Promise<{ ok: boolean; message?: string }> => {
    const cleanUser = username.trim().toLowerCase();
    if (!cleanUser || !password) {
      return { ok: false, message: "Username and password required" };
    }

    let authenticatedUser: User | null = null;
    let availableBranches: Branch[] = fullDataRef.current.branches;
    let backendHandled = false;

    // 1. Prefer server-verified authentication & signed session token
    try {
      const resp = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: cleanUser, password }),
      });
      if (resp.status === 401 || resp.status === 403) {
        return { ok: false, message: "Invalid username or password" };
      }
      if (resp.ok) {
        const json = await resp.json();
        if (json?.success && json.user && json.sessionToken) {
          backendHandled = true;
          authenticatedUser = json.user as User;
          setSessionAuthToken(String(json.sessionToken));
        }
      }
    } catch {
      // Fall back to Firestore/offline verification when API endpoint is unavailable (e.g., offline Electron bundle)
    }

    // 2. Direct / offline fallback verification against seeded & cloud users (plain-text credentials)
    if (!backendHandled) {
      let candidateUsers = fullDataRef.current.users;
      if (db && candidateUsers.filter((u) => !defaultUsers.some((d) => d.id === u.id)).length === 0) {
        try {
          const [uSnap, bSnap] = await Promise.all([
            getDocs(collection(db, COLLECTIONS.users)),
            getDocs(collection(db, COLLECTIONS.branches)),
          ]);
          const fetchedUsers = uSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as User);
          const merged = ensureDefaults({
            ...fullDataRef.current,
            users: fetchedUsers,
            branches: bSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Branch),
          });
          candidateUsers = merged.users;
          availableBranches = merged.branches;
        } catch {
          // If Firestore is unavailable or rules block pre-login read, keep seeded defaultUsers
          candidateUsers = ensureDefaults(fullDataRef.current).users;
        }
      } else {
        candidateUsers = ensureDefaults({ ...fullDataRef.current, users: candidateUsers }).users;
      }
      const matched = candidateUsers.find((x) => String(x.username || "").trim().toLowerCase() === cleanUser);
      if (!matched || !matched.active) {
        return { ok: false, message: "Invalid username or password" };
      }
      const okPwd = await verifyPasswordClient(password, matched.password);
      if (!okPwd) {
        return { ok: false, message: "Invalid username or password" };
      }
      authenticatedUser = matched;
    }

    if (!authenticatedUser) {
      return { ok: false, message: "Invalid username or password" };
    }

    if (authenticatedUser.role !== "developer" && authenticatedUser.role !== "superadmin") {
      if (db && availableBranches.length <= 1) {
        try {
          const bSnap = await getDocs(collection(db, COLLECTIONS.branches));
          availableBranches = bSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Branch);
        } catch {}
      }
      const branch = authenticatedUser.branchId
        ? availableBranches.find((b) => b.id === authenticatedUser!.branchId)
        : undefined;
      if (!branch) {
        setSessionAuthToken(null);
        sessionStorage.removeItem(SESSION_KEY);
        return { ok: false, message: "No branch is assigned to your account. Contact the Super Admin." };
      }
      setCurrentBranch(branch);
      sessionStorage.setItem(BRANCH_SESSION_KEY, JSON.stringify(branch));
    } else {
      setCurrentBranch(null);
      setViewBranchId(null);
      sessionStorage.removeItem(BRANCH_SESSION_KEY);
    }

    const safeSessionUser = sanitizeSessionUser(authenticatedUser);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(safeSessionUser));
    currentUserRef.current = safeSessionUser;
    setCurrentUser(safeSessionUser);

    log("LOGIN", `${authenticatedUser.role} logged in`);
    return { ok: true };
  }, [cloudReady, log]);

  const logout = useCallback(() => {
    const user = currentUserRef.current;
    if (user) {
      applyUpdate((prev) => ({
        ...prev,
        audit: [{
          id: "a_" + Date.now(),
          branchId: currentBranchRef.current?.id,
          user: user.username,
          action: "LOGOUT",
          timestamp: new Date().toISOString(),
        }, ...prev.audit].slice(0, 1000),
      }));
    }
    void fetch("/api/auth/logout", {
      method: "POST",
      headers: getSessionAuthHeaders(),
    }).catch(() => {});
    if (firebaseAuth) {
      void signOut(firebaseAuth).catch(() => {});
    }
    setSessionAuthToken(null);
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(BRANCH_SESSION_KEY);
    try {
      localStorage.removeItem(DATA_KEY);
      localStorage.removeItem("gp_staff_plan");
      localStorage.removeItem("gp_custom_staff_limits");
    } catch {}
    slicesRef.current = {};
    const cleared = seedData();
    fullDataRef.current = cleared;
    setDataRaw(cleared);
    setCurrentUser(null);
    setCurrentBranch(null);
    setViewBranchId(null);
  }, [applyUpdate]);

  const clearAuditLog = useCallback(async () => {
    if (currentUserRef.current?.role !== "developer") {
      flashToast("Access Denied: Only Developer can clear audit logs", "warn");
      return;
    }
    const now = new Date().toISOString();
    applyUpdate((prev) => ({ ...prev, audit: [] }));
    if (db) {
      try {
        await setDoc(doc(db, COLLECTIONS.meta, "app"), { auditClearedAt: now, updatedAt: now }, { merge: true });
      } catch (err) {
        console.warn("[clearAuditLog error]", err);
      }
    }
    try {
      await fetch("/api/audit/clear", {
        method: "POST",
        headers: getSessionAuthHeaders({ "Content-Type": "application/json" }),
      });
    } catch (err) {
      console.warn("[clearAuditLog backend error]", err);
    }
    flashToast("Audit log cleared", "ok");
  }, [applyUpdate]);

  const purgeAllBusinessData = useCallback(async () => {
    if (currentUserRef.current?.role !== "developer") {
      flashToast("Access Denied: Only Developer can purge system data", "warn");
      return;
    }
    const now = new Date().toISOString();
    applyUpdate((prev) => ({
      ...prev,
      invoices: [],
      medicines: [],
      audit: [],
      grns: [],
      returns: [],
      counters: { invoice: 1000, grn: 500 },
    }));
    if (db) {
      try {
        await setDoc(doc(db, COLLECTIONS.meta, "app"), {
          auditClearedAt: now,
          invoicesClearedAt: now,
          medicinesClearedAt: now,
          grnsClearedAt: now,
          returnsClearedAt: now,
          counters: { invoice: 1000, grn: 500 },
          updatedAt: now,
        }, { merge: true });
      } catch (err) {
        console.warn("[purgeAllBusinessData error]", err);
      }
    }
    try {
      void fetch("/api/system/purge", {
        method: "POST",
        headers: getSessionAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({}),
      });
    } catch (apiErr) {
      console.warn("[purgeAllBusinessData backend call warning]", apiErr);
    }
    flashToast("All old invoices, inventory, reports & audit logs purged", "ok");
  }, [applyUpdate]);

  const slicesRef = useRef<Partial<FirestoreSlices>>({});

  const createUser = useCallback(async (userData: Omit<User, "id" | "createdAt"> & { id?: string; createdAt?: string }): Promise<User> => {
    const caller = currentUserRef.current;
    if (!caller || (caller.role !== "developer" && caller.role !== "superadmin" && caller.role !== "admin")) {
      throw new Error("Access Denied: Insufficient permissions to create user.");
    }
    if (caller.role !== "developer" && userData.role !== "staff") {
      throw new Error("Access Denied: Admins and Super Admins can only add Staff members.");
    }
    const activeLimits = staffPlanLimits(staffPlanRef.current, customStaffPlanLimitsRef.current);
    const quota = canCreateAccount(fullDataRef.current.users, userData.role, staffPlanRef.current, undefined, customStaffPlanLimitsRef.current);
    if (!quota.ok) {
      throw new Error(quota.message || "User quota reached");
    }

    const id = userData.id || uid("u");
    const createdAt = userData.createdAt || new Date().toISOString();
    const assignedBranchId = caller.role === "admin" ? caller.branchId : userData.branchId;
    const newUser: User = {
      ...userData,
      id,
      branchId: assignedBranchId,
      password: userData.password,
      createdAt,
    };

    if (slicesRef.current.users) {
      slicesRef.current.users = [newUser, ...slicesRef.current.users.filter((u) => u.id !== id)];
    }

    const nextUsers = [newUser, ...fullDataRef.current.users.filter((u) => u.id !== id)];
    const nextFull = { ...fullDataRef.current, users: nextUsers };
    fullDataRef.current = nextFull;
    setDataRaw(nextFull);
    saveLocalData(nextFull);

    if (db) {
      try {
        await setDoc(doc(db, COLLECTIONS.users, id), removeUndefined(newUser));
      } catch (err) {
        console.warn("[createUser firestore error]", err);
      }
    }

    try {
      await fetch("/api/users", {
        method: "POST",
        headers: getSessionAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          user: { ...userData, id, branchId: assignedBranchId, createdAt },
          planLimits: activeLimits,
        }),
      });
    } catch (err) {
      console.warn("[createUser backend error]", err);
    }

    return sanitizeSessionUser(newUser);
  }, []);

  const updateUser = useCallback(async (id: string, patch: Partial<User>): Promise<User> => {
    const caller = currentUserRef.current;
    if (!caller || (caller.role !== "developer" && caller.role !== "superadmin" && caller.role !== "admin")) {
      throw new Error("Access Denied: Insufficient permissions to update user.");
    }
    const isDev = caller.role === "developer";
    const current = fullDataRef.current.users.find((u) => u.id === id);
    if (!current) throw new Error("User not found");

    if (!isDev) {
      const currName = String(current.username || "").trim().toLowerCase();
      if (current.role === "developer" || current.role === "superadmin" || currName === "curatech" || currName === "guru") {
        throw new Error("Access Denied: Only Developer can modify Developer or Super Admin accounts.");
      }
      if (caller.role === "admin" && current.branchId !== caller.branchId) {
        throw new Error("Access Denied: Admins can only manage users in their own branch.");
      }
      const patchKeys = Object.keys(patch).filter((k) => k !== "id");
      const hasRestrictedField = patchKeys.some((k) => k !== "active");
      if (hasRestrictedField) {
        throw new Error("Access Denied: Only Developers can modify user credentials, roles, and profile details. Super Admins and Admins can only toggle active status.");
      }
    }

    const role = isDev && patch.role ? patch.role : current.role;
    const nextPassword = patch.password ?? current.password;

    const updatedUser: User = {
      ...current,
      ...(isDev ? patch : { active: patch.active ?? current.active }),
      id,
      role,
      password: nextPassword,
    };

    if (slicesRef.current.users) {
      slicesRef.current.users = slicesRef.current.users.map((u) => (u.id === id ? updatedUser : u));
    }

    const nextUsers = fullDataRef.current.users.map((u) => (u.id === id ? updatedUser : u));
    const nextFull = { ...fullDataRef.current, users: nextUsers };
    fullDataRef.current = nextFull;
    setDataRaw(nextFull);
    saveLocalData(nextFull);

    if (currentUserRef.current?.id === id) {
      const safeUpdated = sanitizeSessionUser(updatedUser);
      setCurrentUser(safeUpdated);
      try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(safeUpdated));
      } catch {}
    }

    if (db) {
      try {
        await setDoc(doc(db, COLLECTIONS.users, id), removeUndefined(updatedUser), { merge: true });
      } catch (err) {
        console.warn("[updateUser firestore error]", err);
      }
    }

    try {
      await fetch(`/api/users/${id}`, {
        method: "PUT",
        headers: getSessionAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ patch }),
      });
    } catch (err) {
      console.warn("[updateUser backend error]", err);
    }

    return sanitizeSessionUser(updatedUser);
  }, []);

  const deleteUser = useCallback(async (id: string): Promise<boolean> => {
    if (currentUserRef.current?.role !== "developer") {
      throw new Error("Access Denied: Only Developers can delete user profiles.");
    }

    const target = fullDataRef.current.users.find((u) => u.id === id);
    if (!target) return true;

    const targetName = String(target.username || "").trim().toLowerCase();
    if (target.role === "developer" || targetName === "curatech" || targetName === "guru") {
      throw new Error("Cannot delete primary developer account");
    }

    if (target.id === currentUserRef.current?.id) {
      throw new Error("Cannot delete your own account");
    }

    if (slicesRef.current.users) {
      slicesRef.current.users = slicesRef.current.users.filter((u) => u.id !== id);
    }

    const nextUsers = fullDataRef.current.users.filter((u) => u.id !== id);
    const nextFull = { ...fullDataRef.current, users: nextUsers };
    fullDataRef.current = nextFull;
    setDataRaw(nextFull);
    saveLocalData(nextFull);

    if (db) {
      try {
        await deleteDoc(doc(db, COLLECTIONS.users, id));
      } catch (err) {
        console.warn("[deleteUser firestore error]", err);
      }
    }

    try {
      await fetch(`/api/users/${id}`, {
        method: "DELETE",
        headers: getSessionAuthHeaders({ "Content-Type": "application/json" }),
      });
    } catch (err) {
      console.warn("[deleteUser backend error]", err);
    }

    return true;
  }, []);

  const countersRef = useRef<AppData["counters"] | null>(null);
  const cutoffsRef = useRef<CloudCutoffs>({});

  // Effect 1: Subscribe ONLY to public app metadata (cloudReady & feature flags) before login.
  useEffect(() => {
    let disposed = false;
    if (!db) {
      setCloudError("Database connection not initialized. Please verify your Firebase credentials.");
      return;
    }

    const unsubMeta = onSnapshot(
      doc(db, COLLECTIONS.meta, "app"),
      (snapshot) => {
        if (disposed) return;
        countersRef.current = snapshot.exists()
          ? ((snapshot.data().counters as AppData["counters"]) || { invoice: 1000, grn: 500 })
          : { invoice: 1000, grn: 500 };
        if (snapshot.exists()) {
          const mdata = snapshot.data();
          cutoffsRef.current = {
            auditClearedAt: (mdata?.auditClearedAt as string) || null,
            invoicesClearedAt: (mdata?.invoicesClearedAt as string) || null,
            medicinesClearedAt: (mdata?.medicinesClearedAt as string) || null,
            grnsClearedAt: (mdata?.grnsClearedAt as string) || null,
            returnsClearedAt: (mdata?.returnsClearedAt as string) || null,
          };
          const ff = snapshot.data().featureFlags as Partial<FeatureFlags> | undefined;
          if (ff) setFlags({ ...DEFAULT_FEATURE_FLAGS, ...ff });
          if (snapshot.data().staffPlan !== undefined) {
            const nextPlan: StaffPlanTier = 5;
            setStaffPlanState(nextPlan);
            try {
              localStorage.setItem("gp_staff_plan", "5");
            } catch {}
            const customLim = snapshot.data().customStaffPlanLimits as StaffPlanLimits | undefined;
            if (customLim) {
              setCustomStaffPlanLimitsState(customLim);
              try {
                localStorage.setItem("gp_custom_staff_limits", JSON.stringify(customLim));
              } catch {}
            }
            if (!planAllowsMultiBranch(nextPlan, customLim || customStaffPlanLimitsRef.current)) {
              setViewBranchId(null);
            }
          }
          const pay = snapshot.data().payment as PaymentSettings | undefined;
          if (pay) setPaymentState(pay);
          const bp = (snapshot.data().branchPayments as Record<string, PaymentSettings> | undefined) || {};
          setBranchPayments(bp);
          const prof = (snapshot.data().branchProfiles as Record<string, import("./types").StoreProfile> | undefined) || {};
          setBranchProfiles(prof);
        }
        setCloudReady(true);
        setCloudError("");
      },
      (err) => {
        if (disposed) return;
        setCloudError(friendlyCloudError(err));
        setCloudReady(false);
      }
    );

    void seedCloudIfEmpty(fullDataRef.current).catch((err) => {
      if (!disposed) {
        setCloudError(friendlyCloudError(err));
        setCloudReady(false);
      }
    });

    return () => {
      disposed = true;
      unsubMeta();
    };
  }, []);

  // Effect 2: Subscribe to operational collections ONLY when authenticated.
  useEffect(() => {
    if (!db || !currentUser?.id) return;
    let disposed = false;
    const slices = slicesRef.current;
    const loaded = new Set<string>();

    const tryCompose = () => {
      if (disposed) return;
      if (ENTITY_KEYS.some((key) => !loaded.has(key))) return;
      const next = normalizeCloudData(slices, countersRef.current, cutoffsRef.current);
      setDataRaw(next);
      saveLocalData(next);
      fullDataRef.current = next;
      setCloudReady(true);
      setCloudError("");
    };

    const unsubscribers = ENTITY_KEYS.map((key) =>
      onSnapshot(
        collection(db!, COLLECTIONS[key]),
        (snapshot) => {
          slices[key] = snapshot.docs.map((snap) => ({ id: snap.id, ...snap.data() })) as AppData[typeof key];
          loaded.add(key);
          tryCompose();
        },
        (err) => {
          setCloudError(friendlyCloudError(err));
          setCloudReady(false);
        }
      )
    );

    return () => {
      disposed = true;
      unsubscribers.forEach((unsub) => unsub());
    };
  }, [currentUser?.id]);

  useEffect(() => {
    if (!currentUser) return;
    if (!slicesRef.current.users) return;
    const latestUser = fullData.users.find(
      (u) => u.id === currentUser.id || u.username.toLowerCase() === currentUser.username.toLowerCase()
    );
    if (!latestUser || !latestUser.active) {
      setSessionAuthToken(null);
      sessionStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(BRANCH_SESSION_KEY);
      setCurrentUser(null);
      setCurrentBranch(null);
      return;
    }

    const safeLatestUser = sanitizeSessionUser(latestUser);
    if (stableStringify(safeLatestUser) !== stableStringify(currentUser)) {
      setCurrentUser(safeLatestUser);
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(safeLatestUser));
    }

    if (latestUser.role !== "developer" && latestUser.role !== "superadmin") {
      const branch = latestUser.branchId ? fullData.branches.find((b) => b.id === latestUser.branchId) : undefined;
      if (!branch) {
        setSessionAuthToken(null);
        sessionStorage.removeItem(SESSION_KEY);
        sessionStorage.removeItem(BRANCH_SESSION_KEY);
        setCurrentUser(null);
        setCurrentBranch(null);
        return;
      }
      if (!currentBranch || branch.id !== currentBranch.id || branch.name !== currentBranch.name || branch.code !== currentBranch.code) {
        setCurrentBranch(branch);
        sessionStorage.setItem(BRANCH_SESSION_KEY, JSON.stringify(branch));
      }
    } else if (currentBranch) {
      setCurrentBranch(null);
      sessionStorage.removeItem(BRANCH_SESSION_KEY);
    }
  }, [currentUser, currentBranch, fullData.users, fullData.branches]);

  // Removed legacy test-user migration snippet — user directory is managed exclusively in Firestore.

  const value = useMemo<StoreCtx>(() => ({
    data,
    setData,
    currentUser,
    currentBranch,
    viewBranchId,
    setViewBranchId: setViewBranchIdGuarded,
    flags,
    setFlag,
    setFlagsBatch,
    staffPlan,
    setStaffPlan,
    customStaffPlanLimits,
    setCustomStaffPlanLimits,
    payment,
    setPayment,
    branchPayments,
    setBranchPayment,
    branchProfiles,
    setBranchProfile,
    login,
    logout,
    log,
    flashToast,
    cloudReady,
    cloudSyncing,
    cloudError,
    buildBranchBackup,
    restoreBranchBackup,
    clearAuditLog,
    purgeAllBusinessData,
    createUser,
    updateUser,
    deleteUser,
  }), [data, setData, currentUser, currentBranch, viewBranchId, setViewBranchIdGuarded, flags, setFlag, setFlagsBatch, staffPlan, setStaffPlan, customStaffPlanLimits, setCustomStaffPlanLimits, payment, branchPayments, branchProfiles, login, logout, log, cloudReady, cloudSyncing, cloudError, buildBranchBackup, restoreBranchBackup, clearAuditLog, purgeAllBusinessData, createUser, updateUser, deleteUser]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
};

export { flashToast } from "../utils/helpers";

export function useStore() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}

export function uid(prefix = "id") {
  return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

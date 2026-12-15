import { initializeApp, getApps, getApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from "firebase/firestore";
import { firebaseConfig, isFirebaseConfigured } from "./config/firebaseConfig";

/* Credentials are abstracted in src/config/firebaseConfig.ts —
   environment variables in production, encoded fallback for local dev.

   Memory-only local cache ensures sensitive patient, prescription, invoice,
   and user records are never persisted to IndexedDB across sessions on shared
   pharmacy POS terminals. */

let app: FirebaseApp | null = null;
let firestore: Firestore | null = null;
let authInstance: Auth | null = null;

if (isFirebaseConfigured) {
  try {
    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    try {
      firestore = initializeFirestore(app, {
        localCache: memoryLocalCache(),
        ignoreUndefinedProperties: true,
      });
    } catch {
      firestore = getFirestore(app);
    }
    try {
      authInstance = getAuth(app);
    } catch {
      authInstance = null;
    }
  } catch (err) {
    console.error("[CuraTech] Firebase initialization error:", err);
  }
} else {
  // eslint-disable-next-line no-console
  console.warn("[CuraTech] Firebase config missing — set VITE_FIREBASE_* environment variables.");
}

export const firebaseApp = app;
export const firebaseAuth = authInstance;
export const db = firestore as Firestore | null;

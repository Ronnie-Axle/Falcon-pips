import {
  getApp,
  getApps,
  initializeApp,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";

import {
  browserLocalPersistence,
  browserSessionPersistence,
  inMemoryPersistence,
  getAuth,
  setPersistence,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

import { getFirestore } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

import { ENV } from "./env.generated.js";

const firebaseConfig = {
  apiKey: ENV.FIREBASE_API_KEY,
  authDomain: ENV.FIREBASE_AUTH_DOMAIN,
  projectId: ENV.FIREBASE_PROJECT_ID,
  storageBucket: ENV.FIREBASE_STORAGE_BUCKET,
  messagingSenderId: ENV.FIREBASE_MESSAGING_SENDER_ID,
  appId: ENV.FIREBASE_APP_ID,
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);

export const db = getFirestore(app);

/**
 * Initialize auth persistence with graceful fallback for iOS Safari Private Browsing
 * and other environments where IndexedDB/localStorage may be unavailable.
 * Priority: localPersistence > sessionPersistence > inMemoryPersistence
 */
async function initializeAuthPersistence() {
  const persistenceOptions = [
    { name: "local", instance: browserLocalPersistence },
    { name: "session", instance: browserSessionPersistence },
    { name: "memory", instance: inMemoryPersistence },
  ];

  for (const { name, instance } of persistenceOptions) {
    try {
      await setPersistence(auth, instance);
      // Only log in development
      if (typeof process !== "undefined" && process.env?.NODE_ENV === "development") {
        console.debug(`[Firebase Auth] Using ${name} persistence`);
      }
      return; // Success - exit early
    } catch (error) {
      // Continue to next fallback if this persistence fails
      const isUnsupported =
        error.code === "auth/operation-not-supported-in-this-environment" ||
        error.code === "auth/operation-not-allowed" ||
        error.message?.includes("IndexedDB") ||
        error.message?.includes("storage");
      if (!isUnsupported) {
        // Re-throw unexpected errors
        throw error;
      }
      if (typeof process !== "undefined" && process.env?.NODE_ENV === "development") {
        console.debug(`[Firebase Auth] ${name} persistence unavailable, trying fallback:`, error.message);
      }
    }
  }

  // If all persistence options fail, auth will work but won't persist across reloads
  if (typeof process !== "undefined" && process.env?.NODE_ENV === "development") {
    console.warn("[Firebase Auth] All persistence options exhausted; auth state will not persist across page loads");
  }
}

export const authPersistenceReady = initializeAuthPersistence();

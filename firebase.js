import {
  getApp,
  getApps,
  initializeApp,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";

import {
  browserLocalPersistence,
  getAuth,
  setPersistence,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

import { getFirestore } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyASw0vIch5mrkgwsrhE8rzDjev9OOB4_3g",
  authDomain: "falcon-pips.firebaseapp.com",
  projectId: "falcon-pips",
  storageBucket: "falcon-pips.firebasestorage.app",
  messagingSenderId: "777091193946",
  appId: "1:777091193946:web:2a10e88db7e44563948c63",
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);

export const db = getFirestore(app);

export const authPersistenceReady = setPersistence(
  auth,
  browserLocalPersistence,
);

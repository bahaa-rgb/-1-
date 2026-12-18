import firebase from 'firebase/compat/app';
import 'firebase/compat/auth';
import 'firebase/compat/firestore';

// Exact preserved Firebase configuration for project "bahaasoftpro"
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDosw3s_V3fPGV18jbWpEmOMJjqEf96Lu4',
  authDomain: 'bahaasoftpro.firebaseapp.com',
  databaseURL: 'https://bahaasoftpro-default-rtdb.firebaseio.com',
  projectId: 'bahaasoftpro',
  storageBucket: 'bahaasoftpro.firebasestorage.app',
  messagingSenderId: '853959853484',
  appId: '1:853959853484:web:c0143cbe86b318eeb0e609',
  measurementId: 'G-D6M4HVS7YF',
} as const;

export const FIREBASE_SDK_URLS = [
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js',
];

export function bindBundledFirebase(): typeof firebase {
  if (typeof window !== 'undefined') {
    const win = window as unknown as Record<string, unknown>;
    if (!win.firebase) {
      win.firebase = firebase;
    }
    if (!firebase.apps.length) {
      firebase.initializeApp(FIREBASE_CONFIG);
    }
  }
  return firebase;
}

export default firebase;

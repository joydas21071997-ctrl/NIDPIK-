import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId); /* CRITICAL: Required for Firestore Enterprise/Database instance */
export const auth = getAuth(app);
export const storage = getStorage(app, firebaseConfig.storageBucket);

const isCrawlerAgent =
  typeof navigator !== 'undefined' &&
  /googlebot|bingbot|slurp|duckduckbot|baiduspider|yandexbot|oai-searchbot|gptbot|perplexitybot|claudebot|applebot/i.test(
    navigator.userAgent
  );

// Validate connection on admin boot without opening idle WebChannel streams for crawlers or public readers
async function testConnection() {
  if (isCrawlerAgent) return;
  if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/admin')) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('[Firebase] Please verify your Firestore configuration or network status.');
    }
  }
}
testConnection();

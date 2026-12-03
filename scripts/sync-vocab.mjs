import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { getFirestore, collection, getDocs, query, orderBy } from 'firebase/firestore';

/**
 * Loads key=value pairs from .env into process.env if not already set.
 */
function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function promptInput(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function main() {
  loadDotEnv();

  const firebaseConfig = {
    apiKey: process.env.VITE_FIREBASE_API_KEY,
    authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.VITE_FIREBASE_PROJECT_ID,
    storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.VITE_FIREBASE_APP_ID,
  };

  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
    console.error('Missing VITE_FIREBASE_* environment variables in .env');
    process.exit(1);
  }

  const email = process.env.ADMIN_EMAIL || (await promptInput('Admin Email: '));
  const password = process.env.ADMIN_PASSWORD || (await promptInput('Admin Password: '));

  if (!email || !password) {
    console.error('Admin email and password are required to sync Firestore vocabulary.');
    process.exit(1);
  }

  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);

  console.log('Signing in as Admin...');
  await signInWithEmailAndPassword(auth, email, password);

  console.log('Fetching vocabulary collection from Firestore...');
  const q = query(collection(db, 'vocabulary'), orderBy('german', 'asc'));
  const snapshot = await getDocs(q);

  const words = snapshot.docs.map((docSnap) => ({
    id: docSnap.id,
    ...docSnap.data(),
  }));

  const outPath = path.resolve(process.cwd(), 'src/database/initialVocabulary.json');
  fs.writeFileSync(outPath, JSON.stringify(words, null, 2) + '\n', 'utf-8');

  console.log(`Synced ${words.length} vocabulary entries to src/database/initialVocabulary.json`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Sync failed:', err);
  process.exit(1);
});

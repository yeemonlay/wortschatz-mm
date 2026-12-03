import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
  getFirestore,
  collection,
  getDocs,
  doc,
  writeBatch,
} from 'firebase/firestore';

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
    console.error('Admin email and password are required to push vocabulary to Firestore.');
    process.exit(1);
  }

  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const db = getFirestore(app);

  console.log('Signing in as Admin...');
  await signInWithEmailAndPassword(auth, email, password);

  console.log('Fetching existing Firestore vocabulary for duplicate check...');
  const snapshot = await getDocs(collection(db, 'vocabulary'));
  const existingGerman = new Set();
  snapshot.docs.forEach((d) => {
    const german = d.data()?.german;
    if (typeof german === 'string') {
      existingGerman.add(german.trim().toLowerCase());
    }
  });

  const localPath = path.resolve(process.cwd(), 'src/database/initialVocabulary.json');
  const localWords = JSON.parse(fs.readFileSync(localPath, 'utf-8'));

  const toAdd = [];
  let skipped = 0;

  for (const w of localWords) {
    const key = (w.german || '').trim().toLowerCase();
    if (!key || existingGerman.has(key)) {
      skipped++;
      continue;
    }
    existingGerman.add(key);
    toAdd.push(w);
  }

  if (toAdd.length === 0) {
    console.log(`All ${localWords.length} words already exist in Firestore (${skipped} skipped).`);
    process.exit(0);
  }

  const CHUNK_SIZE = 450;
  let uploaded = 0;

  for (let i = 0; i < toAdd.length; i += CHUNK_SIZE) {
    const chunk = toAdd.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const word of chunk) {
      const ref = word.id
        ? doc(db, 'vocabulary', word.id)
        : doc(collection(db, 'vocabulary'));
      batch.set(ref, { ...word, id: ref.id });
    }
    await batch.commit();
    uploaded += chunk.length;
  }

  console.log(`Push complete: ${uploaded} added to Firestore, ${skipped} duplicates skipped.`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Push failed:', err);
  process.exit(1);
});

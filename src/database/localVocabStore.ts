import { VocabularyWord } from '@/types';
import { VOCAB_BUILD_TIME, VOCAB_KEY, VOCAB_PAYLOAD } from 'virtual:vocab-bundle';

const LEGACY_DB_NAME = 'wortschatz_local_db';
const OTA_DB_NAME = 'wortschatz_ota_cache';
const OTA_STORE_NAME = 'snapshots';
const OTA_SNAPSHOT_KEY = 'latest';

export interface OtaVocabSnapshot {
  version: string;
  updatedAt: number;
  wordCount: number;
  key: string;
  payload: string;
}

let cachedInMemory: VocabularyWord[] | null = null;
let initPromise: Promise<VocabularyWord[]> | null = null;
let legacyCleaned = false;

/**
 * Removes any legacy plaintext IndexedDB created by earlier builds.
 */
function cleanupLegacyIndexedDb(): void {
  if (legacyCleaned || typeof indexedDB === 'undefined') return;
  legacyCleaned = true;
  try {
    indexedDB.deleteDatabase(LEGACY_DB_NAME);
  } catch {
    // Ignore cleanup errors in restricted environments
  }
}

function openOtaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(OTA_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OTA_STORE_NAME)) {
        db.createObjectStore(OTA_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open OTA cache'));
  });
}

export async function getCachedOtaSnapshot(): Promise<OtaVocabSnapshot | null> {
  try {
    const db = await openOtaDb();
    return await new Promise<OtaVocabSnapshot | null>((resolve) => {
      const tx = db.transaction(OTA_STORE_NAME, 'readonly');
      const store = tx.objectStore(OTA_STORE_NAME);
      const req = store.get(OTA_SNAPSHOT_KEY);
      req.onsuccess = () => resolve((req.result as OtaVocabSnapshot | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function saveOtaSnapshot(snapshot: OtaVocabSnapshot): Promise<void> {
  try {
    const db = await openOtaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OTA_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OTA_STORE_NAME);
      const req = store.put(snapshot, OTA_SNAPSHOT_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch (err) {
    console.warn('Failed to persist OTA vocabulary snapshot:', err);
  }
}

/**
 * Returns the latest vocabulary timestamp available locally (build bundle vs cached OTA).
 */
export async function getLocalVocabUpdatedAt(): Promise<number> {
  const cached = await getCachedOtaSnapshot();
  return Math.max(VOCAB_BUILD_TIME || 0, cached?.updatedAt ?? 0);
}

/**
 * Decodes and decompresses an XOR-masked deflate vocabulary payload in memory.
 */
export async function decodeEncodedBundle(key: string, payload: string): Promise<VocabularyWord[]> {
  const binaryStr = atob(payload);
  const bytes = new Uint8Array(binaryStr.length);
  const keyBytes = new TextEncoder().encode(key);

  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i) ^ keyBytes[i % keyBytes.length];
  }

  const decompressedStream = new Response(bytes).body!.pipeThrough(
    new DecompressionStream('deflate')
  );
  const jsonText = await new Response(decompressedStream).text();
  const words = JSON.parse(jsonText) as VocabularyWord[];
  words.sort((a, b) => a.german.localeCompare(b.german));
  return words;
}

export function setCachedLocalVocabulary(words: VocabularyWord[]): void {
  cachedInMemory = words;
}

/**
 * Loads the vocabulary from the newest local source (OTA IndexedDB cache or bundled payload).
 * Leaves zero plaintext vocabulary data in IndexedDB or LocalStorage.
 */
export async function loadLocalVocabulary(): Promise<VocabularyWord[]> {
  cleanupLegacyIndexedDb();

  if (cachedInMemory) {
    return cachedInMemory;
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    const cachedOta = await getCachedOtaSnapshot();
    if (cachedOta && cachedOta.updatedAt > (VOCAB_BUILD_TIME || 0) && cachedOta.key && cachedOta.payload) {
      try {
        return await decodeEncodedBundle(cachedOta.key, cachedOta.payload);
      } catch (err) {
        console.warn('Cached OTA snapshot corrupt, falling back to bundled vocabulary:', err);
      }
    }
    return decodeEncodedBundle(VOCAB_KEY, VOCAB_PAYLOAD);
  })()
    .then((words) => {
      cachedInMemory = words;
      return words;
    })
    .finally(() => {
      initPromise = null;
    });

  return initPromise;
}

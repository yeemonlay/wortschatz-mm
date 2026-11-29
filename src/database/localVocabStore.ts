import { VocabularyWord } from '@/types';
import { VOCAB_KEY, VOCAB_PAYLOAD } from 'virtual:vocab-bundle';

const LEGACY_DB_NAME = 'wortschatz_local_db';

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

/**
 * Decodes and decompresses the build-time encoded vocabulary payload in memory.
 */
async function decodeBundledVocabulary(): Promise<VocabularyWord[]> {
  const binaryStr = atob(VOCAB_PAYLOAD);
  const bytes = new Uint8Array(binaryStr.length);
  const keyBytes = new TextEncoder().encode(VOCAB_KEY);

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

/**
 * Loads the vocabulary from the Service-Worker-cached encoded bundle into memory.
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

  initPromise = decodeBundledVocabulary()
    .then((words) => {
      cachedInMemory = words;
      return words;
    })
    .finally(() => {
      initPromise = null;
    });

  return initPromise;
}

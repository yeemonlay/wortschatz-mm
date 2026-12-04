import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { getVocabularyList } from './vocabularyService';
import { VocabularyWord } from '@/types';
import {
  OtaVocabSnapshot,
  decodeEncodedBundle,
  getLocalVocabUpdatedAt,
  saveOtaSnapshot,
  setCachedLocalVocabulary,
} from '@/database/localVocabStore';

const BUNDLE_COLLECTION = 'vocab_bundle';
const META_DOC_ID = 'meta';
const LATEST_DOC_ID = 'latest';

export interface VocabBundleMeta {
  version: string;
  updatedAt: number;
  wordCount: number;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function encodeVocabularyBundle(words: VocabularyWord[]): Promise<OtaVocabSnapshot> {
  const compactJson = JSON.stringify(words);
  const rawBytes = new TextEncoder().encode(compactJson);

  const compressedStream = new Response(rawBytes).body!.pipeThrough(
    new CompressionStream('deflate')
  );
  const compressedBuf = await new Response(compressedStream).arrayBuffer();
  const compressedBytes = new Uint8Array(compressedBuf);

  const updatedAt = Date.now();
  const version = `v-${updatedAt.toString(36)}`;
  const key = `wm-${version}-k9`;
  const keyBytes = new TextEncoder().encode(key);

  const masked = new Uint8Array(compressedBytes.length);
  for (let i = 0; i < compressedBytes.length; i++) {
    masked[i] = compressedBytes[i] ^ keyBytes[i % keyBytes.length];
  }

  return {
    version,
    updatedAt,
    wordCount: words.length,
    key,
    payload: uint8ToBase64(masked),
  };
}

/**
 * Admin-only: Compresses & publishes the current Firestore vocabulary into
 * `vocab_bundle/latest` and updates `vocab_bundle/meta` for public OTA sync.
 */
export async function publishVocabularySnapshot(): Promise<VocabBundleMeta> {
  const words = await getVocabularyList();
  const snapshot = await encodeVocabularyBundle(words);

  await setDoc(doc(db, BUNDLE_COLLECTION, LATEST_DOC_ID), snapshot);

  const meta: VocabBundleMeta = {
    version: snapshot.version,
    updatedAt: snapshot.updatedAt,
    wordCount: snapshot.wordCount,
  };
  await setDoc(doc(db, BUNDLE_COLLECTION, META_DOC_ID), meta);

  return meta;
}

/**
 * Public: Checks `vocab_bundle/meta` (1 read) and only fetches `vocab_bundle/latest`
 * if a newer published snapshot exists. Returns decoded words when updated, or null.
 */
export async function syncPublicVocabulary(): Promise<VocabularyWord[] | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }

  const localUpdatedAt = await getLocalVocabUpdatedAt();
  const metaSnap = await getDoc(doc(db, BUNDLE_COLLECTION, META_DOC_ID));
  if (!metaSnap.exists()) {
    return null;
  }

  const meta = metaSnap.data() as VocabBundleMeta;
  if (!meta.updatedAt || meta.updatedAt <= localUpdatedAt) {
    return null;
  }

  const latestSnap = await getDoc(doc(db, BUNDLE_COLLECTION, LATEST_DOC_ID));
  if (!latestSnap.exists()) {
    return null;
  }

  const snapshot = latestSnap.data() as OtaVocabSnapshot;
  if (!snapshot.key || !snapshot.payload) {
    return null;
  }

  const words = await decodeEncodedBundle(snapshot.key, snapshot.payload);
  await saveOtaSnapshot(snapshot);
  setCachedLocalVocabulary(words);
  return words;
}

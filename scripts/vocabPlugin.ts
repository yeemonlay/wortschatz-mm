import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { Plugin } from 'vite';

const VIRTUAL_ID = 'virtual:vocab-bundle';
const RESOLVED_VIRTUAL_ID = '\0' + VIRTUAL_ID;

/**
 *XOR-masks a buffer with a repeating key so the raw compressed bytes
 *are not trivially recognizable in the compiled JS bundle.
 */
function xorMask(buf: Buffer, key: Buffer): Buffer {
  const out = Buffer.allocUnsafe(buf.length);
  for (let i = 0; i < buf.length; i++) {
    out[i] = buf[i] ^ key[i % key.length];
  }
  return out;
}

/**
 * Vite plugin that reads `src/database/initialVocabulary.json` at build/dev time,
 * compresses it with zlib deflate, XOR-masks it, and exposes it as `virtual:vocab-bundle`.
 * No raw `vocabulary.json` file is ever emitted into `dist/`.
 */
export function vocabBuildPlugin(): Plugin {
  const vocabPath = path.resolve(process.cwd(), 'src/database/initialVocabulary.json');

  return {
    name: 'wortschatz-vocab-bundle',
    resolveId(id) {
      if (id === VIRTUAL_ID) {
        return RESOLVED_VIRTUAL_ID;
      }
      return null;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_ID) return null;

      // Ensure Vite watches the source JSON in dev mode
      this.addWatchFile(vocabPath);

      const rawJson = fs.readFileSync(vocabPath, 'utf-8');
      const parsed = JSON.parse(rawJson);
      const compactJson = JSON.stringify(parsed);

      const hash = crypto
        .createHash('sha256')
        .update(compactJson)
        .digest('hex')
        .slice(0, 16);

      const maxUpdatedAt = Array.isArray(parsed)
        ? parsed.reduce(
            (max: number, item: { updatedAt?: number }) =>
              typeof item?.updatedAt === 'number' && item.updatedAt > max
                ? item.updatedAt
                : max,
            0
          )
        : 0;

      const keyStr = `wm-${hash}-k9`;
      const keyBuf = Buffer.from(keyStr, 'utf-8');
      const compressed = zlib.deflateSync(Buffer.from(compactJson, 'utf-8'), { level: 9 });
      const masked = xorMask(compressed, keyBuf);
      const payload = masked.toString('base64');

      return `
export const VOCAB_HASH = ${JSON.stringify(hash)};
export const VOCAB_KEY = ${JSON.stringify(keyStr)};
export const VOCAB_PAYLOAD = ${JSON.stringify(payload)};
export const VOCAB_BUILD_TIME = ${JSON.stringify(maxUpdatedAt)};
`;
    },
  };
}

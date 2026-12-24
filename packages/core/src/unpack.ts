import { unzipSync } from 'fflate';
import { DocumentError } from './pdf.js';
import { readEmail } from './email.js';

export type Packed = { name: string; bytes: Uint8Array };
const NOISE = /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$|~\$)/i;
export const LIMITS = { files: 1000, bytes: 500 * 1024 * 1024 };

/** Contenu d'une archive ZIP. Les limites protègent d'une archive piégée. */
export function readZip(bytes: Uint8Array): Packed[] {
  let total = 0, n = 0;
  try {
    const files = unzipSync(bytes, { filter: (f) => {
      if (f.name.endsWith('/') || NOISE.test(f.name)) return false;
      total += f.originalSize; if (++n > LIMITS.files || total > LIMITS.bytes) throw new DocumentError('ARCHIVE_TOO_LARGE');
      return true;
    } });
    return Object.entries(files).map(([name, b]) => ({ name: name.split('/').at(-1)!, bytes: b }));
  } catch (e) { throw e instanceof DocumentError ? e : new DocumentError('ARCHIVE_INVALID'); }
}

/** Documents contenus dans un autre : fichiers d'une archive ou pièces jointes d'un e-mail. */
export async function unpack(bytes: Uint8Array, format: string | null): Promise<Packed[]> {
  if (format === 'archive') return readZip(bytes);
  if (format === 'email') return (await readEmail(bytes)).attachments.map(({ name, bytes: b }) => ({ name, bytes: b }));
  return [];
}

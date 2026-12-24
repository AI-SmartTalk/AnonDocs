import { createRequire } from 'node:module';
import path from 'node:path';
import { createWorker, type Worker } from 'tesseract.js';

const require = createRequire(import.meta.url);
export type OcrWord = { text: string; x0: number; y0: number; x1: number; y1: number };

/** Lecture des scans, en local : le modèle français est livré avec le paquet, rien n'est téléchargé. */
export class Ocr {
  private constructor(private readonly worker: Worker) {}
  static async create(options: { langPath?: string; lang?: string } = {}) {
    const langPath = options.langPath ?? path.join(path.dirname(require.resolve('@tesseract.js-data/fra/package.json')), '4.0.0_best_int');
    return new Ocr(await createWorker(options.lang ?? 'fra', 1, { langPath, gzip: true, cacheMethod: 'none' }));
  }
  async words(image: Buffer): Promise<{ items: OcrWord[]; confidence: number }> {
    const { data } = await this.worker.recognize(image, {}, { blocks: true, text: false });
    const items = (data.blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((l) => l.words)
      .filter((w) => w.text.trim()).map((w) => ({ text: w.text, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }));
    return { items, confidence: data.confidence };
  }
  close() { return this.worker.terminate(); }
}

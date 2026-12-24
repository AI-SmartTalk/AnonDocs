import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { DocumentError, Ocr, read, redact, sniff } from '@aismarttalk/anondocs-core';
import type { Leak, Warning } from '@aismarttalk/anondocs-core';
import { config } from '../config';
import { ClientSafeError } from '../utils/client-error';
import { anonymizationService, AnonymizeTextResponse } from './anonymization.service';
import { LLMProvider } from './llm.service';

const DOWNLOADS = './downloads';
const FILE = /^anonymized-[0-9a-f-]{36}\.(docx|xlsx|pdf)$/;
const MESSAGES: Record<string, string> = {
  PDF_PASSWORD: 'This PDF is password protected.',
  PDF_INVALID: 'This PDF could not be read.',
  DOCX_INVALID: 'This DOCX could not be read.',
  XLSX_INVALID: 'This workbook could not be read.',
  EMAIL_INVALID: 'This message could not be read.',
  TOO_MANY_PAGES: 'This document has too many pages.',
};

export type DocumentResult = AnonymizeTextResponse & {
  warnings: Warning[];
  /** Personal data still readable in the copy after redaction. Empty when the check found nothing. */
  leaks: Leak[];
  filename?: string;
};

export class DocumentService {
  private ocr?: Promise<Ocr>;
  private queue: Promise<unknown> = Promise.resolve();

  /** One document at a time: pages are drawn in memory, and two large files together could exhaust a small server. */
  anonymize(bytes: Uint8Array, originalName: string, provider?: LLMProvider, progress?: EventEmitter): Promise<DocumentResult> {
    const run = this.queue.then(() => this.process(bytes, originalName, provider, progress));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Reads, redacts, then attacks the copy. DOCX keep their formatting; PDFs are flattened, so nothing remains under the boxes. */
  private async process(bytes: Uint8Array, originalName: string, provider?: LLMProvider, progress?: EventEmitter): Promise<DocumentResult> {
    const ocr = config.ocr && ['pdf', 'docx', 'image'].includes(sniff(bytes, originalName) ?? '') ? await this.reader() : null;
    const options = { fileName: originalName, ocr, maxPages: config.maxPages, imageCheck: 'needed' as const };
    try {
      const source = await read(bytes, options);
      if (!source.text.trim()) throw new ClientSafeError('Could not extract text from document');
      const { response, rules } = await anonymizationService.process(source.text, provider, progress);
      if (source.format === 'text') return { ...response, warnings: source.warnings, leaks: [] };
      const copy = await redact(bytes, rules, options);
      const filename = `anonymized-${randomUUID()}.${copy.extension}`;
      await fs.promises.mkdir(DOWNLOADS, { recursive: true });
      await fs.promises.writeFile(path.join(DOWNLOADS, filename), copy.bytes, { mode: 0o600 });
      return { ...response, warnings: copy.warnings, leaks: copy.leaks, filename };
    } catch (error) {
      if (error instanceof DocumentError) throw new ClientSafeError(MESSAGES[error.code] ?? 'Unsupported document.');
      throw error;
    }
  }

  /** Without OCR the document is still handled, with a warning on what could not be read. A failed start is retried next time. */
  private async reader(): Promise<Ocr | null> {
    try {
      return await (this.ocr ??= Ocr.create());
    } catch (error) {
      this.ocr = undefined;
      console.error('OCR unavailable:', error instanceof Error ? error.message : error);
      return null;
    }
  }

  /** Stops the OCR process, which would otherwise keep Node alive. */
  async close(): Promise<void> {
    const ocr = this.ocr;
    this.ocr = undefined;
    await (await ocr)?.close();
  }

  /** Path of a copy still available, or null. */
  find(filename: string): string | null {
    // The name comes from the folder itself, never from the request.
    const known = fs.existsSync(DOWNLOADS) ? fs.readdirSync(DOWNLOADS).find((f) => f === filename && FILE.test(f)) : undefined;
    return known ? path.join(DOWNLOADS, known) : null;
  }

  cleanup(ttlMinutes: number): void {
    if (!fs.existsSync(DOWNLOADS)) return;
    for (const f of fs.readdirSync(DOWNLOADS)) {
      const file = path.join(DOWNLOADS, f);
      if (Date.now() - fs.statSync(file).mtimeMs > ttlMinutes * 60_000) fs.unlinkSync(file);
    }
  }
}

export const documentService = new DocumentService();

import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { DocumentError, Ocr, read, redact } from '@aismarttalk/anondocs-core';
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

  /** Reads, redacts, then attacks the copy. DOCX keep their formatting; PDFs are flattened, so nothing remains under the boxes. */
  async anonymize(filePath: string, originalName: string, provider?: LLMProvider, progress?: EventEmitter): Promise<DocumentResult> {
    const bytes = await fs.promises.readFile(filePath);
    const ocr = config.ocr ? await (this.ocr ??= Ocr.create()) : null;
    try {
      const source = await read(bytes, { fileName: originalName, ocr });
      if (!source.text.trim()) throw new ClientSafeError('Could not extract text from document');
      const { response, rules } = await anonymizationService.process(source.text, provider, progress);
      if (source.format === 'text') return { ...response, warnings: source.warnings, leaks: [] };
      const copy = await redact(bytes, rules, { fileName: originalName, ocr });
      const filename = `anonymized-${randomUUID()}.${copy.extension}`;
      await fs.promises.mkdir(DOWNLOADS, { recursive: true });
      await fs.promises.writeFile(path.join(DOWNLOADS, filename), copy.bytes, { mode: 0o600 });
      return { ...response, warnings: copy.warnings, leaks: copy.leaks, filename };
    } catch (error) {
      if (error instanceof DocumentError) throw new ClientSafeError(MESSAGES[error.code] ?? 'Unsupported document.');
      throw error;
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
    const file = path.join(DOWNLOADS, filename);
    return FILE.test(filename) && fs.existsSync(file) ? file : null;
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

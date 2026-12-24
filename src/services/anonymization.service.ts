import { EventEmitter } from 'events';
import { analyse, redactionRanges, redactText } from '@aismarttalk/anondocs-core';
import type { Entity, EntityKind, Rule } from '@aismarttalk/anondocs-core';
import { config } from '../config';
import { llmService, LLMProvider } from './llm.service';

export interface PiiReplacement {
  original: string;
  anonymized: string;
}

export interface PiiDetected {
  names: string[];
  addresses: string[];
  emails: string[];
  phoneNumbers: string[];
  dates: string[];
  organizations: string[];
  other: string[];
}

export interface AnonymizeTextResponse {
  anonymizedText: string;
  piiDetected: PiiDetected;
  replacements: PiiReplacement[];
  chunksProcessed: number;
  wordsPerMinute: number;
  processingTimeMs: number;
}

export interface ProgressEvent {
  type: 'started' | 'chunk_processing' | 'chunk_completed' | 'completed' | 'error';
  progress: number; // 0-100
  message: string;
  currentChunk?: number;
  totalChunks?: number;
  data?: any;
}

const FIELDS: Partial<Record<EntityKind, [keyof PiiDetected, string]>> = {
  person: ['names', 'NAME'],
  address: ['addresses', 'ADDRESS'],
  email: ['emails', 'EMAIL'],
  phone: ['phoneNumbers', 'PHONE'],
  birthdate: ['dates', 'DATE'],
  organisation: ['organizations', 'ORGANIZATION'],
};
const field = (kind: EntityKind) => FIELDS[kind] ?? (['other', 'OTHER'] as [keyof PiiDetected, string]);

const PARALLEL = 4;

/**
 * Overlapping windows given to the model. They only serve to find excerpts: redaction is applied to the original text,
 * so nothing can be lost or altered between two windows.
 */
export function windows(text: string, size = config.chunking.chunkSize, overlap = Math.max(200, config.chunking.chunkOverlap)): string[] {
  const out: string[] = [];
  for (let start = 0; start < text.length; ) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const space = text.lastIndexOf(' ', end);
      if (space > start + size / 2) end = space;
    }
    out.push(text.slice(start, end));
    if (end === text.length) break;
    start = Math.max(start + 1, end - Math.min(overlap, Math.floor(size / 4)));
  }
  return out;
}

export const toRules = (entities: Entity[]): Rule[] =>
  entities
    // Nobody reviews an API call: mere guesses (an unknown capitalised word) are left alone.
    .filter((e) => e.confidence !== 'possible')
    .map((e) => ({ kind: e.kind, value: e.value, aliases: e.aliases, words: e.words, action: 'redact', label: field(e.kind)[1] }));

export class AnonymizationService {
  /** Personal data of a text: verifiable formats first, then the names and places the model points at. */
  async findRules(text: string, provider?: LLMProvider, progress?: EventEmitter): Promise<{ rules: Rule[]; chunks: number }> {
    const parts = windows(text);
    const emit = (e: ProgressEvent) => progress?.emit('progress', e);
    emit({ type: 'started', progress: 0, message: 'Starting anonymization', totalChunks: parts.length });

    const found: { kind: EntityKind; value: string }[] = [];
    let next = 0;
    let done = 0;
    const run = async () => {
      while (next < parts.length) {
        const i = next++;
        emit({ type: 'chunk_processing', progress: Math.round((done / parts.length) * 90), message: `Processing chunk ${i + 1} of ${parts.length}`, currentChunk: i + 1, totalChunks: parts.length });
        found.push(...(await llmService.findEntities(parts[i], provider)));
        done++;
        emit({ type: 'chunk_completed', progress: Math.round((done / parts.length) * 90), message: `Completed chunk ${i + 1} of ${parts.length}`, currentChunk: i + 1, totalChunks: parts.length });
      }
    };
    await Promise.all(Array.from({ length: config.chunking.enableParallel ? PARALLEL : 1 }, run));
    const entities = await analyse([text], { detectors: [async () => found.map((f) => ({ ...f, confidence: 'probable' as const }))] });
    return { rules: toRules(entities), chunks: parts.length };
  }

  async anonymizeText(text: string, provider?: LLMProvider, progressEmitter?: EventEmitter): Promise<AnonymizeTextResponse> {
    const { response } = await this.process(text, provider, progressEmitter);
    progressEmitter?.emit('progress', { type: 'completed', progress: 100, message: 'Anonymization completed', data: response } as ProgressEvent);
    return response;
  }

  async process(text: string, provider?: LLMProvider, progress?: EventEmitter): Promise<{ response: AnonymizeTextResponse; rules: Rule[] }> {
    const started = Date.now();
    const { rules, chunks } = await this.findRules(text, provider, progress);
    const piiDetected: PiiDetected = { names: [], addresses: [], emails: [], phoneNumbers: [], dates: [], organizations: [], other: [] };
    for (const r of rules) piiDetected[field(r.kind)[0]].push(r.value);
    // Every spelling actually replaced, longest first, so that a caller can apply the list in order.
    const replaced = new Map(redactionRanges(text, rules).map((r) => [text.slice(r.start, r.end), `[${r.label}]`]));
    const processingTimeMs = Math.max(1, Date.now() - started);
    return {
      rules,
      response: {
        anonymizedText: redactText(text, rules).text,
        piiDetected,
        replacements: [...replaced].sort((a, b) => b[0].length - a[0].length).map(([original, anonymized]) => ({ original, anonymized })),
        chunksProcessed: chunks,
        wordsPerMinute: Math.round(text.split(/\s+/).filter(Boolean).length / (processingTimeMs / 60000)),
        processingTimeMs,
      },
    };
  }
}

export const anonymizationService = new AnonymizationService();

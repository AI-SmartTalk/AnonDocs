import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { documentService, DocumentResult } from '../services/document.service';
import { LLMProvider } from '../services/llm.service';
import { toClientMessage } from '../utils/client-error';

/** Adds the download link of the redacted copy (respects X-Forwarded-Proto from the reverse proxy). */
export function withDownload(req: Request, result: DocumentResult) {
  if (!result.filename) return result;
  const protocol = req.get('x-forwarded-proto') || req.protocol;
  return { ...result, downloadUrl: `${protocol}://${req.get('host')}/api/document/download/${result.filename}`, originalFilename: req.file?.originalname };
}

export class DocumentController {
  /** DOCX and PDF: text and link to a redacted copy. TXT: text only. */
  async anonymizeDocument(req: Request, res: Response): Promise<void> {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }
    const { provider } = req.body;
    try {
      if (provider && !['openai', 'anthropic', 'ollama'].includes(provider)) {
        res.status(400).json({ error: 'Invalid provider. Must be one of: openai, anthropic, ollama' });
        return;
      }
      const result = await documentService.anonymize(req.file.path, req.file.originalname, provider as LLMProvider);
      res.json({ success: true, data: withDownload(req, result) });
    } catch (error) {
      console.error('Error in anonymizeDocument controller:', error instanceof Error ? error.message : error);
      res.status(500).json({ error: 'Failed to anonymize document', message: toClientMessage(error) });
    } finally {
      fs.rmSync(req.file.path, { force: true });
    }
  }

  async downloadDocument(req: Request, res: Response): Promise<void> {
    const file = documentService.find(req.params.filename);
    if (!file) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    res.download(path.resolve(file), req.params.filename);
  }
}

export const documentController = new DocumentController();

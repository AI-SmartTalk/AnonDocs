import { toClientMessage } from '../utils/client-error';
import { Request, Response } from 'express';
import { EventEmitter } from 'events';
import { anonymizationService, ProgressEvent } from '../services/anonymization.service';
import { documentService } from '../services/document.service';
import { withDownload } from './document.controller';
import { LLMProvider } from '../services/llm.service';
import fs from 'fs';

export class StreamController {
  /**
   * Stream text anonymization progress via SSE
   */
  async streamTextAnonymization(req: Request, res: Response): Promise<void> {
    const { text, provider } = req.body;

    // Validation
    if (!text || typeof text !== 'string') {
      res.status(400).json({
        error: 'Text is required and must be a string',
      });
      return;
    }

    if (text.trim().length === 0) {
      res.status(400).json({
        error: 'Text cannot be empty',
      });
      return;
    }

    if (provider && !['openai', 'anthropic', 'ollama'].includes(provider)) {
      res.status(400).json({
        error: 'Invalid provider. Must be one of: openai, anthropic, ollama',
      });
      return;
    }

    // Set up SSE
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const progressEmitter = new EventEmitter();

    // Listen to progress events and send via SSE
    progressEmitter.on('progress', (event: ProgressEvent) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    });

    try {
      // Start anonymization with progress tracking
      await anonymizationService.anonymizeText(text, provider as LLMProvider, progressEmitter);

      // End the stream
      res.write('data: [DONE]\n\n');
      res.end();
    } catch (error) {
      console.error('Error in stream anonymization:', error);
      const errorEvent: ProgressEvent = {
        type: 'error',
        progress: 0,
        message: toClientMessage(error),
      };
      res.write(`data: ${JSON.stringify(errorEvent)}\n\n`);
      res.end();
    }
  }

  /**
   * Stream document anonymization progress via SSE
   * - DOCX, PDF: text and download URL of a redacted copy
   * - TXT: anonymized text only
   */
  async streamDocumentAnonymization(req: Request, res: Response): Promise<void> {
    if (!req.file) {
      res.status(400).json({
        error: 'No file uploaded',
      });
      return;
    }

    const { provider } = req.body;

    if (provider && !['openai', 'anthropic', 'ollama'].includes(provider)) {
      fs.unlinkSync(req.file.path);
      res.status(400).json({
        error: 'Invalid provider. Must be one of: openai, anthropic, ollama',
      });
      return;
    }

    // Set up SSE
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const progressEmitter = new EventEmitter();

    // Listen to progress events and send via SSE
    // BUT: Filter out 'completed' events from anonymization service - we'll send our own
    progressEmitter.on('progress', (event: ProgressEvent) => {
      // Skip the 'completed' event from anonymization service
      // We'll send our own after generating the DOCX
      if (event.type === 'completed') {
        return;
      }
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    });

    try {
      // Send parsing event
      const parsingEvent: ProgressEvent = {
        type: 'started',
        progress: 0,
        message: 'Parsing document...',
      };
      res.write(`data: ${JSON.stringify(parsingEvent)}\n\n`);

      const result = await documentService.anonymize(
        req.file.path,
        req.file.originalname,
        provider as LLMProvider,
        progressEmitter
      );
      const finalData = withDownload(req, result);

      // Send ONE final completed event with all data
      const finalEvent: ProgressEvent = {
        type: 'completed',
        progress: 100,
        message: 'Anonymization completed',
        data: finalData,
      };
      res.write(`data: ${JSON.stringify(finalEvent)}\n\n`);

      // Clean up uploaded file
      fs.unlinkSync(req.file.path);

      // End the stream
      res.write('data: [DONE]\n\n');
      res.end();
    } catch (error) {
      // Clean up file if it exists
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }

      console.error('Error in stream document anonymization:', error instanceof Error ? error.message : error);
      const errorEvent: ProgressEvent = {
        type: 'error',
        progress: 0,
        message: toClientMessage(error),
      };
      res.write(`data: ${JSON.stringify(errorEvent)}\n\n`);
      res.end();
    }
  }
}

export const streamController = new StreamController();

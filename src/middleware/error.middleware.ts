import { Request, Response, NextFunction } from 'express';
import { MulterError } from 'multer';
import { ClientSafeError } from '../utils/client-error';

export function errorHandler(
  error: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (error instanceof ClientSafeError) {
    res.status(400).json({ error: error.message });
    return;
  }
  if (error instanceof MulterError) {
    const large = error.code === 'LIMIT_FILE_SIZE';
    res.status(large ? 413 : 400).json({ error: large ? 'This file is too large (10 MB at most).' : 'Invalid upload.' });
    return;
  }
  console.error('Error:', error);

  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? error.message : 'An error occurred',
  });
}

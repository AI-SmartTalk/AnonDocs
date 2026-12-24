import path from 'path';
import multer from 'multer';
import { ClientSafeError } from '../utils/client-error';

// Uploads stay in memory (10 MB at most): the original document is never written to disk.
const storage = multer.memoryStorage();

const fileFilter = (_req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const allowedMimeTypes = [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-outlook',
    'message/rfc822',
    'text/plain',
  ];

  // Some clients and mail tools send no precise type: the extension then decides, and the content is checked when read.
  const generic = ['application/octet-stream', ''].includes(file.mimetype);
  const known = ['.pdf', '.docx', '.xlsx', '.eml', '.msg', '.txt'].includes(path.extname(file.originalname).toLowerCase());
  if (allowedMimeTypes.includes(file.mimetype) || (generic && known)) {
    cb(null, true);
  } else {
    cb(new ClientSafeError('Only PDF, DOCX, XLSX, EML, MSG and TXT files are allowed'));
  }
};

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB
  },
});

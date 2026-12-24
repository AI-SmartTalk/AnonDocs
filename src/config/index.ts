import dotenv from 'dotenv';

dotenv.config();

export const config = {
  server: {
    port: parseInt(process.env.PORT || '3000', 10),
    nodeEnv: process.env.NODE_ENV || 'development',
    // Nombre de proxys de confiance devant l'API (nginx en prod).
    trustProxy: parseInt(process.env.TRUST_PROXY || '1', 10),
    // Appels /api par IP et par minute : chaque appel coûte un appel LLM.
    rateLimitPerMinute: parseInt(process.env.RATE_LIMIT_PER_MINUTE || '30', 10),
  },
  downloads: {
    // Minutes during which a redacted copy can be downloaded.
    ttlMinutes: parseInt(process.env.DOWNLOAD_TTL_MINUTES || '60', 10),
  },
  // Local reading of scans (Tesseract, French model shipped with the package).
  ocr: process.env.OCR_ENABLED !== 'false',
  // Longest PDF accepted: every page is drawn, and the caller waits for the answer.
  maxPages: parseInt(process.env.MAX_PAGES || '100', 10),
  llm: {
    // OpenAI or OpenAI-compatible APIs (LocalAI, LM Studio, etc.)
    openai:
      process.env.OPENAI_API_KEY || process.env.OPENAI_BASE_URL
        ? {
            apiKey: process.env.OPENAI_API_KEY,
            model: process.env.OPENAI_MODEL || 'gpt-4',
            baseURL: process.env.OPENAI_BASE_URL, // Optional: for OpenAI-compatible APIs
            temperature: parseFloat(process.env.OPENAI_TEMPERATURE || '0'),
          }
        : undefined,

    // Anthropic Claude
    anthropic: process.env.ANTHROPIC_API_KEY
      ? {
          apiKey: process.env.ANTHROPIC_API_KEY,
          model: process.env.ANTHROPIC_MODEL || 'claude-3-sonnet-20240229',
          temperature: parseFloat(process.env.ANTHROPIC_TEMPERATURE || '0'),
        }
      : undefined,

    // Ollama (local LLMs)
    ollama: process.env.OLLAMA_BASE_URL
      ? {
          baseUrl: process.env.OLLAMA_BASE_URL,
          model: process.env.OLLAMA_MODEL || 'mistral',
          temperature: parseFloat(process.env.OLLAMA_TEMPERATURE || '0'),
        }
      : undefined,

    // Default provider selection
    /** Longest wait for one answer of the model, in milliseconds. */
    timeoutMs: parseInt(process.env.LLM_TIMEOUT_MS || '120000', 10),
    defaultProvider: (process.env.DEFAULT_LLM_PROVIDER || 'openai') as
      | 'openai'
      | 'anthropic'
      | 'ollama',
  },
  chunking: {
    chunkSize: parseInt(process.env.CHUNK_SIZE || '1500', 10),
    chunkOverlap: parseInt(process.env.CHUNK_OVERLAP || '200', 10),
    enableParallel: process.env.ENABLE_PARALLEL_CHUNKS === 'true',
  },
} as const;

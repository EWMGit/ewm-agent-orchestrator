import {modelBlocked} from '../llm/power.js';
import http from 'node:http';
import https from 'node:https';
import { getConfig } from '../config.js';

export interface OllamaToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, { type: string; description: string }>;
      required?: string[];
    };
  };
}

export interface OllamaToolCall {
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  thinking?: string;
  tool_calls?: OllamaToolCall[];
}

export interface OllamaChatRequest {
  model: string;
  messages: OllamaMessage[];
  tools?: OllamaToolDefinition[];
  think?: boolean;
  format?: 'json' | Record<string, unknown>;
  numCtx: number;
  numThread: number;
  numPredict: number;
  temperature?: number;
  timeoutMs?: number;
  /** Tentativi extra su errori transitori di Ollama (crash/riavvio del runner). Default 1. */
  transientRetries?: number;
}

export interface OllamaChatMetrics {
  promptTokens: number;
  outputTokens: number;
  prefillMs: number;
  evalMs: number;
  tokensPerSec: number;
  totalDurationMs: number;
}

export interface OllamaChatResult {
  message: OllamaMessage;
  metrics: OllamaChatMetrics;
  doneReason: string;
}

export interface OllamaModelInfo {
  name: string;
  size: number;
  modified_at: string;
  details?: {
    family?: string;
    parameter_size?: string;
    quantization_level?: string;
  };
}

export interface OllamaRunningModel {
  name: string;
  size: number;
  size_vram: number;
  expires_at: string;
}

interface OllamaStreamChunk {
  message?: OllamaMessage;
  done?: boolean;
  done_reason?: string;
  error?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  prompt_eval_duration?: number;
  eval_duration?: number;
  total_duration?: number;
}

/** Errore di connessione/crash di Ollama: il processo e ripartito o sta ripartendo, la richiesta si puo ripetere. */
export class OllamaTransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OllamaTransientError';
  }
}

const TRANSIENT_PATTERNS = [
  /socket hang up/i,
  /ECONNRESET/,
  /ECONNREFUSED/,
  /EPIPE/,
  /EAI_AGAIN/,
  /ENOTFOUND/,
  /unexpected EOF/i,
  /runner has unexpectedly stopped/i,
  /llama-server process no longer running/i,
  /Ollama HTTP 50[23]\b/,
  /stream interrotto/i,
];

/**
 * True se l'errore indica che Ollama e crashato o si sta riavviando (vale la pena aspettare e riprovare).
 * Esclusi: pausa dell'operatore, timeout nostro, errori 4xx/validazione.
 */
export function isTransientOllamaError(err: unknown): boolean {
  if (err instanceof OllamaTransientError) return true;
  const msg = err instanceof Error ? `${err.message} ${(err as NodeJS.ErrnoException).code ?? ''}` : String(err);
  if (/Aborted by operator|request timeout after/i.test(msg)) return false;
  return TRANSIENT_PATTERNS.some((re) => re.test(msg));
}

/**
 * Gli errori di socket di Node ("aborted", "socket hang up", ECONNRESET) non devono essere scambiati per una
 * pausa dell'operatore: l'engine classifica come 'aborted' qualunque messaggio che contiene "abort".
 */
function wrapConnectionError(err: Error): Error {
  if (/^aborted$/i.test(err.message) || isTransientOllamaError(err)) {
    const code = (err as NodeJS.ErrnoException).code;
    const detail = /^aborted$/i.test(err.message) ? 'connessione chiusa da Ollama' : err.message;
    return new OllamaTransientError(`Ollama non raggiungibile (${detail}${code ? `, ${code}` : ''})`);
  }
  return err;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Client Ollama strettamente seriale (1 slot alla volta) con streaming NDJSON su node:http/https:
 * - Nessun headersTimeout nascosto di undici/fetch (che tronca le chiamate CPU > 300s)
 * - AbortController immediato per il tasto Pausa (<1s)
 */
export class OllamaClient {
  private baseUrl: string;
  private activeController: AbortController | null = null;
  private queueTail: Promise<void> = Promise.resolve();
  /** Incrementato a ogni pausa dell'operatore: interrompe anche l'attesa tra un retry e l'altro. */
  private abortGeneration = 0;

  private healthPollMs: number;
  private healthMaxWaitMs: number;

  constructor(baseUrl?: string, opts: { healthPollMs?: number; healthMaxWaitMs?: number } = {}) {
    this.baseUrl = (baseUrl ?? getConfig().OLLAMA_BASE_URL).replace(/\/+$/, '');
    this.healthPollMs = opts.healthPollMs ?? 5_000;
    this.healthMaxWaitMs = opts.healthMaxWaitMs ?? 180_000;
  }

  public abortActive(): boolean {
    this.abortGeneration++;
    if (this.activeController) {
      this.activeController.abort(new Error('Aborted by operator pause'));
      this.activeController = null;
      return true;
    }
    return false;
  }

  public isBusy(): boolean {
    return this.activeController !== null;
  }

  public async chat(req: OllamaChatRequest): Promise<OllamaChatResult> {
    if(modelBlocked())throw Error('Modelli sospesi o in caricamento');
    const generation = this.abortGeneration;
    let release!: () => void;
    const prev = this.queueTail;
    this.queueTail = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    const maxRetries = Math.max(0, req.transientRetries ?? 1);
    try {
      for (let attempt = 0; ; attempt++) {
        if(modelBlocked()||generation!==this.abortGeneration)throw Error('Aborted by operator pause');
        try {
          return await this.executeStreamingChat(req);
        } catch (err) {
          this.activeController = null;
          if (attempt >= maxRetries || !isTransientOllamaError(err) || generation !== this.abortGeneration) {
            throw err;
          }
          const reason = err instanceof Error ? err.message : String(err);
          console.warn(`[ollama] errore transitorio (${reason}): attendo che Ollama torni disponibile e riprovo`);
          const healthy = await this.waitUntilHealthy(generation);
          if (generation !== this.abortGeneration) {
            throw new Error('Aborted by operator pause');
          }
          if (!healthy) {
            throw new OllamaTransientError(`Ollama non tornato disponibile dopo il crash: ${reason}`);
          }
        }
      }
    } finally {
      this.activeController = null;
      release();
    }
  }

  /**
   * Attende che /api/tags risponda di nuovo (riavvio del container o del runner dopo un crash).
   * Si interrompe subito se l'operatore mette in pausa.
   */
  private async waitUntilHealthy(generation: number): Promise<boolean> {
    const deadline = Date.now() + this.healthMaxWaitMs;
    // Breve attesa iniziale: subito dopo il crash /api/tags puo rispondere ancora dal processo morente
    await sleep(this.healthPollMs);
    while (Date.now() < deadline) {
      if (generation !== this.abortGeneration) return false;
      try {
        const res = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(5000) });
        if (res.ok) return true;
      } catch {
        // Ollama ancora giu
      }
      await sleep(this.healthPollMs);
    }
    return false;
  }

  private executeStreamingChat(req: OllamaChatRequest): Promise<OllamaChatResult> {
    const controller = new AbortController();
    this.activeController = controller;

    const timeoutMs = req.timeoutMs ?? 20 * 60 * 1000; // 20 min hard timeout su CPU
    const timer = setTimeout(() => {
      controller.abort(new Error(`Ollama request timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    const payload: Record<string, unknown> = {
      model: req.model,
      messages: req.messages,
      stream: true,
      think: req.think ?? false,
      keep_alive: '30m',
      options: {
        num_ctx: req.numCtx,
        num_thread: req.numThread,
        num_predict: req.numPredict,
        temperature: req.temperature ?? 0.15,
      },
    };

    if (req.tools && req.tools.length > 0) {
      payload.tools = req.tools;
    }
    if (req.format) {
      payload.format = req.format;
    }

    const bodyStr = JSON.stringify(payload);
    const url = new URL(`${this.baseUrl}/api/chat`);
    const transport = url.protocol === 'https:' ? https : http;
    const startedAt = Date.now();

    return new Promise<OllamaChatResult>((resolve, reject) => {
      let settled = false;
      const finish = (err?: Error, result?: OllamaChatResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(result!);
      };

      const httpReq = transport.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || (url.protocol === 'https:' ? 443 : 80),
          path: url.pathname + url.search,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(bodyStr),
          },
          timeout: 0, // gestito esplicitamente dal nostro AbortController
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status < 200 || status >= 300) {
            let errBody = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              if (errBody.length < 1000) errBody += chunk;
            });
            res.on('end', () => finish(new Error(`Ollama HTTP ${status}: ${errBody.slice(0, 500)}`)));
            return;
          }

          let buffer = '';
          let fullContent = '';
          let fullThinking = '';
          const collectedToolCalls: OllamaToolCall[] = [];
          let finalChunk: OllamaStreamChunk = {};

          const processLine = (line: string) => {
            const trimmed = line.trim();
            if (!trimmed) return;
            let chunk: OllamaStreamChunk;
            try {
              chunk = JSON.parse(trimmed) as OllamaStreamChunk;
            } catch {
              return;
            }
            if (chunk.error) {
              finish(new Error(`Ollama error: ${chunk.error}`));
              return;
            }
            if (chunk.message?.content) fullContent += chunk.message.content;
            if (chunk.message?.thinking) fullThinking += chunk.message.thinking;
            if (chunk.message?.tool_calls && chunk.message.tool_calls.length > 0) {
              collectedToolCalls.push(...chunk.message.tool_calls);
            }
            if (chunk.done) {
              finalChunk = chunk;
            }
          };

          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            buffer += chunk;
            let nlIdx = buffer.indexOf('\n');
            while (nlIdx !== -1) {
              const line = buffer.slice(0, nlIdx);
              buffer = buffer.slice(nlIdx + 1);
              processLine(line);
              nlIdx = buffer.indexOf('\n');
            }
          });

          res.on('aborted', () => {
            if (!controller.signal.aborted) {
              finish(new OllamaTransientError('Ollama stream interrotto: connessione chiusa durante la risposta'));
            }
          });

          res.on('end', () => {
            if (buffer.trim()) processLine(buffer);
            if (settled) return;
            if (!finalChunk.done) {
              finish(new OllamaTransientError('Ollama stream interrotto prima del chunk finale (done)'));
              return;
            }

            const promptTokens = finalChunk.prompt_eval_count ?? 0;
            const outputTokens = finalChunk.eval_count ?? 0;
            const prefillMs = Math.round((finalChunk.prompt_eval_duration ?? 0) / 1_000_000);
            const evalMs = Math.round((finalChunk.eval_duration ?? 0) / 1_000_000);
            const totalDurationMs =
              finalChunk.total_duration != null
                ? Math.round(finalChunk.total_duration / 1_000_000)
                : Date.now() - startedAt;
            const tokensPerSec =
              evalMs > 0 ? Math.round((outputTokens / (evalMs / 1000)) * 100) / 100 : 0;

            const message: OllamaMessage = {
              role: 'assistant',
              content: fullContent,
            };
            if (fullThinking) message.thinking = fullThinking;
            if (collectedToolCalls.length > 0) message.tool_calls = collectedToolCalls;

            finish(undefined, {
              message,
              doneReason: finalChunk.done_reason ?? 'stop',
              metrics: {
                promptTokens,
                outputTokens,
                prefillMs,
                evalMs,
                tokensPerSec,
                totalDurationMs,
              },
            });
          });

          res.on('error', (err) => finish(controller.signal.aborted ? err : wrapConnectionError(err)));
        }
      );

      controller.signal.addEventListener(
        'abort',
        () => {
          const reason = controller.signal.reason;
          const err = reason instanceof Error ? reason : new Error(String(reason || 'Aborted'));
          httpReq.destroy(err);
          finish(err);
        },
        { once: true }
      );

      httpReq.on('error', (err) => finish(controller.signal.aborted ? err : wrapConnectionError(err)));
      httpReq.write(bodyStr);
      httpReq.end();
    });
  }

  public async healthCheck(): Promise<{
    reachable: boolean;
    models: OllamaModelInfo[];
    running: OllamaRunningModel[];
    error?: string;
  }> {
    try {
      const [tagsRes, psRes] = await Promise.all([
        fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(5000) }),
        fetch(`${this.baseUrl}/api/ps`, { signal: AbortSignal.timeout(5000) }),
      ]);
      if (!tagsRes.ok) {
        return { reachable: false, models: [], running: [], error: `HTTP ${tagsRes.status}` };
      }
      const tagsJson = (await tagsRes.json()) as { models?: OllamaModelInfo[] };
      const psJson = psRes.ok
        ? ((await psRes.json()) as { models?: OllamaRunningModel[] })
        : { models: [] };

      return {
        reachable: true,
        models: tagsJson.models ?? [],
        running: psJson.models ?? [],
      };
    } catch (err) {
      return {
        reachable: false,
        models: [],
        running: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export const ollamaClient = new OllamaClient();

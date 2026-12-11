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

/**
 * Client Ollama strettamente seriale (1 slot alla volta) con AbortController per pausa istantanea.
 */
export class OllamaClient {
  private baseUrl: string;
  private activeController: AbortController | null = null;
  private queueTail: Promise<void> = Promise.resolve();

  constructor(baseUrl?: string) {
    this.baseUrl = (baseUrl ?? getConfig().OLLAMA_BASE_URL).replace(/\/+$/, '');
  }

  /**
   * Interrompe immediatamente la chiamata LLM in corso (usato dal pulsante Pausa).
   */
  public abortActive(): boolean {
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
    let release!: () => void;
    const prev = this.queueTail;
    this.queueTail = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    try {
      return await this.executeChat(req);
    } finally {
      this.activeController = null;
      release();
    }
  }

  private async executeChat(req: OllamaChatRequest): Promise<OllamaChatResult> {
    const controller = new AbortController();
    this.activeController = controller;

    const timeoutMs = req.timeoutMs ?? 15 * 60 * 1000; // 15 min hard timeout su CPU
    const timer = setTimeout(() => {
      controller.abort(new Error(`Ollama request timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    const payload: Record<string, unknown> = {
      model: req.model,
      messages: req.messages,
      stream: false,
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

    const startedAt = Date.now();
    try {
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`Ollama HTTP ${response.status}: ${text.slice(0, 500)}`);
      }

      const data = (await response.json()) as {
        message?: OllamaMessage;
        done_reason?: string;
        prompt_eval_count?: number;
        eval_count?: number;
        prompt_eval_duration?: number;
        eval_duration?: number;
        total_duration?: number;
      };

      const promptTokens = data.prompt_eval_count ?? 0;
      const outputTokens = data.eval_count ?? 0;
      const prefillMs = Math.round((data.prompt_eval_duration ?? 0) / 1_000_000);
      const evalMs = Math.round((data.eval_duration ?? 0) / 1_000_000);
      const totalDurationMs =
        data.total_duration != null
          ? Math.round(data.total_duration / 1_000_000)
          : Date.now() - startedAt;
      const tokensPerSec =
        evalMs > 0 ? Math.round((outputTokens / (evalMs / 1000)) * 100) / 100 : 0;

      return {
        message: data.message ?? { role: 'assistant', content: '' },
        doneReason: data.done_reason ?? 'stop',
        metrics: {
          promptTokens,
          outputTokens,
          prefillMs,
          evalMs,
          tokensPerSec,
          totalDurationMs,
        },
      };
    } finally {
      clearTimeout(timer);
    }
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

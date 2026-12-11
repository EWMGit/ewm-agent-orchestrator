import { z } from 'zod';
import { ollamaClient, type OllamaMessage } from '../llm/ollamaClient.js';
import { toolRegistry, type ToolExecutionContext } from '../tools/registry.js';
import type { Agent, Finding, ResourceSnapshot, Severity } from '../types.js';
import type { ContextPack } from '../adapters/types.js';

const rawFindingSchema = z.object({
  category: z.string().default('general'),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).default('medium'),
  confidence: z.coerce.number().min(0).max(100).default(70),
  title: z.string().min(3),
  description: z.string().min(10),
  target_ref: z.string().default(''),
  file_path: z.string().optional(),
  line_start: z.coerce.number().int().positive().optional(),
  line_end: z.coerce.number().int().positive().optional(),
  symbol: z.string().optional(),
  snippet: z.string().optional(),
  suggested_fix: z.string().optional(),
});

const specialistResponseSchema = z.object({
  findings: z.array(rawFindingSchema).default([]),
});

const verdictItemSchema = z.object({
  finding_id: z.string().min(1),
  verdict: z.enum(['verified', 'rejected']),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).optional(),
  confidence: z.coerce.number().min(0).max(100).optional(),
  notes: z.string().default(''),
});

const verifierResponseSchema = z.object({
  verdicts: z.array(verdictItemSchema).default([]),
});

export type RawSpecialistFinding = z.infer<typeof rawFindingSchema>;
export type VerifierVerdict = z.infer<typeof verdictItemSchema>;

export interface AgentExecutionMetrics {
  promptTokens: number;
  outputTokens: number;
  prefillMs: number;
  evalMs: number;
  tokensPerSec: number;
  toolCallsCount: number;
  logs: Array<{ ts: string; level: 'info' | 'warn' | 'error'; msg: string }>;
}

/**
 * Estrae in modo resiliente un blocco JSON da risposte LLM (gestisce markdown ```json o testo extra).
 */
export function extractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(trimmed);
  } catch {
    // continua
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continua
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {
      return null;
    }
  }
  return null;
}

async function runBoundedToolLoop(params: {
  agent: Agent;
  model: string;
  messages: OllamaMessage[];
  resources: ResourceSnapshot;
  toolCtx: ToolExecutionContext;
}): Promise<{ finalContent: string; metrics: AgentExecutionMetrics }> {
  const { agent, model, messages, resources, toolCtx } = params;
  const tools = toolRegistry.getDefinitionsFor(agent.allowed_tools);
  const logs: AgentExecutionMetrics['logs'] = [];

  let promptTokens = 0;
  let outputTokens = 0;
  let prefillMs = 0;
  let evalMs = 0;
  let toolCallsCount = 0;
  let finalContent = '';

  const maxTurns = Math.max(1, agent.max_tool_steps + 1);

  for (let turn = 0; turn < maxTurns; turn++) {
    const isLastTurn = turn === maxTurns - 1;
    const allowTools = !isLastTurn && tools.length > 0;
    // Think solo sull'ultimo turno (o se l'agente ha thinking attivo e non sta facendo solo tool discovery)
    const useThink = agent.use_thinking && (isLastTurn || turn > 0);

    const res = await ollamaClient.chat({
      model,
      messages,
      tools: allowTools ? tools : undefined,
      think: useThink,
      format: isLastTurn ? 'json' : undefined,
      numCtx: resources.numCtx,
      numThread: resources.activeThreads,
      numPredict: agent.max_output_tokens,
      temperature: 0.12,
    });

    promptTokens += res.metrics.promptTokens;
    outputTokens += res.metrics.outputTokens;
    prefillMs += res.metrics.prefillMs;
    evalMs += res.metrics.evalMs;

    messages.push(res.message);

    const calls = res.message.tool_calls ?? [];
    if (calls.length === 0 || !allowTools) {
      finalContent = res.message.content ?? '';
      break;
    }

    for (const call of calls.slice(0, 3)) {
      toolCallsCount++;
      const toolName = call.function?.name ?? 'unknown';
      const toolArgs = call.function?.arguments ?? {};
      logs.push({
        ts: new Date().toISOString(),
        level: 'info',
        msg: `Tool ${toolName}(${JSON.stringify(toolArgs).slice(0, 140)})`,
      });
      const result = await toolRegistry.execute(toolName, toolArgs, agent.allowed_tools, toolCtx);
      messages.push({
        role: 'tool',
        content: result,
      });
    }

    if (turn === maxTurns - 2) {
      messages.push({
        role: 'user',
        content: 'Ora hai raccolto le informazioni necessarie. Produci la risposta finale ESCLUSIVAMENTE in JSON valido.',
      });
    }
  }

  const tokensPerSec =
    evalMs > 0 ? Math.round((outputTokens / (evalMs / 1000)) * 100) / 100 : 0;

  return {
    finalContent,
    metrics: {
      promptTokens,
      outputTokens,
      prefillMs,
      evalMs,
      tokensPerSec,
      toolCallsCount,
      logs,
    },
  };
}

export async function runSpecialistAgent(params: {
  agent: Agent;
  model: string;
  pack: ContextPack;
  existingTitles: string[];
  resources: ResourceSnapshot;
  toolCtx: ToolExecutionContext;
}): Promise<{ findings: RawSpecialistFinding[]; metrics: AgentExecutionMetrics }> {
  const { agent, model, pack, existingTitles, resources, toolCtx } = params;

  const alreadyKnownBlock =
    existingTitles.length > 0
      ? `\nProblemi gia segnalati/chiusi per questa area (NON riproporli):\n${existingTitles
          .slice(0, 20)
          .map((t) => `- ${t}`)
          .join('\n')}\n`
      : '';

  const userPrompt = `Analizza questa unita di lavoro: **${pack.title}** (${pack.summary}).
${alreadyKnownBlock}
=== CONTEXT PACK ===
${pack.content}
=== FINE CONTEXT PACK ===

Restituisci ESCLUSIVAMENTE un oggetto JSON valido con questa struttura (se non trovi problemi reali, restituisci {"findings": []}):
{
  "findings": [
    {
      "category": "${agent.slug}",
      "severity": "critical|high|medium|low|info",
      "confidence": 0-100,
      "title": "Titolo conciso del problema",
      "description": "Spiegazione tecnica precisa e prova concreta tratta dal codice",
      "target_ref": "percorso/file.ts:riga_inizio-riga_fine",
      "file_path": "percorso/file.ts",
      "line_start": 42,
      "line_end": 58,
      "symbol": "nomeFunzioneOEndpoint",
      "snippet": "breve estratto (max 6 righe)",
      "suggested_fix": "Come risolvere in modo concreto"
    }
  ]
}`;

  const messages: OllamaMessage[] = [
    { role: 'system', content: agent.system_prompt },
    { role: 'user', content: userPrompt },
  ];

  const { finalContent, metrics } = await runBoundedToolLoop({
    agent,
    model,
    messages,
    resources,
    toolCtx,
  });

  const parsedRaw = extractJsonObject(finalContent);
  const validated = specialistResponseSchema.safeParse(parsedRaw);
  if (!validated.success) {
    metrics.logs.push({
      ts: new Date().toISOString(),
      level: 'warn',
      msg: `Output non JSON valido dall'agente ${agent.name}: ${finalContent.slice(0, 200)}`,
    });
    return { findings: [], metrics };
  }

  return { findings: validated.data.findings.slice(0, 12), metrics };
}

export async function runVerifierAgent(params: {
  agent: Agent;
  model: string;
  pendingFindings: Finding[];
  knownFalsePositives: Array<{ title: string; target_ref: string; verifier_notes: string | null }>;
  resources: ResourceSnapshot;
  toolCtx: ToolExecutionContext;
}): Promise<{ verdicts: VerifierVerdict[]; metrics: AgentExecutionMetrics }> {
  const { agent, model, pendingFindings, knownFalsePositives, resources, toolCtx } = params;

  const fpBlock =
    knownFalsePositives.length > 0
      ? `Falsi positivi gia scartati dall'utente in passato (rifiuta duplicati o varianti):\n${knownFalsePositives
          .slice(0, 15)
          .map((f) => `- [${f.target_ref}] ${f.title}${f.verifier_notes ? ` (${f.verifier_notes})` : ''}`)
          .join('\n')}`
      : 'Nessun falso positivo archiviato in precedenza.';

  const pendingBlock = pendingFindings
    .map((f) =>
      JSON.stringify(
        {
          finding_id: f.id,
          category: f.category,
          severity: f.severity,
          confidence: f.confidence,
          title: f.title,
          target_ref: f.target_ref,
          description: f.description,
          evidence: f.evidence_json,
          suggested_fix: f.suggested_fix,
        },
        null,
        2
      )
    )
    .join('\n---\n');

  const userPrompt = `Verifica i seguenti ${pendingFindings.length} finding in stato PENDING.
Usa i tool (read_lines, search_code, get_table_schema) per confermare le prove sul codice reale prima di decidere.

${fpBlock}

=== FINDING DA VERIFICARE ===
${pendingBlock}
=== FINE FINDING ===

Restituisci ESCLUSIVAMENTE un JSON valido con un verdetto per OGNI finding_id:
{
  "verdicts": [
    {
      "finding_id": "uuid-del-finding",
      "verdict": "verified|rejected",
      "severity": "critical|high|medium|low|info",
      "confidence": 0-100,
      "notes": "Motivo sintetico basato sul codice realmente letto"
    }
  ]
}`;

  const messages: OllamaMessage[] = [
    { role: 'system', content: agent.system_prompt },
    { role: 'user', content: userPrompt },
  ];

  const { finalContent, metrics } = await runBoundedToolLoop({
    agent,
    model,
    messages,
    resources,
    toolCtx,
  });

  const parsedRaw = extractJsonObject(finalContent);
  const validated = verifierResponseSchema.safeParse(parsedRaw);
  if (!validated.success) {
    metrics.logs.push({
      ts: new Date().toISOString(),
      level: 'warn',
      msg: `Output Verificatore non JSON valido: ${finalContent.slice(0, 200)}`,
    });
    return { verdicts: [], metrics };
  }

  return { verdicts: validated.data.verdicts, metrics };
}

export function normalizeSeverity(s?: string): Severity {
  if (s === 'critical' || s === 'high' || s === 'medium' || s === 'low' || s === 'info') {
    return s;
  }
  return 'medium';
}

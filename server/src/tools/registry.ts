import type { OllamaToolDefinition } from '../llm/ollamaClient.js';
import type { Mission } from '../types.js';
import type { CompiledSqlSchema } from '../adapters/sqlSchemaCompactor.js';

export interface ToolExecutionContext {
  mission: Mission;
  workspaceRoot: string;
  compiledSchema: CompiledSqlSchema | null;
}

export interface RegisteredTool {
  name: string;
  description: string;
  category: 'codebase' | 'generic';
  definition: OllamaToolDefinition;
  execute(args: Record<string, unknown>, ctx: ToolExecutionContext): Promise<string>;
}

class ToolRegistry {
  private tools = new Map<string, RegisteredTool>();

  public register(tool: RegisteredTool): void {
    this.tools.set(tool.name, tool);
  }

  public get(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  public listAll(): Array<{ name: string; description: string; category: string }> {
    return Array.from(this.tools.values()).map((t) => ({
      name: t.name,
      description: t.description,
      category: t.category,
    }));
  }

  public getDefinitionsFor(allowedNames: string[]): OllamaToolDefinition[] {
    const defs: OllamaToolDefinition[] = [];
    for (const name of allowedNames) {
      const tool = this.tools.get(name);
      if (tool) defs.push(tool.definition);
    }
    return defs;
  }

  public async execute(
    name: string,
    args: Record<string, unknown>,
    allowedNames: string[],
    ctx: ToolExecutionContext
  ): Promise<string> {
    if (!allowedNames.includes(name)) {
      return `Errore: tool "${name}" non abilitato per questo agente.`;
    }
    const tool = this.tools.get(name);
    if (!tool) {
      return `Errore: tool "${name}" inesistente.`;
    }
    try {
      const out = await tool.execute(args, ctx);
      // Limita l'output dei tool per proteggere il budget context su CPU
      return out.length > 6000 ? `${out.slice(0, 6000)}\n... [output troncato a 6000 char]` : out;
    } catch (err) {
      return `Errore esecuzione tool "${name}": ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}

export const toolRegistry = new ToolRegistry();

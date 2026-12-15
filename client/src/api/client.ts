import type {
  Agent,
  AgentRun,
  Finding,
  FindingStats,
  LogEntry,
  Mission,
  OllamaHealth,
  OrchestratorDirective,
  OrchestratorPlan,
  OrchestratorStatus,
  OrchestratorTask,
  SecurityOverview,
  SystemSettings,
  ToolInfo,
  TriageStatus,
  User,
  WorkUnit,
} from '../types';

export const AUTH_EXPIRED_EVENT = 'ewm:auth-expired';

const ACTIVE_NODE_STORAGE_KEY = 'ewm_active_node_id';

let activeNodeId: string | null = (() => {
  try {
    return localStorage.getItem(ACTIVE_NODE_STORAGE_KEY) || null;
  } catch {
    return null;
  }
})();

export function getActiveNodeId(): string | null {
  return activeNodeId;
}

export function setActiveNodeId(id: string | null): void {
  activeNodeId = id;
  try {
    if (id) localStorage.setItem(ACTIVE_NODE_STORAGE_KEY, id);
    else localStorage.removeItem(ACTIVE_NODE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function resolveApiPath(path: string): string {
  if (
    activeNodeId &&
    path.startsWith('/api/') &&
    !path.startsWith('/api/auth') &&
    !path.startsWith('/api/nodes') &&
    !path.startsWith('/api/node-proxy')
  ) {
    return `/api/node-proxy/${activeNodeId}${path}`;
  }
  return path;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Il server chiede di ricominciare il flusso (es. verifica 2FA scaduta). */
    readonly restart = false
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const targetPath = resolveApiPath(path);
  const res = await fetch(targetPath, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    // Sessione scaduta o revocata (solo per chiamate locali, non proxy verso nodi remoti)
    if (res.status === 401 && !path.startsWith('/api/auth/') && !targetPath.startsWith('/api/node-proxy/')) {
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    }
    throw new ApiError(body.error || `Errore HTTP ${res.status}`, res.status, Boolean(body.restart));
  }
  return (await res.json()) as T;
}

export type CommercialCase = {
  id:string; company:string; step:number; notes:string[]; evidence:string; weekly:boolean;
  due:string; updated:string; attempts:number; error:string|null;
  sources:{title:string;url:string;description:string}[];
};

export const api = {
  office: <T>(payload?:Record<string,unknown>)=>request<T>('/api/commercial/office',payload?{method:'POST',body:JSON.stringify(payload)}:{}),
  discovery: (enabled:boolean) => request('/api/commercial/cases/discovery',{method:'POST',body:JSON.stringify({enabled})}),
  searchNow: () => request('/api/commercial/cases/now',{method:'POST'}),
  cases: () => request<{power?:string;lm?:string;held?:boolean;lm_priority?:boolean;resume_at?:string|null;stats?:{done:number;automatic:number;pending:number;blocked:number};discovery?:{ enabled:boolean; next_run:string; outcome:string|null };paused:boolean; cases:CommercialCase[]}>('/api/commercial/cases'),
  addCase: (company:string,evidence:string,weekly:boolean) => request('/api/commercial/cases',{
    method:'POST', body:JSON.stringify({company,evidence,weekly})
  }),
  editCase: (id:string,action:'retry'|'stop') => request('/api/commercial/cases/'+id+'/'+action,{method:'POST'}),
  commercialBrief: (instruction: string, evidence: string) => request<{ text: string }>('/api/commercial/brief', {
    method: 'POST', body: JSON.stringify({ instruction, evidence }),
  }),
  commercialStatus: () => request<{ crm: boolean; research: boolean; webSearch: boolean }>('/api/commercial/status'),
  commercialCrmSearch: (query: string) => request<{ results: { title: string; company?: string; email?: string; status?: string }[] }>('/api/commercial/crm/search', {
    method: 'POST', body: JSON.stringify({ query }),
  }),
  commercialResearch: (query: string) => request<{ results: { title: string; url: string; description?: string }[] }>('/api/commercial/research', {
    method: 'POST', body: JSON.stringify({ query }),
  }),
  // Auth
  me: () => request<{ user: User }>('/api/auth/me'),
  login: (email: string, password: string) =>
    request<{ user?: User; mfa_required?: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  loginSecondFactor: (code: string, remember_device: boolean, device_name?: string) =>
    request<{ user: User }>('/api/auth/login/2fa', {
      method: 'POST',
      body: JSON.stringify({ code, remember_device, device_name }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Sicurezza: 2FA, sessioni e dispositivi fidati
  getSecurity: () => request<SecurityOverview>('/api/auth/security'),
  setupTwoFactor: (password: string) =>
    request<{ secret: string; otpauth_uri: string }>('/api/auth/2fa/setup', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  enableTwoFactor: (code: string) =>
    request<{ recovery_codes: string[] }>('/api/auth/2fa/enable', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  disableTwoFactor: (password: string, code: string) =>
    request<{ ok: boolean }>('/api/auth/2fa/disable', {
      method: 'POST',
      body: JSON.stringify({ password, code }),
    }),
  regenerateRecoveryCodes: (code: string) =>
    request<{ recovery_codes: string[] }>('/api/auth/2fa/recovery-codes', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  trustCurrentDevice: (code: string, device_name?: string) =>
    request<{ ok: boolean; expires_in_days: number }>('/api/auth/sessions/current/trust', {
      method: 'POST',
      body: JSON.stringify({ code, device_name }),
    }),
  untrustSession: (id: string) =>
    request<{ ok: boolean }>(`/api/auth/sessions/${id}/untrust`, { method: 'POST' }),
  revokeSession: (id: string) =>
    request<{ ok: boolean; current: boolean }>(`/api/auth/sessions/${id}`, { method: 'DELETE' }),
  revokeOtherSessions: () =>
    request<{ ok: boolean; revoked: number }>('/api/auth/sessions/revoke-others', { method: 'POST' }),

  // Control
  getStatus: () =>
    request<{ status: OrchestratorStatus; ollama: OllamaHealth; recentLogs: LogEntry[] }>(
      '/api/control/status'
    ),
  lmPriority:(enabled:boolean)=>request('/api/commercial/cases/priority',{method:'POST',body:JSON.stringify({enabled})}),
  timedPause:(minutes:number)=>request('/api/control/timed-pause',{method:'POST',body:JSON.stringify({minutes})}),
  pause: () => request<{ status: OrchestratorStatus }>('/api/control/pause', { method: 'POST' }),
  resume: () => request<{ status: OrchestratorStatus }>('/api/control/resume', { method: 'POST' }),
  trigger: (mission_id: string, agent_id?: string, work_unit_id?: string) =>
    request<{ ok: boolean }>('/api/control/trigger', {
      method: 'POST',
      body: JSON.stringify({ mission_id, agent_id, work_unit_id }),
    }),
  getSettings: () => request<{ settings: SystemSettings }>('/api/control/settings'),
  updateSettings: (patch: Partial<SystemSettings>) =>
    request<{ settings: SystemSettings }>('/api/control/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  // Missions
  getMissions: () => request<{ missions: Mission[] }>('/api/missions'),
  createMission: (payload: {
    name: string;
    description: string;
    adapter_type: string;
    config_json: Record<string, unknown>;
    enabled: boolean;
    seed_default_agents: boolean;
    enable_orchestrator?: boolean;
  }) =>
    request<{ mission: Mission }>('/api/missions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMission: (id: string, patch: Partial<Mission>) =>
    request<{ mission: Mission }>(`/api/missions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteMission: (id: string) =>
    request<{ ok: boolean }>(`/api/missions/${id}`, { method: 'DELETE' }),
  getMissionUnits: (id: string) => request<{ units: WorkUnit[] }>(`/api/missions/${id}/units`),
  syncMission: (id: string) =>
    request<{ cursor: string; unitsCount: number }>(`/api/missions/${id}/sync`, {
      method: 'POST',
    }),

  // Agents
  getTools: () => request<{ tools: ToolInfo[] }>('/api/agents/tools'),
  getAgents: (missionId?: string) =>
    request<{ agents: Agent[] }>(
      missionId ? `/api/agents?mission_id=${encodeURIComponent(missionId)}` : '/api/agents'
    ),
  createAgent: (payload: Omit<Agent, 'id'>) =>
    request<{ agent: Agent }>('/api/agents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAgent: (id: string, patch: Partial<Agent>) =>
    request<{ agent: Agent }>(`/api/agents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteAgent: (id: string) =>
    request<{ ok: boolean }>(`/api/agents/${id}`, { method: 'DELETE' }),

  // Findings
  getFindings: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params).toString();
    return request<{ findings: Finding[]; stats: FindingStats }>(
      `/api/findings${qs ? `?${qs}` : ''}`
    );
  },
  updateTriage: (id: string, triage_status: TriageStatus, verifier_notes?: string) =>
    request<{ finding: Finding }>(`/api/findings/${id}/triage`, {
      method: 'PATCH',
      body: JSON.stringify({ triage_status, verifier_notes }),
    }),
  deleteFinding: (id: string) =>
    request<{ ok: boolean }>(`/api/findings/${id}`, { method: 'DELETE' }),

  // Runs
  getRuns: (limit = 40) => request<{ runs: AgentRun[] }>(`/api/runs?limit=${limit}`),

  // AI Orchestrator (Planner, Direttive, Coda Task dinamici)
  getOrchestratorOverview: (missionId?: string) =>
    request<{
      mission_id: string | null;
      directives: OrchestratorDirective[];
      plans: OrchestratorPlan[];
      tasks: OrchestratorTask[];
    }>(
      missionId
        ? `/api/orchestrator/overview?mission_id=${encodeURIComponent(missionId)}`
        : '/api/orchestrator/overview'
    ),
  createDirective: (payload: {
    mission_id: string;
    directive_text: string;
    priority: 'high' | 'normal';
    replan_now?: boolean;
    cancel_pending_queue?: boolean;
  }) =>
    request<{ directive: OrchestratorDirective }>('/api/orchestrator/directives', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDirective: (id: string, patch: Partial<OrchestratorDirective>) =>
    request<{ directive: OrchestratorDirective }>(`/api/orchestrator/directives/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteDirective: (id: string) =>
    request<{ ok: boolean }>(`/api/orchestrator/directives/${id}`, { method: 'DELETE' }),
  replanOrchestrator: (mission_id: string, cancel_pending_queue = true) =>
    request<{ ok: boolean }>('/api/orchestrator/replan', {
      method: 'POST',
      body: JSON.stringify({ mission_id, cancel_pending_queue }),
    }),
  cancelTask: (id: string) =>
    request<{ ok: boolean }>(`/api/orchestrator/tasks/${id}`, { method: 'DELETE' }),

  // Multi-server / Sezioni (nodi remoti di agenti)
  getNodes: () =>
    request<{
      nodes: Array<{
        id: string;
        name: string;
        section: string;
        description: string;
        base_url: string;
        has_api_key: boolean;
        enabled: boolean;
        created_at: string;
        live: {
          reachable: boolean;
          error?: string;
          summary: {
            orchestrator?: {
              state?: string;
              paused?: boolean;
              current_agent?: string | null;
              active_model?: string;
              host_load_1m?: number;
              host_free_ram_gb?: number;
            };
            stats?: {
              verified_open?: number;
              open_critical?: number;
              open_high?: number;
              pending?: number;
              resolved?: number;
            };
            latest_plan?: { strategic_summary?: string } | null;
          } | null;
        };
      }>;
    }>('/api/nodes'),
  createNode: (payload: {
    name: string;
    section: string;
    description: string;
    base_url: string;
    api_key: string;
  }) =>
    request<{ node: { id: string } }>('/api/nodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateNode: (
    id: string,
    patch: {
      name?: string;
      section?: string;
      description?: string;
      base_url?: string;
      api_key?: string;
      enabled?: boolean;
    }
  ) =>
    request<{ node: { id: string } }>(`/api/nodes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteNode: (id: string) =>
    request<{ ok: boolean }>(`/api/nodes/${id}`, { method: 'DELETE' }),
  nodeAction: (
    id: string,
    payload: { action: 'pause' | 'resume' | 'replan' | 'directive'; directive_text?: string }
  ) =>
    request<{ ok: boolean }>(`/api/nodes/${id}/action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

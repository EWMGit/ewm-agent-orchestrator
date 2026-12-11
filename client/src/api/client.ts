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
  SystemSettings,
  ToolInfo,
  TriageStatus,
  User,
  WorkUnit,
} from '../types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(body.error || `Errore HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const api = {
  // Auth
  me: () => request<{ user: User }>('/api/auth/me'),
  login: (email: string, password: string) =>
    request<{ user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Control
  getStatus: () =>
    request<{ status: OrchestratorStatus; ollama: OllamaHealth; recentLogs: LogEntry[] }>(
      '/api/control/status'
    ),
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
};

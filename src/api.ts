// ─────────────────────────────────────────────────────────────────────────────
// MEP Management Platform — API Client Utilities
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_CLOUD_API_URL = 'https://mep-server-production.up.railway.app';

export function getApiBaseUrl(): string {
  const envUrl = (import.meta as any).env?.VITE_API_URL;
  if (envUrl) return envUrl.replace(/\/+$/, '');
  const stored = typeof localStorage !== 'undefined' ? localStorage.getItem('mep_api_base_url') : null;
  if (stored) return stored.replace(/\/+$/, '');
  if (typeof window !== 'undefined') {
    const cap = (window as any).Capacitor;
    const isNativeCapacitor =
      Boolean(cap?.isNativePlatform?.()) ||
      window.location.protocol === 'capacitor:' ||
      (window.location.hostname === 'localhost' && !window.location.port);
    if (isNativeCapacitor) return DEFAULT_CLOUD_API_URL;
  }
  return '';
}

export function setApiBaseUrl(url: string) {
  if (url) localStorage.setItem('mep_api_base_url', url.trim().replace(/\/+$/, ''));
  else localStorage.removeItem('mep_api_base_url');
}

export const API_BASE = getApiBaseUrl();

export function getToken(): string | null {
  return localStorage.getItem('mep_token');
}

export function setToken(token: string) {
  localStorage.setItem('mep_token', token);
}

export function clearToken() {
  localStorage.removeItem('mep_token');
}

async function request<T>(method: string, path: string, body?: any, signal?: AbortSignal): Promise<T> {
  const token = getToken();
  const baseUrl = getApiBaseUrl();
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(baseUrl + path, {
    method,
    signal,
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: isFormData ? body : JSON.stringify(body) } : {}),
  });
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');

  if (!res.ok) {
    let errMsg = `HTTP ${res.status}`;
    if (isJson) {
      const err = await res.json().catch(() => ({}));
      errMsg = err.error || err.message || errMsg;
    } else {
      const text = await res.text().catch(() => '');
      if (text.includes('<!doctype') || text.includes('<html')) {
        errMsg = `Server returned HTML (${res.status}) instead of JSON for ${path}. Endpoint might not exist.`;
      } else if (text) {
        errMsg = text.slice(0, 150);
      }
    }
    throw new Error(errMsg);
  }

  if (!isJson) {
    const text = await res.text().catch(() => '');
    if (text.includes('<!doctype') || text.includes('<html')) {
      throw new Error(`Server returned HTML instead of JSON for ${path}. Please verify server routes.`);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Expected JSON response from ${path}, received: ${text.slice(0, 80)}`);
    }
  }

  return res.json();
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: any) => request<T>('POST', path, body),
  put: <T>(path: string, body: any) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: any) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
};

// Auth
export const authApi = {
  login: (username: string, password: string) =>
    api.post<{ token: string; user: any }>('/api/auth/login', { username, password }),
  me: (signal?: AbortSignal) => request<any>('GET', '/api/me', undefined, signal),
  changePassword: (current: string, next: string) =>
    api.put<{ ok: boolean }>('/api/me/password', { current_password: current, new_password: next }),
};

// Sites
export const sitesApi = {
  list: (project_id?: string) => api.get<any[]>(`/api/sites${project_id ? `?project_id=${project_id}` : ''}`),
  get: (id: string) => api.get<any>(`/api/sites/${id}`),
  create: (data: any) => api.post<any>('/api/sites', data),
  update: (id: string, data: any) => api.put<any>(`/api/sites/${id}`, data),
  control: (id: string) => api.get<any>(`/api/sites/${id}/control`),
};

// Workers
export const workersApi = {
  list: (params?: Record<string, string>) => api.get<any[]>(`/api/workers${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => api.get<any>(`/api/workers/${id}`),
  profile: (id: string) => api.get<any>(`/api/workers/${id}/profile`),
  create: (data: any) => api.post<any>('/api/workers', data),
  update: (id: string, data: any) => api.put<any>(`/api/workers/${id}`, data),
};

// Workforce
export const workforceApi = {
  today: (params?: Record<string, string>) => api.get<any>(`/api/workforce/today${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  calendar: (params: Record<string, string>) => api.get<any>(`/api/workforce/calendar?${new URLSearchParams(params).toString()}`),
};

// Attendance
export const attendanceApi = {
  list: (project_id?: string) => api.get<any[]>(`/api/attendance${project_id ? `?project_id=${project_id}` : ''}`),
  today: (params?: Record<string, string>) => api.get<any>(`/api/workforce/today${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  punchIn: (data: any) => api.post<any>('/api/attendance/gps-punch-in', data),
  gpsPunchIn: (data: any) => api.post<any>('/api/attendance/gps-punch-in', data),
  punchOut: (data: any) => api.post<any>('/api/attendance/gps-punch-out', data),
  gpsPunchOut: (data: any) => api.post<any>('/api/attendance/gps-punch-out', data),
  exceptions: (params?: Record<string, string>) => api.get<any[]>(`/api/attendance/exceptions${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  approveOT: (id: string, action: string) => api.post<any>(`/api/attendance/${id}/overtime-approve`, { action }),
  adjust: (id: string, data: any) => api.post<any>(`/api/attendance/${id}/adjust`, data),
  approveAdjustment: (id: string, action: string, reject_reason?: string) =>
    api.post<any>(`/api/attendance_adjustments/${id}/approve`, { action, reject_reason }),
};

// Site Instructions
export const instructionsApi = {
  list: (params?: Record<string, string>) => api.get<any[]>(`/api/site_instructions${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => api.get<any>(`/api/site_instructions/${id}`),
  create: (data: any) => api.post<any>('/api/site_instructions', data),
  update: (id: string, data: any) => api.put<any>(`/api/site_instructions/${id}`, data),
  assign: (id: string, data: any) => api.post<any>(`/api/site_instructions/${id}/assign`, data),
  acknowledge: (id: string, comment?: string) => api.post<any>(`/api/site_instructions/${id}/acknowledge`, { comment }),
  start: (id: string, comment?: string) => api.post<any>(`/api/site_instructions/${id}/start`, { comment }),
  submitEvidence: (id: string, data: any) => api.post<any>(`/api/site_instructions/${id}/evidence`, data),
  readyForVerification: (id: string, comment?: string) =>
    api.post<any>(`/api/site_instructions/${id}/evidence`, { comment: comment || 'Ready for verification' }),
  verify: (id: string, action: string, comment?: string) => api.post<any>(`/api/site_instructions/${id}/verify`, { action, comment }),
  close: (id: string, comment?: string) => api.post<any>(`/api/site_instructions/${id}/close`, { comment }),
  updates: (id: string) => api.get<any[]>(`/api/site_instructions/${id}/updates`),
  addUpdate: (id: string, content: string, update_type?: string) =>
    api.post<any>(`/api/site_instructions/${id}/updates`, { content, update_type }),
};

// Leave
export const leaveApi = {
  types: () => api.get<any[]>('/api/leave_types'),
  list: (params?: Record<string, string>) => api.get<any[]>(`/api/leave_requests${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  requests: (params?: Record<string, string>) => api.get<any[]>(`/api/leave_requests${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => api.get<any>(`/api/leave_requests/${id}`),
  submit: (data: any) => api.post<any>('/api/leave_requests', data),
  createRequest: (data: any) => api.post<any>('/api/leave_requests', data),
  approve: (id: string) => api.post<any>(`/api/leave_requests/${id}/approve`, {}),
  reject: (id: string, reject_reason: string) => api.post<any>(`/api/leave_requests/${id}/reject`, { reject_reason }),
  balances: (params?: Record<string, string>) => api.get<any[]>(`/api/leave_balances${params ? '?' + new URLSearchParams(params).toString() : ''}`),
};

// Shifts
export const shiftsApi = {
  list: (project_id?: string) => api.get<any[]>(`/api/shift_templates${project_id ? `?project_id=${project_id}` : ''}`),
  create: (data: any) => api.post<any>('/api/shift_templates', data),
  update: (id: string, data: any) => api.put<any>(`/api/shift_templates/${id}`, data),
};

// Payroll
export const payrollApi = {
  profiles: () => api.get<any[]>('/api/payroll_profiles'),
  createProfile: (data: any) => api.post<any>('/api/payroll_profiles', data),
  updateProfile: (id: string, data: any) => api.put<any>(`/api/payroll_profiles/${id}`, data),
  periods: (project_id?: string) => api.get<any[]>(`/api/payroll_periods${project_id ? `?project_id=${project_id}` : ''}`),
  getPeriod: (id: string) => api.get<any>(`/api/payroll_periods/${id}`),
  createPeriod: (data: any) => api.post<any>('/api/payroll_periods', data),
  compute: (id: string) => api.post<any>(`/api/payroll_periods/${id}/compute`, {}),
  lock: (id: string) => api.post<any>(`/api/payroll_periods/${id}/lock`, {}),
  addAdjustment: (data: any) => api.post<any>('/api/payroll_adjustments', data),
};

// Reports
export const reportsApi = {
  workforceDaily: (params: Record<string, string>) =>
    api.get<any>(`/api/reports/workforce/daily?${new URLSearchParams(params).toString()}`),
  payrollHours: (params: Record<string, string>) =>
    api.get<any>(`/api/reports/workforce/payroll-hours?${new URLSearchParams(params).toString()}`),
};

// Projects
// Bound the wait for project reads, including stalled response bodies.
function projectRead<T>(path: string, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return request<T>('GET', path, undefined, controller.signal).finally(() => clearTimeout(timer));
}

export const projectsApi = {
  list: () => projectRead<any[]>('/api/projects'),
  get: (id: string) => projectRead<any>(`/api/projects/${id}`),
  create: (data: any) => api.post<any>('/api/projects', data),
  update: (id: string, data: any) => api.put<any>(`/api/projects/${id}`, data),
  delete: (id: string) => api.delete<any>(`/api/projects/${id}`),
  overview: (id: string) => projectRead<any>(`/api/projects/${id}/overview`),
  master: (id: string) => projectRead<any>(`/api/projects/${id}/master`),
  wbsTree: (id: string) => projectRead<any>(`/api/projects/${id}/wbs-tree`),
  feed: (id: string) => projectRead<any[]>(`/api/projects/${id}/feed`),
  portfolio: () => api.get<any[]>('/api/portfolio'),
  members: (id: string) => api.get<any[]>(`/api/projects/${id}/members`),
  companies: (id: string) => api.get<any[]>(`/api/projects/${id}/companies`),
  uploadContractorDoc: (file: File, projectId?: string) => {
    const fd = new FormData();
    fd.append('file', file);
    if (projectId) fd.append('project_id', projectId);
    const endpoint = projectId ? `/api/projects/${projectId}/upload-contractor-doc` : '/api/projects/upload-contractor-doc';
    return api.post<any>(endpoint, fd);
  },
  parseDocument: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return api.post<any>('/api/projects/parse-document', fd);
  },
  extractSetupData: (projectId: string, documentIds?: string[], autoApply: boolean = false) =>
    api.post<any>(`/api/projects/${projectId}/extract-setup-data`, {
      document_ids: documentIds,
      auto_apply: autoApply,
    }),
};

// Documents
export const documentsApi = {
  list: (projectId?: string) => api.get<any[]>(`/api/documents${projectId ? `?project_id=${projectId}` : ''}`),
  get: (id: string) => api.get<any>(`/api/documents/${id}`),
  create: (data: any) => api.post<any>('/api/documents', data),
  update: (id: string, data: any) => api.put<any>(`/api/documents/${id}`, data),
  delete: (id: string) => api.delete<any>(`/api/documents/${id}`),
};

// Work Packages
export const workPackagesApi = {
  list: (params?: Record<string, string>) => projectRead<any[]>(`/api/work_packages${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => projectRead<any>(`/api/work_packages/${id}`),
  commandCenter: (id: string) => projectRead<any>(`/api/work_packages/${id}/command-center`),
  create: (data: any) => api.post<any>('/api/work_packages', data),
  update: (id: string, data: any) => api.put<any>(`/api/work_packages/${id}`, data),
  delete: (id: string) => api.delete<any>(`/api/work_packages/${id}`),
};

// WBS Items
export const wbsApi = {
  list: (params?: Record<string, string>) => api.get<any[]>(`/api/wbs_items${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => api.get<any>(`/api/wbs_items/${id}`),
  create: (data: any) => api.post<any>('/api/wbs_items', data),
  update: (id: string, data: any) => api.put<any>(`/api/wbs_items/${id}`, data),
  delete: (id: string) => api.delete<any>(`/api/wbs_items/${id}`),
};

// Dashboard
export const dashboardApi = {
  get: (projectId?: string) => api.get<any>(`/api/dashboard${projectId ? `?project_id=${projectId}` : ''}`),
  portfolio: () => api.get<any[]>('/api/portfolio'),
  operationsToday: (date?: string, projectId?: string) => {
    const p = new URLSearchParams();
    if (date) p.set('date', date);
    if (projectId) p.set('project_id', projectId);
    return api.get<any>(`/api/operations/today?${p.toString()}`);
  },
};

// Tasks & Schedule
export const tasksApi = {
  list: (params?: Record<string, string>) => projectRead<any[]>(`/api/tasks${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => projectRead<any>(`/api/tasks/${id}`),
  create: (data: any) => api.post<any>('/api/tasks', data),
  update: (id: string, data: any) => api.put<any>(`/api/tasks/${id}`, data),
  delete: (id: string) => api.delete<any>(`/api/tasks/${id}`),
  history: (id: string) => api.get<any[]>(`/api/tasks/${id}/history`),
  repeat: (id: string, data: { first_date: string; through_date?: string; frequency: string }) =>
    api.post<{ created_count: number; skipped_count: number }>(`/api/tasks/${encodeURIComponent(id)}/repeat`, data),
  completeWithEvidence: (id: string, data: { evidence_url?: string; evidence_notes?: string; actual_end_date?: string }) =>
    api.post<any>(`/api/tasks/${id}/complete-with-evidence`, data),
};

// Project Updates & Site Progress
export const updatesApi = {
  list: (params?: Record<string, string>) => api.get<any[]>(`/api/project_updates${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => api.get<any>(`/api/project_updates/${id}`),
  create: (data: any) => api.post<any>('/api/project_updates', data),
  delete: (id: string) => api.delete<any>(`/api/project_updates/${id}`),
  feed: (projectId: string) => api.get<any[]>(`/api/projects/${projectId}/feed`),
  dailyLogs: (projectId?: string) => api.get<any[]>(`/api/dailylogs${projectId ? `?project_id=${projectId}` : ''}`),
  createDailyLog: (data: any) => api.post<any>('/api/dailylogs', data),
};

// Control Tower & Attention Engine (V1.3)
export const controlTowerApi = {
  get: (projectId?: string) => api.get<any>(`/api/control-tower${projectId ? `?project_id=${projectId}` : ''}`),
};

// 2-Week Lookahead Schedule (V1.3)
export const lookaheadApi = {
  get: (projectId?: string, days: number = 14, startDate?: string) => {
    const p = new URLSearchParams();
    if (projectId) p.set('project_id', projectId);
    if (days) p.set('days', String(days));
    if (startDate) p.set('start_date', startDate);
    return api.get<any>(`/api/tasks/lookahead?${p.toString()}`);
  },
};

// Task Blockers Engine (V1.3)
export const blockersApi = {
  list: (params?: { project_id?: string; task_id?: string }) => {
    const p = new URLSearchParams();
    if (params?.project_id) p.set('project_id', params.project_id);
    if (params?.task_id) p.set('task_id', params.task_id);
    return api.get<any[]>(`/api/blockers?${p.toString()}`);
  },
  forTask: (taskId: string) => api.get<any[]>(`/api/tasks/${taskId}/blockers`),
  create: (taskId: string, data: { blocker_type?: string; description: string; blocking_trade?: string; impact_days?: number }) =>
    api.post<any>(`/api/tasks/${taskId}/blockers`, data),
  resolve: (taskId: string, blockerId: string, resolution_notes?: string) =>
    api.post<any>(`/api/tasks/${taskId}/blockers/${blockerId}/resolve`, { resolution_notes }),
};

// Procurement & Programme Impact (V1.4)
export const procurementApi = {
  programmeImpact: (projectId: string) => api.get<any>(`/api/procurement/programme-impact?project_id=${projectId}`),
  listOrders: (params?: Record<string, string>) => api.get<any[]>(`/api/purchase_orders${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  createOrder: (data: any) => api.post<any>('/api/purchase_orders', data),
  updateOrder: (id: string, data: any) => api.put<any>(`/api/purchase_orders/${id}`, data),
  materialRequests: (params?: Record<string, string>) => api.get<any[]>(`/api/material_requests${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  createMaterialRequest: (data: any) => api.post<any>('/api/material_requests', data),
};

// Project Actions Register (V1.4)
export const projectActionsApi = {
  list: (params?: Record<string, string>) => api.get<any[]>(`/api/project_actions${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => api.get<any>(`/api/project_actions/${id}`),
  create: (data: any) => api.post<any>('/api/project_actions', data),
  update: (id: string, data: any) => api.put<any>(`/api/project_actions/${id}`, data),
  delete: (id: string) => api.delete<any>(`/api/project_actions/${id}`),
};

// Project Decisions Register (V1.4)
export const projectDecisionsApi = {
  list: (params?: Record<string, string>) => api.get<any[]>(`/api/project_decisions${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => api.get<any>(`/api/project_decisions/${id}`),
  create: (data: any) => api.post<any>('/api/project_decisions', data),
  update: (id: string, data: any) => api.put<any>(`/api/project_decisions/${id}`, data),
  delete: (id: string) => api.delete<any>(`/api/project_decisions/${id}`),
};

// Advanced Risk Management & 5x5 Matrix (V1.4)
export const risksApi = {
  list: (params?: Record<string, string>) => api.get<any[]>(`/api/risks${params ? '?' + new URLSearchParams(params).toString() : ''}`),
  get: (id: string) => api.get<any>(`/api/risks/${id}`),
  matrix: (projectId: string) => api.get<any>(`/api/project_risks/matrix?project_id=${projectId}`),
  create: (data: any) => api.post<any>('/api/risks', data),
  update: (id: string, data: any) => api.put<any>(`/api/risks/${id}`, data),
  delete: (id: string) => api.delete<any>(`/api/risks/${id}`),
};

// MEP Project Copilot Intelligence API
export const copilotApi = {
  chat: (data: {
    question?: string;
    message?: string;
    messages?: Array<{ role: 'user' | 'assistant' | 'model'; content?: string; text?: string }>;
    project_id?: string;
    context?: any;
    model_tier?: string;
  }) => api.post<{
    reply: string;
    answer: string;
    project_id?: string;
    project_name?: string;
    quick_facts?: any;
    suggested_followups?: string[];
    model_used?: string;
    cited_sources?: Array<{ type: 'document' | 'drawing' | 'submittal' | 'rfi' | 'boq'; title: string; ref?: string }>;
  }>('/api/ai/chat', data),
  getContext: (projectId?: string) =>
    api.get<any>(`/api/ai/copilot/context${projectId ? `?project_id=${projectId}` : ''}`),
};

// Selections & Allowances Management API
export const selectionsApi = {
  getProjectSelections: (projectId: string) =>
    api.get<{ currency?: string; categories: any[]; metrics: any }>(`/api/projects/${projectId}/selections`),
  createCategory: (projectId: string, data: any) =>
    api.post<any>(`/api/projects/${projectId}/selections/categories`, data),
  updateCategory: (categoryId: string, data: any) =>
    api.put<any>(`/api/selections/categories/${categoryId}`, data),
  deleteCategory: (categoryId: string) =>
    api.delete<any>(`/api/selections/categories/${categoryId}`),
  addChoice: (categoryId: string, data: any) =>
    api.post<any>(`/api/selections/categories/${categoryId}/choices`, data),
  updateChoice: (choiceId: string, data: any) =>
    api.put<any>(`/api/selections/choices/${choiceId}`, data),
  deleteChoice: (choiceId: string) =>
    api.delete<any>(`/api/selections/choices/${choiceId}`),
  selectChoice: (categoryId: string, data: { choice_id: string; approval_notes?: string; lock_approval?: boolean }) =>
    api.post<any>(`/api/selections/categories/${categoryId}/select`, data),
  createVariation: (categoryId: string) =>
    api.post<any>(`/api/selections/categories/${categoryId}/create-variation`, {}),
};

// Project Messages API (role-scoped channels, per-user read receipts)
export const messagesApi = {
  participants: (projectId: string) =>
    api.get<{ me: { id: string; name: string; role: string }; channels: string[]; participants: { id: string; name: string; role: string; company?: string; channels: string[] }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/messages/participants`
    ),
  list: (projectId: string, params?: { channel?: string; search?: string; linked_item_type?: string }) => {
    const sp = new URLSearchParams();
    if (params?.channel) sp.set('channel', params.channel);
    if (params?.search) sp.set('search', params.search);
    if (params?.linked_item_type) sp.set('linked_item_type', params.linked_item_type);
    const qs = sp.toString();
    return api.get<any[]>(`/api/projects/${projectId}/messages${qs ? `?${qs}` : ''}`);
  },
  getReplies: (projectId: string, messageId: string) =>
    api.get<{ parent: any; replies: any[] }>(`/api/projects/${projectId}/messages/${messageId}/replies`),
  create: (projectId: string, data: any) =>
    api.post<any>(`/api/projects/${projectId}/messages`, data),
  reply: (projectId: string, messageId: string, data: { body: string; attachment_name?: string; attachment_url?: string; attachment_type?: string }) =>
    api.post<any>(`/api/projects/${projectId}/messages/${messageId}/replies`, data),
  markRead: (projectId: string, messageId: string) =>
    api.patch<any>(`/api/projects/${projectId}/messages/${messageId}/read`, {}),
  togglePin: (projectId: string, messageId: string) =>
    api.patch<any>(`/api/projects/${projectId}/messages/${messageId}/pin`, {}),
  getStats: (projectId: string) =>
    api.get<{ total: number; unread: number; byChannel: Record<string, { total: number; unread: number }> }>(`/api/projects/${projectId}/messages/stats`),
  delete: (projectId: string, messageId: string) =>
    api.delete<any>(`/api/projects/${projectId}/messages/${messageId}`),
};

// Real-Time Server-Sent Events (SSE) Event Bus Client
export function subscribeRealtimeEvents(
  onEvent: (event: any) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return () => {};
  }
  const token = getToken();
  if (!token) {
    return () => {};
  }
  const baseUrl = getApiBaseUrl();
  const streamUrl = `${baseUrl}/api/events/stream?token=${encodeURIComponent(token)}`;
  let es: EventSource | null = null;
  let closed = false;

  const connect = () => {
    if (closed) return;
    try {
      es = new EventSource(streamUrl);
      es.onopen = () => {
        onStatusChange?.(true);
      };
      es.onmessage = (msg) => {
        try {
          const data = JSON.parse(msg.data);
          onEvent(data);
          window.dispatchEvent(new CustomEvent('mep-realtime-event', { detail: data }));
        } catch {}
      };
      es.onerror = () => {
        onStatusChange?.(false);
      };
    } catch {
      onStatusChange?.(false);
    }
  };

  connect();

  return () => {
    closed = true;
    if (es) {
      es.close();
      es = null;
    }
  };
}



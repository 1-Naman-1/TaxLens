import { API_BASE_URL, ApiClientError, apiRequest } from './client';
import type {
  ClarifyPayload,
  ResearchAnalyzeResponse,
  ResearchHistoryResponse,
  ResearchResultsListResponse,
  ResearchSessionDetailResponse,
  ResearchSessionDTO,
  ResearchSessionStatus,
  RunResearchWorkflowResponse,
  WorkflowStageEvent,
} from '../types/research';

export async function analyzeResearchQuery(payload: {
  query: string;
  sessionId?: string;
  includePreview?: boolean;
}): Promise<ResearchAnalyzeResponse> {
  return apiRequest<ResearchAnalyzeResponse>('/api/research/analyze', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitResearchClarification(
  sessionId: string,
  payload: ClarifyPayload
): Promise<ResearchAnalyzeResponse> {
  return apiRequest<ResearchAnalyzeResponse>(`/api/research/${sessionId}/clarify`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchResearchSession(
  sessionId: string
): Promise<ResearchSessionDetailResponse> {
  return apiRequest<ResearchSessionDetailResponse>(`/api/research/${sessionId}`);
}

export async function fetchResearchResults(
  sessionId: string
): Promise<ResearchResultsListResponse> {
  return apiRequest<ResearchResultsListResponse>(`/api/research/${sessionId}/results`);
}

interface SseStreamOptions {
  onStageEvent?: (event: WorkflowStageEvent) => void;
  signal?: AbortSignal;
}

/**
 * Consumes Server-Sent Events from POST /api/research/:sessionId/run or /api/research/execute
 * using fetch() so session cookies and JSON request bodies work reliably.
 */
async function consumeResearchSse(
  path: string,
  body: unknown,
  options: SseStreamOptions = {}
): Promise<RunResearchWorkflowResponse> {
  const url = `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(body),
      credentials: 'include',
      signal: options.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the TaxLens API server. Check that the backend is running.'
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!response.ok) {
    if (contentType.includes('application/json')) {
      const payload = (await response.json()) as { error?: { code?: string; message?: string } };
      throw new ApiClientError(
        response.status,
        payload.error?.code ?? 'REQUEST_FAILED',
        payload.error?.message ?? `Request failed with status ${response.status}.`
      );
    }
    throw new ApiClientError(
      response.status,
      'REQUEST_FAILED',
      `Research workflow request failed with status ${response.status}.`
    );
  }

  // Fallback if proxy/server returned standard JSON instead of SSE stream
  if (!contentType.includes('text/event-stream') || !response.body) {
    return (await response.json()) as RunResearchWorkflowResponse;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let finalResult: RunResearchWorkflowResponse | null = null;

  const processFrame = (rawFrame: string) => {
    const lines = rawFrame.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    try {
      const parsed = JSON.parse(rawData) as unknown;
      if (eventName === 'stage' && options.onStageEvent) {
        options.onStageEvent(parsed as WorkflowStageEvent);
      } else if (eventName === 'result' || eventName === 'workflow_error') {
        finalResult = parsed as RunResearchWorkflowResponse;
      }
    } catch {
      // Ignore malformed chunk frame
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const frame = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      processFrame(frame);
      sepIdx = buffer.indexOf('\n\n');
    }
  }

  if (buffer.trim().length > 0) {
    processFrame(buffer);
  }

  if (!finalResult) {
    throw new ApiClientError(
      502,
      'STREAM_INCOMPLETE',
      'Research progress stream ended before returning a final result.'
    );
  }

  return finalResult;
}

export async function runResearchWorkflowStream(
  sessionId: string,
  payload: {
    proceedWithAssumptions?: boolean;
    maxEvidenceChunks?: number;
    maxContextChars?: number;
  } = {},
  options: SseStreamOptions = {}
): Promise<RunResearchWorkflowResponse> {
  return consumeResearchSse(`/api/research/${sessionId}/run?stream=true`, payload, options);
}

export async function executeResearchWorkflowStream(
  payload: {
    query: string;
    proceedWithAssumptions?: boolean;
    maxEvidenceChunks?: number;
    maxContextChars?: number;
  },
  options: SseStreamOptions = {}
): Promise<RunResearchWorkflowResponse> {
  return consumeResearchSse('/api/research/execute?stream=true', payload, options);
}

// ---------------------------------------------------------------------------
// Phase 8: Research History (FR-12) & PDF Export (FR-13)
// ---------------------------------------------------------------------------

export async function fetchResearchHistory(params?: {
  search?: string;
  status?: ResearchSessionStatus | '';
  actFilter?: string;
  page?: number;
  limit?: number;
}): Promise<ResearchHistoryResponse> {
  const sp = new URLSearchParams();
  if (params?.search?.trim()) sp.set('search', params.search.trim());
  if (params?.status) sp.set('status', params.status);
  if (params?.actFilter?.trim()) sp.set('actFilter', params.actFilter.trim());
  if (params?.page) sp.set('page', String(params.page));
  if (params?.limit) sp.set('limit', String(params.limit));
  const qs = sp.toString();
  return apiRequest<ResearchHistoryResponse>(`/api/research/history${qs ? `?${qs}` : ''}`);
}

export async function renameResearchSession(
  sessionId: string,
  title: string
): Promise<{ session: ResearchSessionDTO }> {
  return apiRequest<{ session: ResearchSessionDTO }>(`/api/research/${sessionId}`, {
    method: 'PATCH',
    body: JSON.stringify({ title }),
  });
}

export async function deleteResearchSession(sessionId: string): Promise<{
  deletedSessionId: string;
  deletedMessages: number;
  deletedResults: number;
}> {
  return apiRequest(`/api/research/${sessionId}`, {
    method: 'DELETE',
  });
}

export async function deleteAllResearchHistory(): Promise<{
  deletedSessions: number;
  deletedMessages: number;
  deletedResults: number;
}> {
  return apiRequest('/api/research/history', {
    method: 'DELETE',
    body: JSON.stringify({ confirm: 'DELETE_ALL_RESEARCH' }),
  });
}

export async function downloadResearchReportPdf(
  sessionId: string,
  resultId?: string
): Promise<void> {
  const qs = resultId ? `?resultId=${encodeURIComponent(resultId)}` : '';
  const url = `${API_BASE_URL}/api/research/${sessionId}/export/pdf${qs}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      credentials: 'include',
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the TaxLens API server to export PDF.'
    );
  }

  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const payload = (await response.json()) as { error?: { code?: string; message?: string } };
      throw new ApiClientError(
        response.status,
        payload.error?.code ?? 'EXPORT_FAILED',
        payload.error?.message ?? 'PDF export failed.'
      );
    }
    throw new ApiClientError(
      response.status,
      'EXPORT_FAILED',
      `PDF export failed with status ${response.status}.`
    );
  }

  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') ?? '';
  const filenameMatch = /filename="([^"]+)"/i.exec(disposition);
  const filename = filenameMatch?.[1] ?? `taxlens-research-${sessionId}.pdf`;

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

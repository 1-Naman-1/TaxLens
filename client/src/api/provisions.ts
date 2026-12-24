import { apiRequest } from './client';
import type {
  ParseDocumentSummary,
  ProvisionComparisonResponse,
  ProvisionDetailResponse,
  ProvisionListItem,
  ProvisionType,
  ProvisionVersionDTO,
  TemporalResolutionResponse,
} from '../types/provisions';
import type { ApplicablePeriods, LegalDocumentType, VerificationStatus } from '../types/sources';

export interface ListProvisionsParams {
  actOrRulesName?: string;
  documentType?: LegalDocumentType | '';
  provisionType?: ProvisionType | '';
  identifier?: string;
  search?: string;
  documentId?: string;
  parentProvisionId?: string;
  page?: number;
  limit?: number;
}

export interface ListProvisionsResponse {
  provisions: ProvisionListItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  facets: {
    actsOrRules: string[];
  };
}

export interface ParseSourcePayload {
  validFrom?: string | null;
  validUntil?: string | null;
  versionIdentifier?: string | null;
  closePriorVersion?: boolean;
  amendmentSourceRef?: {
    amendmentActOrNotification?: string | null;
    officialUrl?: string | null;
    sourceDocumentId?: string | null;
    effectiveDateNote?: string | null;
  } | null;
}

export interface CreateManualVersionPayload {
  exactText: string;
  sourceDocumentId: string;
  versionIdentifier?: string | null;
  validFrom?: string | null;
  validUntil?: string | null;
  applicablePeriods?: ApplicablePeriods;
  amendmentSourceRef?: {
    amendmentActOrNotification?: string | null;
    officialUrl?: string | null;
    sourceDocumentId?: string | null;
    effectiveDateNote?: string | null;
  } | null;
  closePriorVersion?: boolean;
  verificationStatus?: VerificationStatus;
}

export interface UpdateVersionMetadataPayload {
  exactText?: string;
  versionIdentifier?: string;
  validFrom?: string | null;
  validUntil?: string | null;
  applicablePeriods?: ApplicablePeriods;
  amendmentSourceRef?: {
    amendmentActOrNotification?: string | null;
    officialUrl?: string | null;
    sourceDocumentId?: string | null;
    effectiveDateNote?: string | null;
  } | null;
  verificationStatus?: VerificationStatus;
  warnings?: string[];
}

export function parseSourceDocument(
  documentId: string,
  payload: ParseSourcePayload = {}
): Promise<{ summary: ParseDocumentSummary }> {
  return apiRequest<{ summary: ParseDocumentSummary }>(`/api/sources/${documentId}/parse`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchProvisions(
  params: ListProvisionsParams = {}
): Promise<ListProvisionsResponse> {
  const qs = new URLSearchParams();
  if (params.actOrRulesName) qs.set('actOrRulesName', params.actOrRulesName);
  if (params.documentType) qs.set('documentType', params.documentType);
  if (params.provisionType) qs.set('provisionType', params.provisionType);
  if (params.identifier?.trim()) qs.set('identifier', params.identifier.trim());
  if (params.search?.trim()) qs.set('search', params.search.trim());
  if (params.documentId) qs.set('documentId', params.documentId);
  if (params.parentProvisionId) qs.set('parentProvisionId', params.parentProvisionId);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiRequest<ListProvisionsResponse>(`/api/provisions${suffix}`, { method: 'GET' });
}

export function fetchProvisionDetail(id: string): Promise<ProvisionDetailResponse> {
  return apiRequest<ProvisionDetailResponse>(`/api/provisions/${id}`, { method: 'GET' });
}

export function resolveProvisionAtDate(
  id: string,
  date: string
): Promise<TemporalResolutionResponse> {
  const qs = new URLSearchParams({ date });
  return apiRequest<TemporalResolutionResponse>(`/api/provisions/${id}/at-date?${qs.toString()}`, {
    method: 'GET',
  });
}

export function createManualProvisionVersion(
  id: string,
  payload: CreateManualVersionPayload
): Promise<{ version: ProvisionVersionDTO }> {
  return apiRequest<{ version: ProvisionVersionDTO }>(`/api/provisions/${id}/versions`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateProvisionVersion(
  id: string,
  versionId: string,
  payload: UpdateVersionMetadataPayload
): Promise<{ version: ProvisionVersionDTO }> {
  return apiRequest<{ version: ProvisionVersionDTO }>(
    `/api/provisions/${id}/versions/${versionId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function compareProvisionVersionsApi(
  id: string,
  v1: string,
  v2: string
): Promise<ProvisionComparisonResponse> {
  const qs = new URLSearchParams({ v1, v2 });
  return apiRequest<ProvisionComparisonResponse>(`/api/provisions/${id}/compare?${qs.toString()}`, {
    method: 'GET',
  });
}

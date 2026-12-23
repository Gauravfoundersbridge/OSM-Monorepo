import { apiClient } from '../api/client';
import { saveBlob } from '../orders/api';
import { reportParams } from './helpers';
import { ReportDefinition, ReportQuery, ReportResult } from './types';

export async function listReports(): Promise<ReportDefinition[]> {
  const data = (
    await apiClient.get<ReportDefinition[] | { items?: ReportDefinition[] }>('/v1/reports')
  ).data;
  return Array.isArray(data) ? data : (data?.items ?? []);
}

export async function runReport(code: string, query: ReportQuery): Promise<ReportResult> {
  const data = (
    await apiClient.get<ReportResult>(`/v1/reports/${encodeURIComponent(code)}`, {
      params: reportParams(query),
      timeout: 30000,
    })
  ).data;
  return {
    columns: data?.columns ?? [],
    rows: data?.rows ?? [],
    totals: data?.totals ?? null,
    comparison: data?.comparison ?? null,
  };
}

export async function exportReportCsv(code: string, query: ReportQuery): Promise<void> {
  const response = await apiClient.get<Blob>(`/v1/reports/${encodeURIComponent(code)}/export.csv`, {
    params: reportParams(query),
    responseType: 'blob',
    timeout: 60000,
  });
  const range = reportParams(query);
  saveBlob(response.data, `${code}_${range.from}_${range.to}.csv`);
}

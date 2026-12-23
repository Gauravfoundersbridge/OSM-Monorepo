import { apiClient } from '../api/client';
import { BoxPreset, PHASE9_DEFAULTS, Phase9Sections } from './types';

type Section = keyof Phase9Sections;
type SettingsResponse = { version?: number } & Partial<Record<Section, object>>;

/** Deep-merges stored values over the defaults so a partly stored section still renders. */
function merge<T>(defaults: T, stored: unknown): T {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return defaults;
  if (!defaults || typeof defaults !== 'object' || Array.isArray(defaults))
    return stored as unknown as T;
  const out: Record<string, unknown> = { ...(defaults as Record<string, unknown>) };
  for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
    const base = (defaults as Record<string, unknown>)[key];
    out[key] =
      base && typeof base === 'object' && !Array.isArray(base) && value && typeof value === 'object'
        ? merge(base, value)
        : value;
  }
  return out as T;
}

export const mergeSection = merge;

export async function getPhase9Section<S extends Section>(
  section: S,
): Promise<{ settings: Phase9Sections[S]; version?: number }> {
  const data = (await apiClient.get<SettingsResponse>('/v1/settings')).data;
  return { settings: merge(PHASE9_DEFAULTS[section], data?.[section]), version: data?.version };
}

export async function savePhase9Section<S extends Section>(
  section: S,
  version: number | undefined,
  changes: Partial<Phase9Sections[S]>,
): Promise<{ settings: Phase9Sections[S]; version?: number }> {
  const data = (
    await apiClient.patch<SettingsResponse>(`/v1/settings/${section}`, changes, {
      headers: version === undefined ? {} : { 'If-Match': String(version) },
    })
  ).data;
  return { settings: merge(PHASE9_DEFAULTS[section], data?.[section]), version: data?.version };
}

// ---- Box presets ----

const asArray = <T>(data: { items?: T[] } | T[] | null | undefined): T[] =>
  Array.isArray(data) ? data : (data?.items ?? []);

export type BoxPresetInput = Omit<BoxPreset, 'id'>;

export async function listBoxPresets(): Promise<BoxPreset[]> {
  return asArray((await apiClient.get<BoxPreset[]>('/v1/box-presets')).data);
}

export async function createBoxPreset(input: BoxPresetInput): Promise<BoxPreset> {
  return (await apiClient.post<BoxPreset>('/v1/box-presets', input)).data;
}

export async function updateBoxPreset(
  id: string,
  changes: Partial<BoxPresetInput>,
): Promise<BoxPreset> {
  return (await apiClient.patch<BoxPreset>(`/v1/box-presets/${id}`, changes)).data;
}

export async function deleteBoxPreset(id: string): Promise<void> {
  await apiClient.delete(`/v1/box-presets/${id}`);
}

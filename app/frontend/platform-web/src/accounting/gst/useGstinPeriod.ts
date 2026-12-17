import { useMemo, useState } from 'react';
import { todayIso } from '../../shared/format';
import { useAsync } from '../../shared/useAsync';
import { useEntity } from '../entityContext';
import { listGstRegistrations } from '../tax/taxApi';
import { GstRegistration } from '../tax/taxTypes';
import { lastMonth, periodOptions, quarterEnd } from './gstForm';

const KEY = 'books.gst.period';

function remembered(): { regId?: string; period?: string } {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as { regId?: string; period?: string };
  } catch {
    return {};
  }
}
function remember(value: { regId?: string; period?: string }) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    /* storage unavailable: the choice is not kept between screens */
  }
}

/**
 * The GSTIN and return period every GST screen works on, kept while moving between screens.
 * Defaults: the primary GSTIN, last month (the quarter's last month for QRMP filers).
 */
export function useGstinPeriod() {
  const { entity } = useEntity();
  const regs = useAsync(() => listGstRegistrations(entity.id), `${entity.id}|gst-registrations`);
  const saved = remembered();
  const [regId, setRegIdState] = useState<string | undefined>(saved.regId);
  const [period, setPeriodState] = useState<string | undefined>(saved.period);
  const list: GstRegistration[] = (regs.data ?? []).filter((r) => r.isActive);
  const reg = list.find((r) => r.id === regId) ?? list.find((r) => r.isPrimary) ?? list[0] ?? null;
  const today = todayIso();
  const options = useMemo(
    () => (reg ? periodOptions(today, reg.effectiveFrom, reg.filingFrequency) : []),
    [reg, today],
  );
  const fallback =
    reg?.filingFrequency === 'quarterly' ? quarterEnd(lastMonth(today)) : lastMonth(today);
  const chosen =
    period && options.some((o) => o.value === period)
      ? period
      : (options.find((o) => o.value === fallback)?.value ?? options[0]?.value ?? fallback);
  return {
    registrations: list,
    reg,
    period: chosen,
    options,
    loading: regs.loading && !regs.data,
    errors: regs.errors,
    setRegId: (id: string) => {
      setRegIdState(id);
      remember({ regId: id, period: chosen });
    },
    setPeriod: (p: string) => {
      setPeriodState(p);
      remember({ regId: reg?.id, period: p });
    },
  };
}

export type GstinPeriod = ReturnType<typeof useGstinPeriod>;

/** Saves text or a blob as a file in the browser. */
export function saveFile(
  fileName: string,
  content: Blob | string,
  type = 'application/json',
): void {
  const blob = typeof content === 'string' ? new Blob([content], { type }) : content;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Reads an uploaded file as text. */
export function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsText(file);
  });
}

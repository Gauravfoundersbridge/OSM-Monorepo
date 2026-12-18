/** The QR on the web Devices screen holds `{"kind":"wms-floor-device","code":"…"}`. */
export function registrationCode(scanned: string): string {
  try {
    const data = JSON.parse(scanned) as { kind?: string; code?: string };
    if (data?.kind === 'wms-floor-device' && data.code) return data.code;
  } catch {
    /* not JSON: a typed or plain code */
  }
  return scanned.trim();
}

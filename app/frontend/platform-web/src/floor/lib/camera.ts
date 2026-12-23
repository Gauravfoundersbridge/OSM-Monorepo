/** The browser's Shape Detection API (Chrome on Android, among others). */
interface DetectedBarcode {
  rawValue: string;
}
export interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
export type DetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

export const BARCODE_FORMATS = [
  'code_128',
  'ean_13',
  'ean_8',
  'upc_a',
  'qr_code',
  'data_matrix',
  'code_39',
];

export function detectorCtor(): DetectorCtor | null {
  const ctor = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  return ctor ?? null;
}

export const cameraScanSupported = (): boolean =>
  !!detectorCtor() && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

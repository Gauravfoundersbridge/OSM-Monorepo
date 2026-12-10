/** Storage for photos, labels, signatures and documents (task.md D-10, P1-BE-06). */
export interface StoredFile {
  storageKey: string;
  sizeBytes: number;
  sha256: string;
  contentType: string;
}

export interface FileStore {
  put(storageKey: string, body: Buffer, contentType: string): Promise<StoredFile>;
  get(storageKey: string): Promise<Buffer>;
  delete(storageKey: string): Promise<void>;
  exists(storageKey: string): Promise<boolean>;
}

export const FILE_STORE = Symbol('FILE_STORE');

/** Keys are `<organisation>/<kind>/<name>`-style relative paths: no `..`, no absolute paths. */
export function assertSafeKey(storageKey: string): void {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,511}$/.test(storageKey) ||
    storageKey.split('/').some((part) => part === '..' || part === '.' || part === '')
  )
    throw new Error(`Invalid storage key: ${storageKey}`);
}

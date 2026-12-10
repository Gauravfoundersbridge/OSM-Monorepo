import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { assertSafeKey, FileStore, StoredFile } from './file-store';

/** Development adapter: files live under FILE_STORE_DIR. An S3 adapter replaces it later. */
export class LocalDiskFileStore implements FileStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private pathFor(storageKey: string): string {
    assertSafeKey(storageKey);
    const full = resolve(join(this.root, storageKey));
    if (!full.startsWith(this.root + sep)) throw new Error(`Invalid storage key: ${storageKey}`);
    return full;
  }

  async put(storageKey: string, body: Buffer, contentType: string): Promise<StoredFile> {
    const path = this.pathFor(storageKey);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
    return {
      storageKey,
      sizeBytes: body.length,
      sha256: createHash('sha256').update(body).digest('hex'),
      contentType,
    };
  }

  get(storageKey: string): Promise<Buffer> {
    return readFile(this.pathFor(storageKey));
  }

  async delete(storageKey: string): Promise<void> {
    await rm(this.pathFor(storageKey), { force: true });
  }

  async exists(storageKey: string): Promise<boolean> {
    try {
      return (await stat(this.pathFor(storageKey))).isFile();
    } catch {
      return false;
    }
  }
}

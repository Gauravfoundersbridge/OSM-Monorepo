import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalDiskFileStore } from './local-disk-file-store';

describe('LocalDiskFileStore', () => {
  let root: string;
  let store: LocalDiskFileStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'wms-files-'));
    store = new LocalDiskFileStore(root);
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('stores, reads, checks and deletes a file with size and sha256', async () => {
    const saved = await store.put('org-1/photo/a.jpg', Buffer.from('hello'), 'image/jpeg');
    expect(saved).toEqual({
      storageKey: 'org-1/photo/a.jpg',
      sizeBytes: 5,
      sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
      contentType: 'image/jpeg',
    });
    expect((await store.get('org-1/photo/a.jpg')).toString()).toBe('hello');
    await expect(store.exists('org-1/photo/a.jpg')).resolves.toBe(true);
    await store.delete('org-1/photo/a.jpg');
    await expect(store.exists('org-1/photo/a.jpg')).resolves.toBe(false);
  });

  it.each(['../escape.txt', '/abs/path', 'a/../../b', 'a//b', ''])(
    'rejects unsafe key %p',
    async (key) => {
      await expect(store.put(key, Buffer.from('x'), 'text/plain')).rejects.toThrow(
        /Invalid storage key/,
      );
    },
  );
});

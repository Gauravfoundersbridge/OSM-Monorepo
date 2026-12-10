/**
 * Jest only: unicode-properties (used by pdfmake's font code) loads its data with
 * `import.meta.url`, which Jest's CommonJS runtime cannot run. Node itself loads the real file.
 */
import { readFileSync } from 'fs';

export const getBinaryTrie = (): Buffer =>
  readFileSync(require.resolve('unicode-properties/data.trie'));

import { CreateBooksLedgerCore1765267200000 } from './1765267200000-CreateBooksLedgerCore';
import { BooksLedgerParity1765353600000 } from './1765353600000-BooksLedgerParity';

/** Every Books migration in order; used by the CLI data source and the integration tests. */
export const BOOKS_MIGRATIONS = [
  CreateBooksLedgerCore1765267200000,
  BooksLedgerParity1765353600000,
];

import { CreateBooksLedgerCore1765267200000 } from './1765267200000-CreateBooksLedgerCore';
import { BooksLedgerParity1765353600000 } from './1765353600000-BooksLedgerParity';
import { BooksTaxEngine1765526400000 } from './1765526400000-BooksTaxEngine';
import { BooksContactsItems1765612800000 } from './1765612800000-BooksContactsItems';

/** Every Books migration in order; used by the CLI data source and the integration tests. */
export const BOOKS_MIGRATIONS = [
  CreateBooksLedgerCore1765267200000,
  BooksLedgerParity1765353600000,
  BooksTaxEngine1765526400000,
  BooksContactsItems1765612800000,
];

import { CreateBooksLedgerCore1765267200000 } from './1765267200000-CreateBooksLedgerCore';
import { BooksLedgerParity1765353600000 } from './1765353600000-BooksLedgerParity';
import { BooksTaxEngine1765526400000 } from './1765526400000-BooksTaxEngine';
import { BooksContactsItems1765612800000 } from './1765612800000-BooksContactsItems';
import { BooksInvoices1765699200000 } from './1765699200000-BooksInvoices';
import { BooksReceivables1765785600000 } from './1765785600000-BooksReceivables';
import { BooksSalesDocuments1765872000000 } from './1765872000000-BooksSalesDocuments';
import { BooksMessaging1765958400000 } from './1765958400000-BooksMessaging';
import { BooksPurchases1766044800000 } from './1766044800000-BooksPurchases';
import { BooksBanking1766131200000 } from './1766131200000-BooksBanking';
import { BooksGstCompliance1766217600000 } from './1766217600000-BooksGstCompliance';
import { BooksAutomationClose1766304000000 } from './1766304000000-BooksAutomationClose';
import { BooksReports1766390400000 } from './1766390400000-BooksReports';
import { BooksAudit1766476800000 } from './1766476800000-BooksAudit';
import { BooksPerformance1766563200000 } from './1766563200000-BooksPerformance';

/** Every Books migration in order; used by the CLI data source and the integration tests. */
export const BOOKS_MIGRATIONS = [
  CreateBooksLedgerCore1765267200000,
  BooksLedgerParity1765353600000,
  BooksTaxEngine1765526400000,
  BooksContactsItems1765612800000,
  BooksInvoices1765699200000,
  BooksReceivables1765785600000,
  BooksSalesDocuments1765872000000,
  BooksMessaging1765958400000,
  BooksPurchases1766044800000,
  BooksBanking1766131200000,
  BooksGstCompliance1766217600000,
  BooksAutomationClose1766304000000,
  BooksReports1766390400000,
  BooksAudit1766476800000,
  BooksPerformance1766563200000,
];

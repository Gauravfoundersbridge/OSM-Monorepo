/**
 * A row from a raw `dataSource.query(...)`: column names as written in the SQL, values as the
 * pg driver returns them (bigint as string, date as Date). Read fields explicitly and convert
 * (`Number(row.amount_paise)`); typed entities are preferred wherever TypeORM can load them.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SqlRow = Record<string, any>;

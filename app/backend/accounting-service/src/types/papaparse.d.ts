/** The parts of papaparse 5 (MIT, no dependencies) that Books uses. */
declare module 'papaparse' {
  export interface ParseError {
    type: string;
    code: string;
    message: string;
    row?: number;
  }
  export interface ParseResult<T> {
    data: T[];
    errors: ParseError[];
    meta: { fields?: string[] };
  }
  export interface ParseConfig {
    header?: boolean;
    skipEmptyLines?: boolean | 'greedy';
    transformHeader?: (header: string) => string;
  }
  export function parse<T>(input: string, config?: ParseConfig): ParseResult<T>;
}

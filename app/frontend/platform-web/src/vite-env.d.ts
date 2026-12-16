/// <reference types="vite/client" />
interface Window {
  __ENV__?: {
    API_BASE_URL?: string;
    ACCOUNTING_API_BASE_URL?: string;
    AUTH_BASE_URL?: string;
    ORGANISATION_ID?: string;
    WAREHOUSE_API_BASE_URL?: string;
    /** JSON array of brands for the header switcher: [{"id":"<org uuid>","name":"Brand"}]. */
    BRANDS?: string | { id: string; name: string }[] | null;
    /** "true" shows marked sample rows on screens whose backend is not built yet. */
    SAMPLE_DATA?: string;
  };
}

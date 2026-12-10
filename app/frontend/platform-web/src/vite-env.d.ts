/// <reference types="vite/client" />
interface Window {
  __ENV__?: {
    API_BASE_URL?: string;
    AUTH_BASE_URL?: string;
    ORGANISATION_ID?: string;
    /** "true" shows marked sample rows on screens whose backend is not built yet. */
    SAMPLE_DATA?: string;
  };
}

/// <reference types="vite/client" />
interface Window {
  __ENV__?: {
    API_BASE_URL?: string;
    ACCOUNTING_API_BASE_URL?: string;
    AUTH_BASE_URL?: string;
    ORGANISATION_ID?: string;
  };
}

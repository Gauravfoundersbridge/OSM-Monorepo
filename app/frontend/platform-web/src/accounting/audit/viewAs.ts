import { accountingClient } from '../../api/client';

/**
 * Trying auditor access before platform login exists (B-14): the accounting screens can
 * send the auditor's email and role in the `x-user-id` and `x-user-role` headers, which
 * accounting-service honours only with AUTH_DISABLED (local development). With login on,
 * the role comes from the token and this does nothing.
 */
const KEY = 'books.viewAsAuditor';

export function viewAsAuditor(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setViewAsAuditor(email: string | null): void {
  try {
    if (email) localStorage.setItem(KEY, email);
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: nothing to remember.
  }
}

let installed = false;
export function installViewAs(): void {
  if (installed) return;
  installed = true;
  accountingClient.interceptors.request.use((config) => {
    const email = viewAsAuditor();
    if (email) {
      config.headers['x-user-id'] = email;
      config.headers['x-user-role'] = 'auditor';
    }
    return config;
  });
}

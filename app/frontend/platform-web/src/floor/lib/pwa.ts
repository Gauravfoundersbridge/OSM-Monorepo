/**
 * PWA plumbing for the floor app (P6-FL-01), written without Workbox (D-07): a hand-written
 * service worker (`public/floor-sw.js`) caches the app shell so `/floor` opens offline, and the
 * install prompt is kept for the Settings "Install app" button.
 */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPrompt | null = null;
const listeners = new Set<() => void>();

export function canInstall(): boolean {
  return deferred !== null;
}

export function onInstallChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function install(): Promise<boolean> {
  if (!deferred) return false;
  const prompt = deferred;
  deferred = null;
  await prompt.prompt();
  listeners.forEach((l) => l());
  return (await prompt.userChoice).outcome === 'accepted';
}

let started = false;

/** Called once when /floor mounts: manifest link, install prompt, service worker. */
export function startPwa(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  if (!document.querySelector('link[rel="manifest"]')) {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = '/floor.webmanifest';
    document.head.appendChild(link);
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPrompt;
    listeners.forEach((l) => l());
  });

  // Dev servers rebuild modules on the fly; caching them would serve stale code.
  if (import.meta.env.PROD && 'serviceWorker' in navigator)
    navigator.serviceWorker.register('/floor-sw.js', { scope: '/floor' }).catch(() => {
      /* no offline shell on this browser; the app still runs online */
    });
}

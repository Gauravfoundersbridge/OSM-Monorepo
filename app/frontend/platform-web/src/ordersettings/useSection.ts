import { useEffect, useState } from 'react';
import { errorMessages, isConflict } from '../orders/api';
import { getPhase9Section, savePhase9Section } from './api';
import { Phase9Sections } from './types';

/** Load + save one Phase 9 settings section with If-Match (same pattern as the returns pages). */
export function useSection<S extends keyof Phase9Sections>(section: S, savedMessage: string) {
  const [form, setForm] = useState<Phase9Sections[S] | null>(null);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [errors, setErrors] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getPhase9Section(section)
      .then(({ settings, version: v }) => {
        setForm(settings);
        setVersion(v);
      })
      .catch((error: unknown) => setErrors(errorMessages(error)));
  }, [section]);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
  }, [message]);

  async function save(changes: Partial<Phase9Sections[S]>) {
    setBusy(true);
    setErrors([]);
    setMessage(null);
    try {
      const saved = await savePhase9Section(section, version, changes);
      setForm(saved.settings);
      setVersion(saved.version);
      setMessage(savedMessage);
    } catch (error) {
      setErrors(
        isConflict(error)
          ? ['Someone else changed these settings. Reload the page and try again.']
          : errorMessages(error),
      );
    } finally {
      setBusy(false);
    }
  }

  const set = <K extends keyof Phase9Sections[S]>(key: K, value: Phase9Sections[S][K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));

  return { form, setForm, set, errors, setErrors, message, setMessage, busy, save };
}

import { useEffect, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { Badge, ErrorList, Loading, PageHeader } from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { useEntity } from '../../entityContext';
import { TEMPLATE_LABELS } from '../documentLabels';
import { listMessageTemplates, resetMessageTemplate, saveMessageTemplate } from '../documentsApi';
import { MessageTemplateView, TemplateKey } from '../documentTypes';

/** Wording of the emails and WhatsApp messages, per document type, with {{fields}}. */
export function MessageTemplatesPage(): JSX.Element {
  const { entity } = useEntity();
  const list = useAsync(() => listMessageTemplates(entity.id), entity.id);
  const [key, setKey] = useState<TemplateKey>('invoice');
  const current = list.data?.find((t) => t.key === key) ?? null;
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!current) return;
    setSubject(current.subject);
    setBody(current.body);
  }, [current]);

  const dirty = Boolean(current && (subject !== current.subject || body !== current.body));

  async function act(work: () => Promise<MessageTemplateView>, message: string) {
    setErrors([]);
    setSaved('');
    setBusy(true);
    try {
      const view = await work();
      list.setData((list.data ?? []).map((t) => (t.key === view.key ? view : t)));
      setSaved(message);
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Message templates"
        subtitle="The email and WhatsApp wording Books starts from when you send a document."
      />
      <ErrorList errors={list.errors} />
      {list.loading && !list.data && <Loading />}
      {list.data && current && (
        <div className="grid templates">
          <nav className="card flush" aria-label="Templates">
            <ul className="plain pick-list">
              {list.data.map((t) => (
                <li key={t.key}>
                  <button
                    type="button"
                    className={t.key === key ? 'link active' : 'link'}
                    aria-current={t.key === key}
                    onClick={() => {
                      setKey(t.key);
                      setErrors([]);
                      setSaved('');
                    }}
                  >
                    {TEMPLATE_LABELS[t.key]}
                  </button>{' '}
                  {!t.isDefault && <Badge tone="info">Edited</Badge>}
                </li>
              ))}
            </ul>
          </nav>
          <section className="card">
            <h2>{TEMPLATE_LABELS[key]}</h2>
            <ErrorList errors={errors} />
            {saved && (
              <p className="notice" role="status">
                {saved}
              </p>
            )}
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                void act(
                  () => saveMessageTemplate(entity.id, key, subject, body),
                  'Template saved.',
                );
              }}
            >
              <label>
                Subject (email)*
                <input
                  required
                  maxLength={300}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
              </label>
              <label>
                Message*
                <textarea
                  required
                  rows={12}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </label>
              <p className="muted small">
                Fields you can use:{' '}
                {(current.fields ?? []).map((f) => (
                  <code key={f}>{`{{${f}}}`} </code>
                ))}
              </p>
              <div className="ui-actions">
                <button
                  type="button"
                  disabled={busy || current.isDefault}
                  onClick={() =>
                    act(() => resetMessageTemplate(entity.id, key), 'Back to the default wording.')
                  }
                >
                  Reset to default
                </button>
                <button type="submit" className="primary" disabled={busy || !dirty}>
                  Save
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}

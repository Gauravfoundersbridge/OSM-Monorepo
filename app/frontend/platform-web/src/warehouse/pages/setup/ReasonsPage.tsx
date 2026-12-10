import { FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  useQcChecklistsQuery,
  useReasonCodesQuery,
  useSaveQcChecklistMutation,
  useSaveReasonCodeMutation,
} from '../../api/warehouseApi';
import type { QcChecklist, QcStep, ReasonCode, ReasonKind } from '../../api/types';
import {
  Checkbox,
  Column,
  DataTable,
  Drawer,
  ErrorState,
  PageHeader,
  PermissionGate,
  Select,
  StatusBadge,
  Tabs,
  TextInput,
  humanise,
  usePermission,
  useToast,
} from '../../components';
import { options } from '../page-utils';
import { REASON_KINDS } from './setup-utils';

type Tab = 'reasons' | 'qc';

/** Reason codes and QC checklists (task.md P2-FE-06, spec §5.5). */
export function ReasonsPage(): JSX.Element {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'qc' ? 'qc' : 'reasons';
  return (
    <>
      <PageHeader
        title="Reason codes & QC checklists"
        subtitle="Every adjustment, block, hold and override needs a reason; QC follows the checklist for the item class."
        crumbs={[{ label: 'Setup', to: '/warehouse/setup' }, { label: 'Reasons' }]}
      />
      <Tabs
        label="Reference data"
        tabs={[
          { value: 'reasons', label: 'Reason codes' },
          { value: 'qc', label: 'QC checklists' },
        ]}
        value={tab}
        onChange={(t) => setParams(t === 'qc' ? { tab: 'qc' } : {}, { replace: true })}
      />
      {tab === 'reasons' ? <ReasonCodes /> : <QcChecklists />}
    </>
  );
}

interface ReasonForm {
  kind: string;
  code: string;
  label: string;
  requiresPhoto: boolean;
  requiresApproval: boolean;
  isActive: boolean;
}

function ReasonCodes(): JSX.Element {
  const toast = useToast();
  const canManage = usePermission('wms.setup.manage');
  const [kind, setKind] = useState<ReasonKind | ''>('');
  const { data, isLoading, error, refetch } = useReasonCodesQuery(kind || undefined);
  const [save, saveState] = useSaveReasonCodeMutation();
  const [editing, setEditing] = useState<ReasonCode | 'new' | null>(null);
  const [form, setForm] = useState<ReasonForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const open = (r: ReasonCode | 'new'): void => {
    setErrors({});
    setEditing(r);
    setForm(
      r === 'new'
        ? {
            kind: kind || 'adjustment',
            code: '',
            label: '',
            requiresPhoto: false,
            requiresApproval: false,
            isActive: true,
          }
        : {
            kind: r.kind,
            code: r.code,
            label: r.label,
            requiresPhoto: r.requiresPhoto,
            requiresApproval: r.requiresApproval,
            isActive: r.isActive,
          },
    );
  };

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!form || !editing) return;
    const found: Record<string, string> = {};
    if (editing === 'new' && !/^[a-z0-9_]{1,40}$/.test(form.code))
      found.code = 'Lowercase letters, digits and underscores.';
    if (!form.label.trim()) found.label = 'Label is required.';
    setErrors(found);
    if (Object.keys(found).length) return;
    const common = {
      label: form.label.trim(),
      requiresPhoto: form.requiresPhoto,
      requiresApproval: form.requiresApproval,
    };
    const result = await save(
      editing === 'new'
        ? { data: { ...common, kind: form.kind, code: form.code } }
        : {
            id: editing.id,
            data: { ...common, isActive: form.isActive, version: editing.version },
          },
    );
    if ('error' in result) {
      const message = (result.error as { message: string }).message;
      if (message.startsWith('DUPLICATE_CODE'))
        setErrors({ code: 'That code already exists for this kind.' });
      toast(message, 'error');
      return;
    }
    toast('Reason code saved', 'success');
    setEditing(null);
  };

  const columns: Column<ReasonCode>[] = [
    { key: 'kind', header: 'Kind', render: (r) => humanise(r.kind) },
    { key: 'code', header: 'Code', render: (r) => <code>{r.code}</code> },
    { key: 'label', header: 'Label', render: (r) => r.label },
    { key: 'photo', header: 'Photo', render: (r) => (r.requiresPhoto ? 'Required' : '—') },
    { key: 'approval', header: 'Approval', render: (r) => (r.requiresApproval ? 'Required' : '—') },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <StatusBadge
          status={r.isActive ? 'active' : 'inactive'}
          tone={r.isActive ? 'green' : 'grey'}
        />
      ),
    },
    ...(canManage
      ? [
          {
            key: 'edit',
            header: '',
            render: (r: ReasonCode) => (
              <button type="button" className="wms-btn" onClick={() => open(r)}>
                Edit
              </button>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="wms-toolbar">
        <Select
          label="Kind"
          value={kind}
          placeholder="All kinds"
          options={options(REASON_KINDS)}
          onChange={(e) => setKind(e.target.value as ReasonKind | '')}
        />
        <span className="spacer" />
        <PermissionGate permission="wms.setup.manage">
          <button type="button" className="wms-btn primary" onClick={() => open('new')}>
            New reason code
          </button>
        </PermissionGate>
      </div>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(r) => r.id}
          loading={isLoading}
          emptyTitle="No reason codes"
        />
      )}
      <Drawer
        open={editing !== null}
        title={editing === 'new' ? 'New reason code' : `Edit ${form?.code ?? ''}`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button
              type="submit"
              form="reason-form"
              className="wms-btn primary"
              disabled={saveState.isLoading}
            >
              Save
            </button>
          </>
        }
      >
        {form && (
          <form id="reason-form" onSubmit={submit} noValidate>
            <Select
              label="Kind"
              value={form.kind}
              disabled={editing !== 'new'}
              options={options(REASON_KINDS)}
              onChange={(e) => setForm({ ...form, kind: e.target.value })}
            />
            <TextInput
              label="Code"
              value={form.code}
              error={errors.code}
              disabled={editing !== 'new'}
              onChange={(e) => setForm({ ...form, code: e.target.value.toLowerCase() })}
            />
            <TextInput
              label="Label"
              value={form.label}
              error={errors.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
            />
            <Checkbox
              label="Photo required"
              checked={form.requiresPhoto}
              onChange={(e) => setForm({ ...form, requiresPhoto: e.target.checked })}
            />
            <Checkbox
              label="Approval required"
              checked={form.requiresApproval}
              onChange={(e) => setForm({ ...form, requiresApproval: e.target.checked })}
            />
            {editing !== 'new' && (
              <Checkbox
                label="Active"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
            )}
          </form>
        )}
      </Drawer>
    </>
  );
}

interface QcForm {
  itemClass: string;
  name: string;
  steps: QcStep[];
  isActive: boolean;
}

const BLANK_STEP: QcStep = { step: '', type: 'pass_fail', photoRequired: false };

function QcChecklists(): JSX.Element {
  const toast = useToast();
  const canManage = usePermission('wms.setup.manage');
  const { data, isLoading, error, refetch } = useQcChecklistsQuery();
  const [save, saveState] = useSaveQcChecklistMutation();
  const [editing, setEditing] = useState<QcChecklist | 'new' | null>(null);
  const [form, setForm] = useState<QcForm | null>(null);
  const [problem, setProblem] = useState('');

  const open = (c: QcChecklist | 'new'): void => {
    setProblem('');
    setEditing(c);
    setForm(
      c === 'new'
        ? { itemClass: '', name: '', steps: [{ ...BLANK_STEP }], isActive: true }
        : {
            itemClass: c.itemClass,
            name: c.name,
            steps: c.steps.map((s) => ({ ...s })),
            isActive: c.isActive,
          },
    );
  };

  const setStep = (i: number, patch: Partial<QcStep>): void =>
    setForm((f) =>
      f ? { ...f, steps: f.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) } : f,
    );

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!form || !editing) return;
    if (!form.itemClass.trim() || !form.name.trim())
      return setProblem('Item class and name are required.');
    if (!form.steps.length || form.steps.some((s) => !s.step.trim()))
      return setProblem('Every step needs a description.');
    setProblem('');
    const steps = form.steps.map((s) => ({
      step: s.step.trim(),
      type: s.type,
      photoRequired: Boolean(s.photoRequired),
      ...(s.type === 'measure' && s.min !== undefined && !Number.isNaN(s.min)
        ? { min: s.min }
        : {}),
      ...(s.type === 'measure' && s.max !== undefined && !Number.isNaN(s.max)
        ? { max: s.max }
        : {}),
    }));
    const result = await save(
      editing === 'new'
        ? { data: { itemClass: form.itemClass.trim(), name: form.name.trim(), steps } }
        : {
            id: editing.id,
            data: {
              name: form.name.trim(),
              steps,
              isActive: form.isActive,
              version: editing.version,
            },
          },
    );
    if ('error' in result) {
      toast((result.error as { message: string }).message, 'error');
      return;
    }
    toast('Checklist saved', 'success');
    setEditing(null);
  };

  const columns: Column<QcChecklist>[] = [
    { key: 'class', header: 'Item class', render: (c) => humanise(c.itemClass) },
    { key: 'name', header: 'Name', render: (c) => c.name },
    { key: 'steps', header: 'Steps', numeric: true, render: (c) => c.steps.length },
    {
      key: 'photo',
      header: 'Photo steps',
      numeric: true,
      render: (c) => c.steps.filter((s) => s.photoRequired).length,
    },
    {
      key: 'status',
      header: 'Status',
      render: (c) => (
        <StatusBadge
          status={c.isActive ? 'active' : 'inactive'}
          tone={c.isActive ? 'green' : 'grey'}
        />
      ),
    },
    ...(canManage
      ? [
          {
            key: 'edit',
            header: '',
            render: (c: QcChecklist) => (
              <button type="button" className="wms-btn" onClick={() => open(c)}>
                Edit
              </button>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="wms-toolbar">
        <span className="wms-muted">
          QC runs at receiving when the warehouse's QC policy asks for it (P5).
        </span>
        <span className="spacer" />
        <PermissionGate permission="wms.setup.manage">
          <button type="button" className="wms-btn primary" onClick={() => open('new')}>
            New checklist
          </button>
        </PermissionGate>
      </div>
      {error ? (
        <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />
      ) : (
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(c) => c.id}
          loading={isLoading}
          emptyTitle="No QC checklists"
          renderExpanded={(c) => (
            <ol>
              {c.steps.map((s, i) => (
                <li key={i}>
                  {s.step}{' '}
                  <span className="wms-muted">
                    ({humanise(s.type)}
                    {s.type === 'measure' ? ` ${s.min ?? '…'}–${s.max ?? '…'}` : ''}
                    {s.photoRequired ? ', photo' : ''})
                  </span>
                </li>
              ))}
            </ol>
          )}
        />
      )}
      <Drawer
        open={editing !== null}
        title={editing === 'new' ? 'New QC checklist' : `Edit ${form?.name ?? ''}`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button type="button" className="wms-btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
            <button
              type="submit"
              form="qc-form"
              className="wms-btn primary"
              disabled={saveState.isLoading}
            >
              Save
            </button>
          </>
        }
      >
        {form && (
          <form id="qc-form" onSubmit={submit} noValidate>
            <TextInput
              label="Item class"
              value={form.itemClass}
              disabled={editing !== 'new'}
              onChange={(e) => setForm({ ...form, itemClass: e.target.value })}
            />
            <TextInput
              label="Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <fieldset className="wms-fieldset">
              <legend>Steps</legend>
              {form.steps.map((s, i) => (
                <div key={i} className="wms-step-row">
                  <TextInput
                    label={`Step ${i + 1}`}
                    value={s.step}
                    onChange={(e) => setStep(i, { step: e.target.value })}
                  />
                  <Select
                    label="Type"
                    value={s.type}
                    options={options(['pass_fail', 'measure'])}
                    onChange={(e) => setStep(i, { type: e.target.value as QcStep['type'] })}
                  />
                  {s.type === 'measure' && (
                    <>
                      <TextInput
                        label="Min"
                        inputMode="decimal"
                        value={s.min ?? ''}
                        onChange={(e) =>
                          setStep(i, {
                            min: e.target.value === '' ? undefined : Number(e.target.value),
                          })
                        }
                      />
                      <TextInput
                        label="Max"
                        inputMode="decimal"
                        value={s.max ?? ''}
                        onChange={(e) =>
                          setStep(i, {
                            max: e.target.value === '' ? undefined : Number(e.target.value),
                          })
                        }
                      />
                    </>
                  )}
                  <Checkbox
                    label="Photo"
                    checked={Boolean(s.photoRequired)}
                    onChange={(e) => setStep(i, { photoRequired: e.target.checked })}
                  />
                  <button
                    type="button"
                    className="wms-btn"
                    aria-label={`Remove step ${i + 1}`}
                    disabled={form.steps.length === 1}
                    onClick={() =>
                      setForm({ ...form, steps: form.steps.filter((_, j) => j !== i) })
                    }
                  >
                    ✕
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="wms-btn"
                onClick={() => setForm({ ...form, steps: [...form.steps, { ...BLANK_STEP }] })}
              >
                Add step
              </button>
            </fieldset>
            {editing !== 'new' && (
              <Checkbox
                label="Active"
                checked={form.isActive}
                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
              />
            )}
            {problem && (
              <p className="wms-field-error" role="alert">
                {problem}
              </p>
            )}
          </form>
        )}
      </Drawer>
    </>
  );
}

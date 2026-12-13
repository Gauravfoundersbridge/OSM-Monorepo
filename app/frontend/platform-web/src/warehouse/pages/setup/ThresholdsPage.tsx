import { FormEvent, useEffect, useState } from 'react';
import { useThresholdsQuery, useUpdateThresholdsMutation } from '../../api/warehouseApi';
import type { WarehouseProfile } from '../../api/types';
import {
  Checkbox,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  TextInput,
  usePermission,
  useToast,
} from '../../components';
import { RequireLocation } from '../RequireLocation';
import { paiseToRupees, rupeesToPaise, ThresholdForm, validateThresholds } from './setup-utils';

const QC_POLICIES = [
  { value: 'none', label: 'No QC' },
  { value: 'by_item_class', label: 'By item class (checklist exists)' },
  { value: 'all', label: 'QC every receipt' },
];

/** Per-warehouse thresholds (task.md P2-FE-06, spec §5.5). */
export function ThresholdsPage(): JSX.Element {
  return (
    <>
      <PageHeader
        title="Thresholds"
        subtitle="Rules for the selected warehouse: QC, pack checks, approval limits, count tolerance, reservations and FEFO."
        crumbs={[{ label: 'Setup', to: '/warehouse/setup' }, { label: 'Thresholds' }]}
      />
      <RequireLocation>
        {(locationId) => <ThresholdsForm key={locationId} locationId={locationId} />}
      </RequireLocation>
    </>
  );
}

function ThresholdsForm({ locationId }: { locationId: string }): JSX.Element {
  const toast = useToast();
  const canManage = usePermission('wms.setup.manage');
  const { data, error, refetch } = useThresholdsQuery(locationId);
  const [update, updateState] = useUpdateThresholdsMutation();
  const [form, setForm] = useState<ThresholdForm | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!data) return;
    setForm({
      qcPolicy: data.qcPolicy,
      weightTolerancePct: String(data.weightTolerancePct),
      photoRequired: data.photoRequired,
      manualQtyThreshold: String(data.manualQtyThreshold),
      adjustmentApprovalRupees: paiseToRupees(data.adjustmentApprovalPaise),
      adjustmentOwnerApprovalRupees: paiseToRupees(data.adjustmentOwnerApprovalPaise),
      countVariancePct: String(data.countVariancePct),
      reservationExpiryHours: String(data.reservationExpiryHours),
      strictFefo: data.strictFefo,
      receiptExcessTolerancePct: String(data.receiptExcessTolerancePct ?? '5'),
      putawayAgeingHours: String(data.putawayAgeingHours ?? 24),
    });
  }, [data]);

  if (error) return <ErrorState message={error.message ?? 'Request failed'} onRetry={refetch} />;
  if (!data || !form) return <Skeleton lines={8} />;

  const text = (key: keyof ThresholdForm) => ({
    value: form[key] as string,
    error: errors[key],
    disabled: !canManage,
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  });

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const found = validateThresholds(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    const result = await update({
      locationId,
      data: {
        version: data.version,
        qcPolicy: form.qcPolicy as WarehouseProfile['qcPolicy'],
        weightTolerancePct: form.weightTolerancePct,
        photoRequired: form.photoRequired,
        manualQtyThreshold: Number(form.manualQtyThreshold),
        adjustmentApprovalPaise: rupeesToPaise(form.adjustmentApprovalRupees),
        adjustmentOwnerApprovalPaise: rupeesToPaise(form.adjustmentOwnerApprovalRupees),
        countVariancePct: form.countVariancePct,
        reservationExpiryHours: Number(form.reservationExpiryHours),
        strictFefo: form.strictFefo,
        receiptExcessTolerancePct: form.receiptExcessTolerancePct,
        putawayAgeingHours: Number(form.putawayAgeingHours),
      },
    });
    if ('error' in result) {
      toast((result.error as { message: string }).message, 'error');
      return;
    }
    toast('Thresholds saved', 'success');
  };

  return (
    <form className="wms-card" onSubmit={submit} noValidate>
      <h2>Receiving & QC</h2>
      <div className="wms-form-grid">
        <Select
          label="QC policy"
          value={form.qcPolicy}
          disabled={!canManage}
          options={QC_POLICIES}
          onChange={(e) => setForm({ ...form, qcPolicy: e.target.value })}
        />
        <TextInput
          label="Manual quantity entry above"
          hint="Units; larger receipts must be scanned unit by unit or by case."
          inputMode="numeric"
          {...text('manualQtyThreshold')}
        />
        <TextInput
          label="Excess tolerance (%)"
          hint="Receiving more than this above the PO needs Manager approval."
          inputMode="decimal"
          {...text('receiptExcessTolerancePct')}
        />
        <TextInput
          label="Put-away ageing alert (hours)"
          hint="Received stock not put away within this time shows on the dashboard."
          inputMode="numeric"
          {...text('putawayAgeingHours')}
        />
      </div>
      <h2>Packing</h2>
      <div className="wms-form-grid">
        <TextInput
          label="Pack weight tolerance (%)"
          inputMode="decimal"
          {...text('weightTolerancePct')}
        />
        <Checkbox
          label="Photo of every packed shipment"
          checked={form.photoRequired}
          disabled={!canManage}
          onChange={(e) => setForm({ ...form, photoRequired: e.target.checked })}
        />
      </div>
      <h2>Adjustments & counts</h2>
      <div className="wms-form-grid">
        <TextInput
          label="Manager approval above (₹)"
          inputMode="decimal"
          {...text('adjustmentApprovalRupees')}
        />
        <TextInput
          label="Owner approval above (₹)"
          inputMode="decimal"
          {...text('adjustmentOwnerApprovalRupees')}
        />
        <TextInput
          label="Count variance tolerance (%)"
          inputMode="decimal"
          {...text('countVariancePct')}
        />
      </div>
      <h2>Reservations & picking</h2>
      <div className="wms-form-grid">
        <TextInput
          label="Reservation expiry (hours)"
          inputMode="numeric"
          {...text('reservationExpiryHours')}
        />
        <Checkbox
          label="Strict FEFO (no picking a later-expiring batch)"
          checked={form.strictFefo}
          disabled={!canManage}
          onChange={(e) => setForm({ ...form, strictFefo: e.target.checked })}
        />
      </div>
      {canManage && (
        <div className="wms-form-actions">
          <button type="submit" className="wms-btn primary" disabled={updateState.isLoading}>
            {updateState.isLoading ? 'Saving…' : 'Save thresholds'}
          </button>
        </div>
      )}
    </form>
  );
}

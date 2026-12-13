import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  useCategoriesQuery,
  useCreateSkuMutation,
  useSkuQuery,
  useUpdateSkuMutation,
} from '../../api/warehouseApi';
import type { SkuBarcodeKind } from '../../api/types';
import {
  Checkbox,
  ErrorState,
  NumberInput,
  PageHeader,
  Select,
  Skeleton,
  TextInput,
  useToast,
} from '../../components';
import { usePermission } from '../../components/permissions';
import { ITEM_CLASSES, options } from '../page-utils';
import {
  BARCODE_KINDS,
  BarcodeRow,
  CATEGORY_LIST_ID,
  ComponentRow,
  EMPTY_SKU,
  SKU_UOMS,
  SkuForm,
  fromDetail,
  toSkuInput,
  validateSku,
} from './sku-form-utils';

/**
 * Create or edit a product (`/warehouse/catalogue/skus/new`, `/:id/edit`). Sections follow the
 * usual product-master flow: basics → units and size → price and tax → tracking → barcodes →
 * bundle. Addition beyond Spec 2 (SKU masters belong to Spec 0), pending founder sign-off.
 */
export function SkuFormPage(): JSX.Element {
  const { id } = useParams();
  const creating = !id;
  const navigate = useNavigate();
  const toast = useToast();
  const showCost = usePermission('wms.valuation.read');
  const existing = useSkuQuery(id ?? '', { skip: creating });
  const categories = useCategoriesQuery();
  const [create, createState] = useCreateSkuMutation();
  const [update, updateState] = useUpdateSkuMutation();
  const [form, setForm] = useState<SkuForm>(EMPTY_SKU);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (existing.data) setForm(fromDetail(existing.data));
  }, [existing.data]);

  const onHand = useMemo(
    () => (existing.data?.stock ?? []).reduce((sum, row) => sum + row.onHand, 0),
    [existing.data],
  );
  const trackingLocked = !creating && onHand > 0;

  const set = <K extends keyof SkuForm>(key: K, value: SkuForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const field = (key: keyof SkuForm) => ({
    value: form[key] as string,
    error: errors[key],
    onChange: (e: { target: { value: string } }) => set(key, e.target.value as never),
  });
  const setBarcode = (i: number, patch: Partial<BarcodeRow>) =>
    set(
      'barcodes',
      form.barcodes.map((row, j) => (j === i ? { ...row, ...patch } : row)),
    );
  const setComponent = (i: number, patch: Partial<ComponentRow>) =>
    set(
      'components',
      form.components.map((row, j) => (j === i ? { ...row, ...patch } : row)),
    );

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const found = validateSku(form, creating);
    setErrors(found);
    if (Object.keys(found).length) {
      toast('Please fix the highlighted fields', 'error');
      return;
    }
    const body = toSkuInput(form, creating, showCost);
    const result = creating
      ? await create(body)
      : await update({ id: id!, data: { ...body, version: existing.data!.version } });
    if ('error' in result) {
      const message = (result.error as { message: string }).message;
      if (message.startsWith('DUPLICATE_CODE'))
        setErrors(
          creating && message.includes(form.code)
            ? { code: 'That SKU code or one of its barcodes is already used.' }
            : { barcodes: 'One of these barcodes is already used by another SKU.' },
        );
      toast(message, 'error');
      return;
    }
    toast(creating ? `SKU ${form.code} created` : `SKU ${form.code} saved`, 'success');
    navigate(`/warehouse/catalogue/skus/${result.data.id}`);
  };

  if (!creating && existing.error)
    return (
      <ErrorState message={existing.error.message ?? 'Request failed'} onRetry={existing.refetch} />
    );
  if (!creating && !existing.data) return <Skeleton lines={8} />;
  const saving = createState.isLoading || updateState.isLoading;
  const backTo = creating ? '/warehouse/catalogue/skus' : `/warehouse/catalogue/skus/${id}`;

  return (
    <>
      <PageHeader
        title={creating ? 'New SKU' : `Edit ${form.code}`}
        subtitle={
          creating
            ? 'Add a product to the warehouse catalogue. Fields marked * are required.'
            : 'The SKU code cannot change; it is printed on labels and documents.'
        }
        crumbs={[
          { label: 'Catalogue', to: '/warehouse/catalogue/skus' },
          { label: 'SKUs', to: '/warehouse/catalogue/skus' },
          { label: creating ? 'New' : form.code },
        ]}
      />
      <form onSubmit={submit} noValidate aria-label={creating ? 'New SKU' : 'Edit SKU'}>
        <section className="wms-card">
          <h2>Basic details</h2>
          <div className="wms-form-grid">
            <TextInput
              label="SKU code *"
              {...field('code')}
              onChange={(e) => set('code', e.target.value.toUpperCase())}
              disabled={!creating}
              hint="Capital letters, digits and dashes, e.g. SER-100."
            />
            <TextInput label="Product name *" {...field('name')} />
            <TextInput
              label="Category *"
              {...field('category')}
              list={CATEGORY_LIST_ID}
              hint="Pick an existing category or type a new one."
            />
            <TextInput label="Sub-category" {...field('subCategory')} />
            <TextInput label="Brand" {...field('brand')} />
            <Select label="Item class" {...field('itemClass')} options={options(ITEM_CLASSES)} />
            {!creating && (
              <Select
                label="Status"
                {...field('status')}
                options={options(['active', 'inactive'])}
              />
            )}
          </div>
          <datalist id={CATEGORY_LIST_ID}>
            {(categories.data ?? []).map((c) => (
              <option key={c.category} value={c.category} />
            ))}
          </datalist>
        </section>

        <section className="wms-card">
          <h2>Units and dimensions</h2>
          <div className="wms-form-grid">
            <Select label="Unit of measure" {...field('uom')} options={options(SKU_UOMS)} />
            <NumberInput label="Weight (g)" min={1} {...field('weightG')} />
            <NumberInput label="Length (mm)" min={1} {...field('lengthMm')} />
            <NumberInput label="Width (mm)" min={1} {...field('widthMm')} />
            <NumberInput label="Height (mm)" min={1} {...field('heightMm')} />
          </div>
          <p className="wms-muted">
            Weight and size drive bin capacity, put-away suggestions and pack weight checks.
          </p>
        </section>

        <section className="wms-card">
          <h2>Pricing and tax</h2>
          <div className="wms-form-grid">
            <TextInput label="MRP (₹)" inputMode="decimal" {...field('mrp')} />
            {showCost && (
              <TextInput
                label="Standard cost (₹)"
                inputMode="decimal"
                {...field('standardCost')}
                hint="Visible only to users with valuation access."
              />
            )}
            <TextInput label="HSN code" inputMode="numeric" {...field('hsnCode')} />
            <TextInput label="Image URL" {...field('imageUrl')} />
          </div>
        </section>

        <section className="wms-card">
          <h2>Inventory tracking</h2>
          {trackingLocked && (
            <p className="wms-muted">
              Tracking can only change while this SKU has no stock ({onHand} on hand).
            </p>
          )}
          <Checkbox
            label="Batch tracked (batch number required on every receipt)"
            checked={form.isBatchTracked || form.isExpiryTracked}
            disabled={trackingLocked || form.isExpiryTracked}
            onChange={(e) => set('isBatchTracked', e.target.checked)}
          />
          <Checkbox
            label="Expiry tracked (expiry date required; picks earliest expiry first)"
            checked={form.isExpiryTracked}
            disabled={trackingLocked}
            onChange={(e) => set('isExpiryTracked', e.target.checked)}
          />
          <Checkbox
            label="Capture serial numbers on receipt and pack"
            checked={form.isSerialCaptured}
            disabled={trackingLocked}
            onChange={(e) => set('isSerialCaptured', e.target.checked)}
          />
          <div className="wms-form-grid">
            <NumberInput
              label="Minimum shelf life at receipt (days)"
              min={0}
              {...field('minShelfLifeDays')}
            />
            <Select
              label="ABC class"
              {...field('abcClass')}
              placeholder="Not set"
              options={['A', 'B', 'C'].map((v) => ({ value: v, label: v }))}
            />
          </div>
        </section>

        <section className="wms-card">
          <h2>Barcodes</h2>
          {errors.barcodes && <p className="wms-field-error">{errors.barcodes}</p>}
          {form.barcodes.length === 0 && (
            <p className="wms-muted">No barcodes yet. Add the unit barcode the floor will scan.</p>
          )}
          {form.barcodes.map((row, i) => (
            <div
              className="wms-form-grid four"
              key={i}
              role="group"
              aria-label={`Barcode ${i + 1}`}
            >
              <TextInput
                label="Barcode"
                value={row.barcode}
                error={errors[`barcode-${i}`]}
                onChange={(e) => setBarcode(i, { barcode: e.target.value })}
              />
              <Select
                label="Type"
                value={row.kind}
                options={options(BARCODE_KINDS)}
                onChange={(e) => setBarcode(i, { kind: e.target.value as SkuBarcodeKind })}
              />
              <NumberInput
                label="Units per scan"
                min={1}
                value={row.qtyPer}
                error={errors[`qtyPer-${i}`]}
                onChange={(e) => setBarcode(i, { qtyPer: e.target.value })}
              />
              <div className="wms-field">
                <span aria-hidden="true">&nbsp;</span>
                <button
                  type="button"
                  className="wms-btn"
                  onClick={() =>
                    set(
                      'barcodes',
                      form.barcodes.filter((_, j) => j !== i),
                    )
                  }
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
          <button
            type="button"
            className="wms-btn"
            onClick={() =>
              set('barcodes', [
                ...form.barcodes,
                { barcode: '', kind: form.barcodes.length ? 'case' : 'unit', qtyPer: '1' },
              ])
            }
          >
            + Add barcode
          </button>
        </section>

        {creating && (
          <section className="wms-card">
            <h2>Bundle components (optional)</h2>
            <p className="wms-muted">
              For a combo sold as one SKU: it is packed as these component SKUs. Components cannot
              change after creation.
            </p>
            {form.components.map((row, i) => (
              <div
                className="wms-form-grid four"
                key={i}
                role="group"
                aria-label={`Component ${i + 1}`}
              >
                <TextInput
                  label="Component SKU code"
                  value={row.componentCode}
                  error={errors[`component-${i}`]}
                  onChange={(e) => setComponent(i, { componentCode: e.target.value.toUpperCase() })}
                />
                <NumberInput
                  label="Quantity"
                  min={1}
                  value={row.qty}
                  error={errors[`componentQty-${i}`]}
                  onChange={(e) => setComponent(i, { qty: e.target.value })}
                />
                <div className="wms-field">
                  <span aria-hidden="true">&nbsp;</span>
                  <button
                    type="button"
                    className="wms-btn"
                    onClick={() =>
                      set(
                        'components',
                        form.components.filter((_, j) => j !== i),
                      )
                    }
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
            <button
              type="button"
              className="wms-btn"
              onClick={() =>
                set('components', [...form.components, { componentCode: '', qty: '1' }])
              }
            >
              + Add component
            </button>
          </section>
        )}

        <div className="wms-form-actions">
          <Link className="wms-btn" to={backTo}>
            Cancel
          </Link>
          <button type="submit" className="wms-btn primary" disabled={saving}>
            {saving ? 'Saving…' : creating ? 'Create SKU' : 'Save changes'}
          </button>
        </div>
      </form>
    </>
  );
}

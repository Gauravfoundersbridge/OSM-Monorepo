import { FormEvent, useState } from 'react';
import { errorMessages } from '../../../shared/errors';
import { formatInr } from '../../../shared/format';
import {
  Badge,
  EmptyState,
  ErrorList,
  Loading,
  Modal,
  PageHeader,
  Pager,
  Tabs,
} from '../../../shared/ui';
import { useAsync } from '../../../shared/useAsync';
import { AccountSelect } from '../../components/AccountSelect';
import { useEntity } from '../../entityContext';
import { listTaxRates } from '../../tax/taxApi';
import { useChart } from '../../useChart';
import { createItem, deleteItem, ItemFilters, listItems, updateItem } from '../contactsApi';
import { Item } from '../contactTypes';
import { itemFormFrom, ItemFormState, itemInput, UNITS } from '../itemForm';

const PAGE_SIZE = 50;
type View = 'all' | 'goods' | 'service' | 'inactive';

/** Items (Zoho "Items"): goods and services with HSN/SAC, tax, prices and accounts. */
export function ItemsPage(): JSX.Element {
  const { entity } = useEntity();
  const [view, setView] = useState<View>('all');
  const [filters, setFilters] = useState<ItemFilters>({ page: 1 });
  const query: ItemFilters = {
    ...filters,
    pageSize: PAGE_SIZE,
    itemType: view === 'goods' || view === 'service' ? view : undefined,
    isActive: view !== 'inactive',
  };
  const data = useAsync(() => listItems(entity.id, query), `${entity.id}|${JSON.stringify(query)}`);
  const [editing, setEditing] = useState<Item | 'new' | null>(null);
  const page = data.data;

  return (
    <>
      <PageHeader
        title="Items"
        subtitle="Goods and services you sell or buy. Their HSN/SAC, GST rate and price fill in on invoices and bills."
        actions={
          <button type="button" className="primary" onClick={() => setEditing('new')}>
            + New item
          </button>
        }
      />
      <Tabs
        items={[
          { value: 'all', label: 'Active' },
          { value: 'goods', label: 'Goods' },
          { value: 'service', label: 'Services' },
          { value: 'inactive', label: 'Inactive' },
        ]}
        value={view}
        onChange={(v) => {
          setView(v);
          setFilters((f) => ({ ...f, page: 1 }));
        }}
      />
      <div className="filters">
        <label>
          Search
          <input
            type="search"
            placeholder="Name, SKU or HSN/SAC"
            value={filters.search ?? ''}
            onChange={(e) => setFilters({ page: 1, search: e.target.value || undefined })}
          />
        </label>
      </div>
      <ErrorList errors={data.errors} />
      {data.loading && !page && <Loading />}
      {page && page.total === 0 && (
        <EmptyState title={filters.search ? 'No items match' : 'No items here yet'} />
      )}
      {page && page.total > 0 && (
        <>
          <section className="card flush">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>SKU</th>
                  <th>Type</th>
                  <th>HSN / SAC</th>
                  <th>Tax</th>
                  <th className="num">Selling price</th>
                  <th className="num">Cost price</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((i) => (
                  <tr key={i.id} className={i.isActive ? '' : 'inactive'}>
                    <td>
                      <button type="button" className="link" onClick={() => setEditing(i)}>
                        {i.name}
                      </button>
                      {i.unit && <span className="muted small"> · {i.unit}</span>}
                    </td>
                    <td className="small">{i.sku ?? ''}</td>
                    <td>{i.itemType === 'goods' ? 'Goods' : 'Service'}</td>
                    <td>{i.hsnSac ?? <Badge tone="warning">Missing</Badge>}</td>
                    <td>{i.taxCode ?? ''}</td>
                    <td className="num">
                      {i.isSellable && i.salesPricePaise !== null
                        ? formatInr(i.salesPricePaise)
                        : ''}
                    </td>
                    <td className="num">
                      {i.isPurchasable && i.purchasePricePaise !== null
                        ? formatInr(i.purchasePricePaise)
                        : ''}
                    </td>
                    <td>
                      {i.isActive ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <Pager
            page={page.page}
            pageSize={page.pageSize}
            total={page.total}
            onPage={(p) => setFilters((f) => ({ ...f, page: p }))}
          />
        </>
      )}
      {editing && (
        <ItemForm
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            data.reload();
          }}
        />
      )}
    </>
  );
}

function ItemForm({
  item,
  onClose,
  onSaved,
}: {
  item: Item | null;
  onClose: () => void;
  onSaved: () => void;
}): JSX.Element {
  const { entity } = useEntity();
  const chart = useChart(entity.id);
  const rates = useAsync(() => listTaxRates(entity.id), `${entity.id}|rates`);
  const [form, setForm] = useState<ItemFormState>(() => itemFormFrom(item));
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof ItemFormState>(key: K, value: ItemFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const accounts = chart.data?.accounts ?? [];
  const types = chart.data?.types ?? [];
  const groupOf = new Map(types.map((t) => [t.value, t.group]));
  const incomeAccounts = accounts.filter((a) => groupOf.get(a.accountType) === 'income');
  const purchaseAccounts = accounts.filter(
    (a) =>
      groupOf.get(a.accountType) === 'expense' ||
      ['stock', 'fixed_asset', 'intangible_asset', 'other_current_asset'].includes(a.accountType),
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const { input, problems } = itemInput(form);
    setErrors(problems);
    if (!input) return;
    setBusy(true);
    try {
      if (item) await updateItem(item.id, item.version, input);
      else await createItem(entity.id, { ...input, isActive: undefined });
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!item) return;
    setBusy(true);
    try {
      await deleteItem(item.id);
      onSaved();
    } catch (error) {
      setErrors(errorMessages(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={item ? `Edit ${item.name}` : 'New item'}
      onClose={onClose}
      wide
      footer={
        <>
          {item && (
            <button type="button" className="danger" disabled={busy} onClick={remove}>
              Delete
            </button>
          )}
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="item-form" className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <ErrorList errors={[...errors, ...chart.errors, ...rates.errors]} />
      <form id="item-form" onSubmit={submit}>
        <div className="choices">
          <label className="inline">
            <input
              type="radio"
              name="item-type"
              checked={form.itemType === 'goods'}
              onChange={() => set('itemType', 'goods')}
            />
            Goods
          </label>
          <label className="inline">
            <input
              type="radio"
              name="item-type"
              checked={form.itemType === 'service'}
              onChange={() => set('itemType', 'service')}
            />
            Service
          </label>
        </div>
        <div className="grid">
          <label>
            Name*
            <input value={form.name} onChange={(e) => set('name', e.target.value)} />
          </label>
          <label>
            SKU
            <input value={form.sku} onChange={(e) => set('sku', e.target.value)} />
          </label>
          <label>
            Unit
            <input
              list="item-units"
              value={form.unit}
              onChange={(e) => set('unit', e.target.value)}
            />
            <datalist id="item-units">
              {UNITS.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
          </label>
          <label>
            {form.itemType === 'goods' ? 'HSN code' : 'SAC code'}
            <input
              inputMode="numeric"
              maxLength={8}
              value={form.hsnSac}
              placeholder={form.itemType === 'goods' ? '33049910' : '996812'}
              onChange={(e) => set('hsnSac', e.target.value)}
            />
          </label>
          <label>
            GST rate
            <select value={form.taxCode} onChange={(e) => set('taxCode', e.target.value)}>
              <option value="">None</option>
              {(rates.data ?? []).map((r) => (
                <option key={r.id} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="grid two">
          <fieldset className="stack">
            <legend>
              <label className="inline">
                <input
                  type="checkbox"
                  checked={form.isSellable}
                  onChange={(e) => set('isSellable', e.target.checked)}
                />
                Sales information
              </label>
            </legend>
            <label>
              Selling price (₹)
              <input
                inputMode="decimal"
                disabled={!form.isSellable}
                value={form.salesPrice}
                onChange={(e) => set('salesPrice', e.target.value)}
              />
            </label>
            <label>
              Sales account
              <AccountSelect
                label="Sales account"
                accounts={incomeAccounts}
                types={types}
                value={form.salesAccountId}
                onChange={(id) => set('salesAccountId', id)}
              />
              <span className="muted small">Leave empty for Sales (4000).</span>
            </label>
            <label>
              Description on invoices
              <textarea
                rows={2}
                disabled={!form.isSellable}
                value={form.salesDescription}
                onChange={(e) => set('salesDescription', e.target.value)}
              />
            </label>
          </fieldset>
          <fieldset className="stack">
            <legend>
              <label className="inline">
                <input
                  type="checkbox"
                  checked={form.isPurchasable}
                  onChange={(e) => set('isPurchasable', e.target.checked)}
                />
                Purchase information
              </label>
            </legend>
            <label>
              Cost price (₹)
              <input
                inputMode="decimal"
                disabled={!form.isPurchasable}
                value={form.purchasePrice}
                onChange={(e) => set('purchasePrice', e.target.value)}
              />
            </label>
            <label>
              Purchase account
              <AccountSelect
                label="Purchase account"
                accounts={purchaseAccounts}
                types={types}
                value={form.purchaseAccountId}
                onChange={(id) => set('purchaseAccountId', id)}
              />
              <span className="muted small">Leave empty for Cost of goods sold (5000).</span>
            </label>
            <label>
              Description on bills
              <textarea
                rows={2}
                disabled={!form.isPurchasable}
                value={form.purchaseDescription}
                onChange={(e) => set('purchaseDescription', e.target.value)}
              />
            </label>
          </fieldset>
        </div>
        {item && (
          <label className="inline">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => set('isActive', e.target.checked)}
            />
            Active
          </label>
        )}
      </form>
    </Modal>
  );
}

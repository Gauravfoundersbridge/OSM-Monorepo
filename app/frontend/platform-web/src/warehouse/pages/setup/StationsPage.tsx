import { FormEvent, useState } from 'react';
import {
  useCreateDeviceMutation,
  useCreatePrinterMutation,
  useCreateScaleMutation,
  useCreateStationMutation,
  useDevicesQuery,
  usePrintersQuery,
  useReissueDeviceCodeMutation,
  useRevokeDeviceMutation,
  useScalesQuery,
  useStationsQuery,
} from '../../api/warehouseApi';
import type { DeviceStatus, FloorDevice, RegistrationTicket } from '../../api/types';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  PageHeader,
  PermissionGate,
  Select,
  Skeleton,
  StatusBadge,
  Tabs,
  TextInput,
  useToast,
} from '../../components';
import { RequireLocation } from '../RequireLocation';
import { formatDateTime, options } from '../page-utils';
import {
  DEVICE_STATUS,
  HARDWARE_CONNECTIONS,
  REVOKE_REASONS,
  SCALE_PROTOCOLS,
  STATION_KINDS,
} from './setup-utils';

type Tab = 'devices' | 'stations' | 'printers' | 'scales';

const errorText = (result: { error?: unknown }): string =>
  (result.error as { message?: string }).message ?? 'Something went wrong';

/**
 * Stations, devices, printers and scales (P6-FE-01, spec §14): device health (battery,
 * pending outbox, last seen), handheld registration codes, revoke; hardware per warehouse.
 */
export function StationsPage(): JSX.Element {
  const [tab, setTab] = useState<Tab>('devices');
  return (
    <>
      <PageHeader
        title="Devices & hardware"
        subtitle="Handhelds, packing and receiving stations, label printers and scales at this warehouse."
        crumbs={[{ label: 'Setup', to: '/warehouse/setup' }, { label: 'Devices & hardware' }]}
      />
      <RequireLocation>
        {(locationId) => (
          <>
            <Tabs
              label="Hardware"
              value={tab}
              onChange={setTab}
              tabs={[
                { value: 'devices', label: 'Handheld devices' },
                { value: 'stations', label: 'Stations' },
                { value: 'printers', label: 'Printers' },
                { value: 'scales', label: 'Scales' },
              ]}
            />
            {tab === 'devices' && <DevicesTab locationId={locationId} />}
            {tab === 'stations' && <StationsTab locationId={locationId} />}
            {tab === 'printers' && <PrintersTab locationId={locationId} />}
            {tab === 'scales' && <ScalesTab locationId={locationId} />}
          </>
        )}
      </RequireLocation>
    </>
  );
}

function Loading({
  error,
  isLoading,
  refetch,
  empty,
  children,
}: {
  error?: unknown;
  isLoading: boolean;
  refetch: () => void;
  empty: boolean;
  children: JSX.Element;
}): JSX.Element {
  if (error)
    return (
      <ErrorState
        message={(error as { message?: string }).message ?? 'Could not load'}
        onRetry={refetch}
      />
    );
  if (isLoading) return <Skeleton lines={4} />;
  if (empty) return <EmptyState title="Nothing here yet">Add the first one above.</EmptyState>;
  return children;
}

// ---------------------------------------------------------------- devices
function TicketCard({ ticket, onClose }: { ticket: RegistrationTicket; onClose: () => void }) {
  return (
    <section className="wms-card wms-banner" aria-label="Registration code">
      <h2>Register {ticket.label}</h2>
      <p>
        On the handheld, open the floor app and enter this one-time code (or scan the QR printed
        from it). It works once, until {formatDateTime(ticket.registrationExpiresAt)}, and is not
        shown again.
      </p>
      <p className="wms-code-big">{ticket.registrationCode}</p>
      <p className="wms-muted">
        QR content: <code>{ticket.qrPayload}</code>
      </p>
      <button type="button" className="wms-btn" onClick={onClose}>
        Done
      </button>
    </section>
  );
}

function DevicesTab({ locationId }: { locationId: string }): JSX.Element {
  const toast = useToast();
  const devices = useDevicesQuery(locationId);
  const stations = useStationsQuery(locationId);
  const [create, createState] = useCreateDeviceMutation();
  const [reissue] = useReissueDeviceCodeMutation();
  const [revoke] = useRevokeDeviceMutation();
  const [label, setLabel] = useState('');
  const [stationId, setStationId] = useState('');
  const [ticket, setTicket] = useState<RegistrationTicket | null>(null);
  const [revoking, setRevoking] = useState<FloorDevice | null>(null);

  const add = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!label.trim()) return void toast('Give the device a label, e.g. HH-01', 'error');
    const result = await create({
      locationId,
      label: label.trim(),
      stationId: stationId || undefined,
    });
    if ('error' in result) return void toast(errorText(result), 'error');
    setTicket(result.data);
    setLabel('');
  };

  const list = devices.data ?? [];
  const count = (s: DeviceStatus) => list.filter((d) => d.status === s).length;
  return (
    <>
      {ticket && <TicketCard ticket={ticket} onClose={() => setTicket(null)} />}
      <div className="wms-grid">
        <div className="wms-kpi">
          <div className="label">Online</div>
          <div className="value">{count('online')}</div>
        </div>
        <div className="wms-kpi">
          <div className="label">Offline</div>
          <div className="value">{count('offline')}</div>
        </div>
        <div className="wms-kpi">
          <div className="label">Waiting to register</div>
          <div className="value">{count('pending_registration')}</div>
        </div>
        <div className="wms-kpi">
          <div className="label">Unsynced scans</div>
          <div className="value">{list.reduce((n, d) => n + d.pendingEvents, 0)}</div>
        </div>
      </div>
      <PermissionGate permission="wms.setup.manage">
        <form className="wms-card" onSubmit={(e) => void add(e)}>
          <h2>Add a handheld</h2>
          <div className="wms-form-grid">
            <TextInput
              label="Device label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <Select
              label="Station (optional)"
              value={stationId}
              placeholder="None"
              options={(stations.data ?? []).map((s) => ({ value: s.id, label: s.code }))}
              onChange={(e) => setStationId(e.target.value)}
            />
          </div>
          <div className="wms-form-actions">
            <button type="submit" className="wms-btn primary" disabled={createState.isLoading}>
              Add device and get code
            </button>
          </div>
        </form>
      </PermissionGate>
      <section className="wms-card">
        <Loading {...devices} refetch={devices.refetch} empty={list.length === 0}>
          <table className="wms-table" aria-label="Devices">
            <thead>
              <tr>
                <th>Device</th>
                <th>Status</th>
                <th className="num">Battery</th>
                <th className="num">Unsynced</th>
                <th>Last seen</th>
                <th>Last user</th>
                <th>App</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((d) => (
                <tr key={d.id}>
                  <td>
                    <strong>{d.label}</strong>
                    <div className="wms-muted">
                      {[d.model, d.os, d.stationCode && `station ${d.stationCode}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </td>
                  <td>
                    <StatusBadge
                      status={d.status}
                      label={DEVICE_STATUS[d.status].label}
                      tone={DEVICE_STATUS[d.status].tone}
                    />
                  </td>
                  <td className="num">{d.batteryPct === null ? '—' : `${d.batteryPct}%`}</td>
                  <td className="num">{d.pendingEvents}</td>
                  <td>{d.lastSeenAt ? formatDateTime(d.lastSeenAt) : 'never'}</td>
                  <td>{d.lastUserName ?? '—'}</td>
                  <td>{d.appVersion ?? '—'}</td>
                  <td>
                    <PermissionGate permission="wms.setup.manage">
                      <span className="wms-row-actions">
                        {d.status === 'pending_registration' && (
                          <button
                            type="button"
                            className="wms-btn"
                            onClick={async () => {
                              const r = await reissue(d.id);
                              if ('error' in r) toast(errorText(r), 'error');
                              else setTicket(r.data);
                            }}
                          >
                            New code
                          </button>
                        )}
                        {d.status !== 'revoked' && (
                          <button
                            type="button"
                            className="wms-btn"
                            aria-label={`Revoke ${d.label}`}
                            onClick={() => setRevoking(d)}
                          >
                            Revoke
                          </button>
                        )}
                      </span>
                    </PermissionGate>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Loading>
      </section>
      <ConfirmDialog
        open={revoking !== null}
        title={`Revoke ${revoking?.label ?? ''}`}
        message="The device is signed out at once and can no longer sync. Unsynced scans on it are lost."
        confirmLabel="Revoke device"
        danger
        reasons={REVOKE_REASONS}
        onCancel={() => setRevoking(null)}
        onConfirm={async (reason) => {
          const device = revoking!;
          setRevoking(null);
          const label = REVOKE_REASONS.find((r) => r.code === reason)?.label ?? reason ?? 'revoked';
          const r = await revoke({ id: device.id, reason: label });
          if ('error' in r) toast(errorText(r), 'error');
          else toast(`${device.label} revoked`, 'success');
        }}
      />
    </>
  );
}

// ---------------------------------------------------------------- stations, printers, scales
function StationsTab({ locationId }: { locationId: string }): JSX.Element {
  const toast = useToast();
  const stations = useStationsQuery(locationId);
  const printers = usePrintersQuery(locationId);
  const scales = useScalesQuery(locationId);
  const [create, state] = useCreateStationMutation();
  const [form, setForm] = useState({
    code: '',
    name: '',
    kind: 'packing',
    printerId: '',
    scaleId: '',
  });
  const printerName = new Map((printers.data ?? []).map((p) => [p.id, p.name]));
  const scaleName = new Map((scales.data ?? []).map((s) => [s.id, s.name]));

  const add = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const result = await create({
      locationId,
      code: form.code.toUpperCase(),
      name: form.name || undefined,
      kind: form.kind,
      printerId: form.printerId || undefined,
      scaleId: form.scaleId || undefined,
    });
    if ('error' in result) return void toast(errorText(result), 'error');
    toast(`Station ${result.data.code} added`, 'success');
    setForm({ code: '', name: '', kind: 'packing', printerId: '', scaleId: '' });
  };

  return (
    <>
      <PermissionGate permission="wms.setup.manage">
        <form className="wms-card" onSubmit={(e) => void add(e)}>
          <h2>Add a station</h2>
          <div className="wms-form-grid four">
            <TextInput
              label="Code"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
            />
            <TextInput
              label="Name (optional)"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <Select
              label="Kind"
              value={form.kind}
              options={options(STATION_KINDS)}
              onChange={(e) => setForm({ ...form, kind: e.target.value })}
            />
            <Select
              label="Label printer"
              value={form.printerId}
              placeholder="None"
              options={(printers.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
              onChange={(e) => setForm({ ...form, printerId: e.target.value })}
            />
            <Select
              label="Scale"
              value={form.scaleId}
              placeholder="None"
              options={(scales.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
              onChange={(e) => setForm({ ...form, scaleId: e.target.value })}
            />
          </div>
          <div className="wms-form-actions">
            <button
              type="submit"
              className="wms-btn primary"
              disabled={!form.code || state.isLoading}
            >
              Add station
            </button>
          </div>
        </form>
      </PermissionGate>
      <section className="wms-card">
        <Loading
          {...stations}
          refetch={stations.refetch}
          empty={(stations.data ?? []).length === 0}
        >
          <table className="wms-table" aria-label="Stations">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Kind</th>
                <th>Printer</th>
                <th>Scale</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(stations.data ?? []).map((s) => (
                <tr key={s.id}>
                  <td>
                    <code>{s.code}</code>
                  </td>
                  <td>{s.name}</td>
                  <td>{s.kind}</td>
                  <td>{s.printerId ? printerName.get(s.printerId) : '—'}</td>
                  <td>{s.scaleId ? scaleName.get(s.scaleId) : '—'}</td>
                  <td>
                    <StatusBadge status={s.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Loading>
      </section>
    </>
  );
}

function PrintersTab({ locationId }: { locationId: string }): JSX.Element {
  const toast = useToast();
  const printers = usePrintersQuery(locationId);
  const [create, state] = useCreatePrinterMutation();
  const blank = { name: '', kind: 'thermal_4x6_zpl', connection: 'print_agent', address: '' };
  const [form, setForm] = useState(blank);
  const add = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const result = await create({ locationId, ...form, address: form.address || undefined });
    if ('error' in result) return void toast(errorText(result), 'error');
    toast(`${result.data.name} added`, 'success');
    setForm(blank);
  };
  return (
    <>
      <PermissionGate permission="wms.setup.manage">
        <form className="wms-card" onSubmit={(e) => void add(e)}>
          <h2>Add a printer</h2>
          <div className="wms-form-grid four">
            <TextInput
              label="Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <Select
              label="Kind"
              value={form.kind}
              options={[
                { value: 'thermal_4x6_zpl', label: 'Thermal label (ZPL, 4×6)' },
                { value: 'laser_a4', label: 'A4 laser (PDF)' },
              ]}
              onChange={(e) => setForm({ ...form, kind: e.target.value })}
            />
            <Select
              label="Connection"
              value={form.connection}
              options={options(HARDWARE_CONNECTIONS)}
              onChange={(e) => setForm({ ...form, connection: e.target.value })}
            />
            <TextInput
              label="Address (IP:port)"
              value={form.address}
              hint="For the print agent, e.g. 192.168.1.50:9100"
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <div className="wms-form-actions">
            <button
              type="submit"
              className="wms-btn primary"
              disabled={!form.name || state.isLoading}
            >
              Add printer
            </button>
          </div>
        </form>
      </PermissionGate>
      <section className="wms-card">
        <Loading
          {...printers}
          refetch={printers.refetch}
          empty={(printers.data ?? []).length === 0}
        >
          <table className="wms-table" aria-label="Printers">
            <thead>
              <tr>
                <th>Name</th>
                <th>Kind</th>
                <th>Connection</th>
                <th>Address</th>
                <th>Last print</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(printers.data ?? []).map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.kind === 'laser_a4' ? 'A4 laser' : 'Thermal ZPL'}</td>
                  <td>{p.connection}</td>
                  <td>{p.address ?? '—'}</td>
                  <td>{p.lastPrintAt ? formatDateTime(p.lastPrintAt) : 'never'}</td>
                  <td>
                    <StatusBadge status={p.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Loading>
      </section>
    </>
  );
}

function ScalesTab({ locationId }: { locationId: string }): JSX.Element {
  const toast = useToast();
  const scales = useScalesQuery(locationId);
  const [create, state] = useCreateScaleMutation();
  const blank = { name: '', connection: 'web_serial', protocol: 'generic_ascii', unit: 'g' };
  const [form, setForm] = useState(blank);
  const add = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const result = await create({ locationId, ...form });
    if ('error' in result) return void toast(errorText(result), 'error');
    toast(`${result.data.name} added`, 'success');
    setForm(blank);
  };
  return (
    <>
      <PermissionGate permission="wms.setup.manage">
        <form className="wms-card" onSubmit={(e) => void add(e)}>
          <h2>Add a scale</h2>
          <div className="wms-form-grid four">
            <TextInput
              label="Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <Select
              label="Connection"
              value={form.connection}
              options={options(HARDWARE_CONNECTIONS)}
              onChange={(e) => setForm({ ...form, connection: e.target.value })}
            />
            <Select
              label="Protocol"
              value={form.protocol}
              options={options(SCALE_PROTOCOLS)}
              onChange={(e) => setForm({ ...form, protocol: e.target.value })}
            />
            <Select
              label="Unit"
              value={form.unit}
              options={[
                { value: 'g', label: 'grams' },
                { value: 'kg', label: 'kilograms' },
              ]}
              onChange={(e) => setForm({ ...form, unit: e.target.value })}
            />
          </div>
          <div className="wms-form-actions">
            <button
              type="submit"
              className="wms-btn primary"
              disabled={!form.name || state.isLoading}
            >
              Add scale
            </button>
          </div>
        </form>
      </PermissionGate>
      <section className="wms-card">
        <Loading {...scales} refetch={scales.refetch} empty={(scales.data ?? []).length === 0}>
          <table className="wms-table" aria-label="Scales">
            <thead>
              <tr>
                <th>Name</th>
                <th>Connection</th>
                <th>Protocol</th>
                <th>Unit</th>
                <th className="num">Tolerance (g)</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(scales.data ?? []).map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>{s.connection}</td>
                  <td>{s.protocol}</td>
                  <td>{s.unit}</td>
                  <td className="num">{s.toleranceG}</td>
                  <td>
                    <StatusBadge status={s.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Loading>
      </section>
    </>
  );
}

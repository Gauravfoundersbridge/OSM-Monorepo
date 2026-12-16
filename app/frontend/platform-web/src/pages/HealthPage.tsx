import { useEffect, useState } from 'react';
import axios from 'axios';
import { apiClient } from '../api/client';

type Health = { status: string; service: string; timestamp: string };
type State = 'checking' | 'ok' | 'down';

const services = [
  { name: 'order-management-service', role: 'Order Management', url: '/health', primary: true },
  {
    name: 'warehouse-management-service',
    role: 'Warehouse Management',
    url: 'http://localhost:3004/health',
  },
  { name: 'accounting-service', role: 'Accounting', url: 'http://localhost:3006/health' },
  { name: 'reconciliation-service', role: 'Reconciliation', url: 'http://localhost:3010/health' },
  {
    name: 'analytics-service',
    role: 'Analytics & Intelligence',
    url: 'http://localhost:3012/health',
  },
  { name: 'auth-service', role: 'Platform · auth', url: 'http://localhost:3020/health' },
  {
    name: 'notification-service',
    role: 'Platform · notifications',
    url: 'http://localhost:3008/health',
  },
  { name: 'cron-scheduler', role: 'Platform · scheduler', url: 'http://localhost:3022/health' },
  { name: 'log-tracer', role: 'Platform · audit log', url: 'http://localhost:3021/health' },
];

const LABEL: Record<State, string> = { checking: 'Checking', ok: 'Healthy', down: 'Unavailable' };
const BADGE: Record<State, string> = { checking: 'duplicate', ok: 'delivered', down: 'failed' };

export function HealthPage(): JSX.Element {
  const [results, setResults] = useState<Record<string, State>>({});
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let active = true;
    setResults({});
    void Promise.all(
      services.map(async (service) => {
        let state: State = 'down';
        try {
          const response = await (service.primary ? apiClient : axios).get<Health>(service.url, {
            timeout: 4000,
          });
          state = response.data.status === 'ok' ? 'ok' : 'down';
        } catch {
          state = 'down';
        }
        if (active) setResults((current) => ({ ...current, [service.name]: state }));
      }),
    ).then(() => active && setCheckedAt(new Date()));
    return () => {
      active = false;
    };
  }, [round]);

  const healthy = Object.values(results).filter((s) => s === 'ok').length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>System health</h1>
          <p>
            {healthy} of {services.length} services healthy
            {checkedAt ? ` · checked ${checkedAt.toLocaleTimeString('en-IN')}` : ''}
          </p>
        </div>
        <button type="button" onClick={() => setRound((r) => r + 1)}>
          Check again
        </button>
      </div>
      <div className="health-grid">
        {services.map((service) => {
          const state = results[service.name] ?? 'checking';
          return (
            <div className="health-item" key={service.name}>
              <div>
                <strong>{service.role}</strong>
                <small className="mono">{service.name}</small>
              </div>
              <span className={`badge ${BADGE[state]}`}>{LABEL[state]}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

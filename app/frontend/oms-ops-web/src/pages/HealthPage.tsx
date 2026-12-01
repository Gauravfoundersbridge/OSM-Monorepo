import { useEffect, useState } from 'react';
import axios from 'axios';
import { apiClient } from '../api/client';

type Health = { status: string; service: string; timestamp: string };
const services = [
  { name: 'auth-service', url: 'http://localhost:3020/health' },
  { name: 'order-api-service', url: '/health', primary: true },
  { name: 'inventory-api-service', url: 'http://localhost:3004/health' },
  { name: 'catalog-api-service', url: 'http://localhost:3005/health' },
  { name: 'payment-api-service', url: 'http://localhost:3006/health' },
  { name: 'notification-service', url: 'http://localhost:3008/health' },
  { name: 'cron-scheduler', url: 'http://localhost:3022/health' },
  { name: 'log-tracer', url: 'http://localhost:3021/health' },
];

export function HealthPage(): JSX.Element {
  const [results, setResults] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    void Promise.all(
      services.map(async (service) => {
        try {
          const response = await (service.primary ? apiClient : axios).get<Health>(service.url);
          if (active)
            setResults((current) => ({ ...current, [service.name]: response.data.status }));
        } catch {
          if (active) setResults((current) => ({ ...current, [service.name]: 'unavailable' }));
        }
      }),
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <main>
      <h1>Backend health</h1>
      <ul>
        {services.map((service) => (
          <li key={service.name}>
            {service.name}: {results[service.name] ?? 'checking'}
          </li>
        ))}
      </ul>
    </main>
  );
}

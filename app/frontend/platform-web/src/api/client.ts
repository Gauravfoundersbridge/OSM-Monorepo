import axios from 'axios';

export const apiClient = axios.create({
  baseURL:
    window.__ENV__?.API_BASE_URL ?? import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3002',
  timeout: 5000,
});

apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('oms-token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  config.headers['x-request-id'] ??= crypto.randomUUID();
  return config;
});

export const authClient = axios.create({
  baseURL:
    window.__ENV__?.AUTH_BASE_URL ?? import.meta.env.VITE_AUTH_BASE_URL ?? 'http://localhost:3020',
  timeout: 5000,
});

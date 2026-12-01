---
name: react
description: Auto-load for *.tsx files under app/frontend.
---

# React frontend conventions

- Both web apps use React 18, Vite, TypeScript, React Router, Redux Toolkit, and Axios.
- API clients live in `src/api/client.ts`; attach the session JWT and request ID on outgoing API calls.
- Use runtime `window.__ENV__` values with Vite build-time variables as local fallbacks.
- Keep routes/pages in `src/pages/` and use placeholder-only login behavior until Step 2.
- Keep frontend tests beside the UI as `*.test.tsx` and run them through Vitest.
- Do not add authentication/business workflows before Step 2 is approved.

import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe('Platform shell (one address for every module)', () => {
  it('shows every module in the top bar and on Home', () => {
    renderAt('/');
    const bar = screen.getByRole('navigation', { name: 'Modules' });
    for (const name of [
      'Home',
      'Orders',
      'Warehouse',
      'Accounting',
      'Reconciliation',
      'Analytics',
      'Admin',
    ])
      expect(within(bar).getByRole('link', { name: new RegExp(name) })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Commerce operations, in one place' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Add a product/ })).toHaveAttribute(
      'href',
      '/warehouse/catalogue/skus/new',
    );
  });

  it('keeps the top bar on module pages and marks the current module', () => {
    renderAt('/reconciliation');
    expect(screen.getByRole('heading', { name: 'Reconciliation' })).toBeInTheDocument();
    const bar = screen.getByRole('navigation', { name: 'Modules' });
    expect(within(bar).getByRole('link', { name: /Reconciliation/ })).toHaveClass('active');
  });

  it('moves sign-in to /login', () => {
    renderAt('/login');
    expect(screen.getByRole('heading', { name: 'OMS sign in' })).toBeInTheDocument();
  });
});

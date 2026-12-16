import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ModuleScreen } from './ModuleScreen';
import { SCREENS } from './screens';

const byPath = (path: string) => {
  const found = SCREENS.find((s) => s.path === path);
  if (!found) throw new Error(`no screen ${path}`);
  return found;
};

describe('ModuleScreen', () => {
  it('renders the spec layout of a table screen with its phase', () => {
    render(<ModuleScreen screen={byPath('shipments')} sample={false} />);
    expect(screen.getByRole('heading', { name: /Shipments/ })).toBeTruthy();
    expect(screen.getByText('Phase 3')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'AWB' })).toBeTruthy();
    expect(screen.getAllByRole('tab')).toHaveLength(12);
    expect(screen.getByText('No shipments yet')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Generate labels' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('switches status tabs', () => {
    render(<ModuleScreen screen={byPath('ndr')} sample={false} />);
    const tab = screen.getByRole('tab', { name: /Awaiting customer/ });
    fireEvent.click(tab);
    expect(tab.getAttribute('aria-selected')).toBe('true');
  });

  it('renders courier providers as cards', () => {
    render(<ModuleScreen screen={byPath('couriers')} sample={false} />);
    for (const name of [
      'Delhivery',
      'Bluedart',
      'Xpressbees',
      'Ecom Express',
      'DTDC',
      'Shadowfax',
      'Shiprocket',
      'ClickPost',
    ]) {
      expect(screen.getByText(name)).toBeTruthy();
    }
  });

  it('has a unique path for every screen', () => {
    const paths = SCREENS.map((s) => s.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('shows marked sample rows with live tab counts in sample mode', () => {
    render(<ModuleScreen screen={byPath('shipments')} sample />);
    expect(screen.getByText(/These rows are made up/)).toBeTruthy();
    const allTab = screen.getByRole('tab', { name: /^All/ });
    expect(allTab.textContent).toContain('24');
    // Header row + 24 sample rows.
    expect(screen.getAllByRole('row')).toHaveLength(25);
    const tabs = screen.getAllByRole('tab').slice(1);
    const sum = tabs.reduce((n, t) => n + Number(t.querySelector('.count')?.textContent), 0);
    expect(sum).toBe(24);
  });

  it('selects rows for bulk actions', () => {
    render(<ModuleScreen screen={byPath('ndr')} sample />);
    const tab = screen
      .getAllByRole('tab')
      .find((t) => t.querySelector('.count')?.textContent !== '0');
    if (!tab) throw new Error('no populated tab');
    fireEvent.click(tab);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.getByText(/selected$/)).toBeTruthy();
  });
});

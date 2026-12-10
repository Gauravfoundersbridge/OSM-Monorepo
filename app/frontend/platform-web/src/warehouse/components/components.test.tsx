import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';
import {
  CapacityBar,
  capacityLevel,
  ConfirmDialog,
  DataTable,
  Drawer,
  EmptyState,
  ErrorState,
  ExpiryBadge,
  FilterBar,
  KpiCard,
  Pagination,
  PermissionContext,
  PermissionGate,
  SearchInput,
  Skeleton,
  StatusBadge,
  Tabs,
  TextInput,
  ToastProvider,
  Tree,
  useToast,
} from '.';

describe('StatusBadge / ExpiryBadge', () => {
  it('renders text with the state tone', () => {
    render(<StatusBadge status="qc_hold" />);
    expect(screen.getByText('QC hold')).toHaveClass('wms-badge', 'tone-amber');
  });

  it('buckets expiry into expired, ≤30, ≤90 and later', () => {
    const today = new Date('2026-12-10T00:00:00Z');
    const { rerender } = render(<ExpiryBadge expiresOn="2026-12-05" today={today} />);
    expect(screen.getByText(/Expired 5d ago/)).toHaveClass('tone-red');
    rerender(<ExpiryBadge expiresOn="2026-12-30" today={today} />);
    expect(screen.getByText('20d left')).toHaveClass('tone-orange');
    rerender(<ExpiryBadge expiresOn="2027-02-20" today={today} />);
    expect(screen.getByText('72d left')).toHaveClass('tone-amber');
    rerender(<ExpiryBadge expiresOn="2027-12-10" today={today} />);
    expect(screen.getByText('365d left')).toHaveClass('tone-grey');
  });
});

describe('CapacityBar', () => {
  it('maps utilisation to thresholds', () => {
    expect([50, 80, 100, 104].map(capacityLevel)).toEqual(['ok', 'warn', 'full', 'over']);
  });

  it('exposes the percentage and over-capacity state accessibly', () => {
    render(<CapacityBar used={104} capacity={100} />);
    expect(screen.getByRole('meter')).toHaveAttribute('aria-label', '104% used, over capacity');
  });
});

describe('KpiCard', () => {
  it('shows an honest pending state instead of a number', () => {
    render(<KpiCard label="Short picks" value={12} availableFrom="P7" />);
    expect(screen.getByText('Available from P7')).toBeInTheDocument();
    expect(screen.queryByText('12')).not.toBeInTheDocument();
  });
});

describe('DataTable', () => {
  const rows = [
    { id: 'a', name: 'Alpha' },
    { id: 'b', name: 'Beta' },
  ];
  const columns = [
    { key: 'name', header: 'Name', sortable: true, render: (r: { name: string }) => r.name },
  ];

  it('reports sort clicks and toggles direction', () => {
    const onSort = vi.fn();
    render(
      <DataTable
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        sort={{ field: 'name', direction: 'asc' }}
        onSort={onSort}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(onSort).toHaveBeenCalledWith({ field: 'name', direction: 'desc' });
    expect(screen.getByRole('columnheader')).toHaveAttribute('aria-sort', 'ascending');
  });

  it('expands rows', () => {
    render(
      <DataTable
        rows={rows}
        rowKey={(r) => r.id}
        columns={columns}
        renderExpanded={(r) => `detail ${r.name}`}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Expand row' })[1]);
    expect(screen.getByText('detail Beta')).toBeInTheDocument();
  });

  it('shows loading and empty states', () => {
    const { rerender } = render(
      <DataTable rows={undefined} loading rowKey={() => 'x'} columns={columns} />,
    );
    expect(screen.getByLabelText('Loading')).toBeInTheDocument();
    rerender(<DataTable rows={[]} rowKey={() => 'x'} columns={columns} emptyTitle="No bins" />);
    expect(screen.getByText('No bins')).toBeInTheDocument();
  });
});

describe('Pagination', () => {
  it('shows the range and moves pages', () => {
    const onChange = vi.fn();
    render(<Pagination page={2} pageSize={25} total={60} onChange={onChange} />);
    expect(screen.getByText('26–50 of 60')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onChange).toHaveBeenCalledWith(3, 25);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '100' } });
    expect(onChange).toHaveBeenCalledWith(1, 100);
  });

  it('disables navigation at the ends', () => {
    render(<Pagination page={1} pageSize={25} total={10} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });
});

describe('SearchInput', () => {
  it('debounces the search callback', () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    render(<SearchInput value="" onSearch={onSearch} delayMs={300} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bin' } });
    expect(onSearch).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onSearch).toHaveBeenCalledWith('bin');
    vi.useRealTimers();
  });
});

describe('FilterBar', () => {
  it('offers clear only when filters are active', () => {
    const onClear = vi.fn();
    const { rerender } = render(
      <FilterBar activeCount={0} onClear={onClear}>
        x
      </FilterBar>,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(
      <FilterBar activeCount={2} onClear={onClear}>
        x
      </FilterBar>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters (2)' }));
    expect(onClear).toHaveBeenCalled();
  });
});

describe('Overlays', () => {
  it('ConfirmDialog requires a reason when reasons are given', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Block bin?"
        message="Sure?"
        reasons={[{ code: 'damaged', label: 'Damaged rack' }]}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );
    const confirm = screen.getByRole('button', { name: 'Confirm' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'damaged' } });
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith('damaged');
  });

  it('Drawer closes on Escape and renders nothing when closed', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Drawer open title="New zone" onClose={onClose}>
        body
      </Drawer>,
    );
    expect(screen.getByRole('dialog', { name: 'New zone' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
    rerender(
      <Drawer open={false} title="New zone" onClose={onClose}>
        body
      </Drawer>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('Form fields', () => {
  it('labels inputs and links errors', () => {
    render(<TextInput label="Code" error="Required" />);
    const input = screen.getByLabelText('Code');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Required');
  });
});

describe('Toast', () => {
  it('shows and auto-dismisses messages', () => {
    vi.useFakeTimers();
    function Trigger(): JSX.Element {
      const toast = useToast();
      return <button onClick={() => toast('Saved')}>go</button>;
    }
    render(
      <ToastProvider durationMs={1000}>
        <Trigger />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('go'));
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});

describe('Tabs, Tree, states, PermissionGate', () => {
  it('Tabs marks the selected tab and reports changes', () => {
    const onChange = vi.fn();
    render(
      <Tabs
        value="a"
        onChange={onChange}
        tabs={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B', count: 3 },
        ]}
      />,
    );
    expect(screen.getByRole('tab', { name: 'A' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'B (3)' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('Tree expands nodes on click', () => {
    render(<Tree nodes={[{ id: 'z', label: 'Zone', children: [{ id: 'b', label: 'Bin 1' }] }]} />);
    expect(screen.queryByText('Bin 1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Zone'));
    expect(screen.getByText('Bin 1')).toBeInTheDocument();
  });

  it('EmptyState, ErrorState and Skeleton render', () => {
    const onRetry = vi.fn();
    render(
      <>
        <EmptyState title="Nothing" />
        <ErrorState message="BIN_BLOCKED: x" onRetry={onRetry} />
        <Skeleton />
      </>,
    );
    expect(screen.getByText('Nothing')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('BIN_BLOCKED: x');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('PermissionGate shows children only with the permission', () => {
    const { rerender } = render(
      <PermissionContext.Provider value={['wms.read']}>
        <PermissionGate permission="wms.setup.manage" fallback="no">
          yes
        </PermissionGate>
      </PermissionContext.Provider>,
    );
    expect(screen.getByText('no')).toBeInTheDocument();
    rerender(
      <PermissionContext.Provider value={['wms.setup.manage']}>
        <PermissionGate permission="wms.setup.manage" fallback="no">
          yes
        </PermissionGate>
      </PermissionContext.Provider>,
    );
    expect(screen.getByText('yes')).toBeInTheDocument();
  });
});

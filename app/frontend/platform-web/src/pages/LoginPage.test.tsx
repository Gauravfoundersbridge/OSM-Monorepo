import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { LoginPage } from './LoginPage';

describe('LoginPage', () => {
  it('marks sign-in as a Step 2 placeholder', () => {
    render(<LoginPage />);
    expect(screen.getByRole('heading', { name: 'OMS sign in' })).toBeInTheDocument();
    expect(screen.getByText(/implemented in Step 2/)).toBeInTheDocument();
  });
});

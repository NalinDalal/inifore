import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import App from './App.tsx';

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn((_query: string) => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('renders the landing page with hero and navigation', () => {
    render(<App />);
    expect(screen.getByText('INIFORE')).toBeInTheDocument();
    expect(screen.getByText('API drift control plane')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Dark|Light/ })[0]).toBeInTheDocument();
    expect(screen.getAllByText('Sign in with GitHub')[0]).toBeInTheDocument();
  });

  it('renders a skip link', () => {
    render(<App />);
    expect(screen.getByText('Skip to content')).toBeInTheDocument();
  });

  it('renders proof tabs', () => {
    render(<App />);
    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Change' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Impact' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Repair' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Proof' })).toBeInTheDocument();
  });

  it('renders the code window', () => {
    render(<App />);
    expect(screen.getByText('src/webhook.mjs')).toBeInTheDocument();
    expect(screen.getByText('const eventually_due = account.requirements?.eventually_due ?? [];')).toBeInTheDocument();
  });

  it('toggles theme between dark and light', () => {
    render(<App />);
    const toggle = screen.getAllByRole('button', { name: /Dark|Light/ })[0];
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    fireEvent.click(toggle);
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    fireEvent.click(toggle);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
  });

  it('persists theme choice in localStorage', () => {
    render(<App />);
    const toggle = screen.getAllByRole('button', { name: /Dark|Light/ })[0];
    fireEvent.click(toggle);
    expect(localStorage.getItem('inifore-public-theme')).toBe('dark');
  });

  it('supports arrow key navigation on tabs', () => {
    render(<App />);
    const tabs = screen.getAllByRole('tab');
    const changeTab = tabs.find(t => t.textContent === 'Change');
    const impactTab = tabs.find(t => t.textContent === 'Impact');
    changeTab?.focus();
    fireEvent.keyDown(changeTab!, { key: 'ArrowRight' });
    expect(impactTab).toHaveFocus();
  });

  it('renders provider strip with supported providers', () => {
    render(<App />);
    expect(screen.getAllByText('Stripe')[0]).toBeInTheDocument();
    expect(screen.getAllByText('GitHub')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Twilio')[0]).toBeInTheDocument();
  });

  it('renders limits section with honest claims', () => {
    render(<App />);
    const h2s = screen.getAllByText('What Inifore cannot do.');
    expect(h2s[0]).toBeInTheDocument();
    expect(screen.getByText(/The agent does not grade its own work/)).toBeInTheDocument();
  });
});

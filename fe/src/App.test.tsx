import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import App from './App.tsx';

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn((_query: string) => ({
    matches: true,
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
  it('renders the landing hero and navigation', () => {
    render(<App />);
    expect(screen.getByText(/Your APIs change/)).toBeInTheDocument();
    expect(screen.getByText(/Your code doesn't know/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'The problem' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'How it works' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'A real example' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Trust' })).toBeInTheDocument();
  });

  it('renders a skip link', () => {
    render(<App />);
    expect(screen.getByText('Skip to content')).toBeInTheDocument();
  });

  it('opens a step modal and closes it with Escape', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /KNOW YOUR CONTRACTS/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Scan' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('switches the recorded proof fixture', () => {
    render(<App />);
    const tablist = screen.getByRole('tablist', { name: 'Change record' });
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    fireEvent.click(within(tablist).getByRole('tab', { name: /IMPACT/ }));
    expect(screen.getByText(/src\/webhook\.mjs:16/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled();
  });

  it('uses the system theme when no choice is stored', () => {
    render(<App />);
    const toggle = screen.getByRole('button', { name: 'Toggle colour theme' });
    expect(document.documentElement).toHaveAttribute('data-landing-theme', 'dark');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  it('restores a saved theme, toggles it, and persists the change', () => {
    localStorage.setItem('inifore-public-theme', 'light');
    render(<App />);
    const toggle = screen.getByRole('button', { name: 'Toggle colour theme' });
    expect(document.documentElement).toHaveAttribute('data-landing-theme', 'light');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(document.documentElement).toHaveAttribute('data-landing-theme', 'dark');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('inifore-public-theme')).toBe('dark');
  });

  it('moves between proof tabs with arrow keys and End', () => {
    render(<App />);
    const tabs = screen.getAllByRole('tab');
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1]).toHaveFocus();
    fireEvent.keyDown(tabs[1], { key: 'End' });
    expect(tabs[3]).toHaveFocus();
  });

  it('renders the limits and difference sections', () => {
    render(<App />);
    expect(screen.getByText(/Detection is only/)).toBeInTheDocument();
    expect(screen.getByText(/The agent does not grade its own work/)).toBeInTheDocument();
    expect(screen.getByText(/Humans keep the final say/)).toBeInTheDocument();
  });
});

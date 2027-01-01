import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import App from './App.tsx';

const renderWithRouter = (ui: React.ReactElement) =>
    render(ui, { wrapper: BrowserRouter });

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn((_query: string) => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  // Provide IntersectionObserver for scroll-triggered animations in HomePage
  vi.stubGlobal('IntersectionObserver', vi.fn(() => {
    return {
      observe: vi.fn(),
      unobserve: vi.fn(),
      disconnect: vi.fn(),
    };
  }));
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('renders the landing hero and navigation', () => {
    renderWithRouter(<App />);
    expect(screen.getByText(/API changes land/)).toBeInTheDocument();
    expect(screen.getByText(/Your code adapts/)).toBeInTheDocument();
    expect(
        screen.getAllByRole('link', { name: /^(Home|Inifore home)$/ }),
).toHaveLength(3);
    expect(screen.getAllByRole('link', { name: 'Product' })).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Pricing' })).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Schedule a conversation' })).toHaveLength(2);
  });

  it('renders a skip link', () => {
    renderWithRouter(<App />);
    expect(screen.getByText('Skip to content')).toBeInTheDocument();
  });

  it('opens a step modal and closes it with Escape', () => {
    renderWithRouter(<App />);
    fireEvent.click(screen.getByRole('button', { name: /KNOW YOUR CONTRACTS/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Scan' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('switches the recorded proof fixture', () => {
    renderWithRouter(<App />);
    const tablist = screen.getByRole('tablist', { name: 'Change record' });
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    fireEvent.click(within(tablist).getByRole('tab', { name: /IMPACT/ }));
    expect(screen.getByText(/src\/webhook\.mjs:16/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeEnabled();
  });

  it('uses the system theme when no choice is stored', () => {
    renderWithRouter(<App />);
    const toggle = screen.getByRole('button', { name: 'Toggle colour theme' });
    expect(document.documentElement).toHaveAttribute('data-landing-theme', 'dark');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  it('restores a saved theme, toggles it, and persists the change', () => {
    localStorage.setItem('inifore-public-theme', 'light');
    renderWithRouter(<App />);
    const toggle = screen.getByRole('button', { name: 'Toggle colour theme' });
    expect(document.documentElement).toHaveAttribute('data-landing-theme', 'light');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(document.documentElement).toHaveAttribute('data-landing-theme', 'dark');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('inifore-public-theme')).toBe('dark');
  });

  it('moves between proof tabs with arrow keys and End', () => {
    renderWithRouter(<App />);
    const tabs = screen.getAllByRole('tab');
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(tabs[1]).toHaveFocus();
    fireEvent.keyDown(tabs[1], { key: 'End' });
    expect(tabs[3]).toHaveFocus();
  });

  it('renders the limits and difference sections', () => {
    renderWithRouter(<App />);
    expect(screen.getByText(/Detection is only/)).toBeInTheDocument();
    expect(screen.getByText(/The agent does not grade its own work/)).toBeInTheDocument();
    expect(screen.getByText(/Humans keep the final say/)).toBeInTheDocument();
  });
});

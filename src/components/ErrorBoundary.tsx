import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    let message = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(message);
      if (parsed?.error) message = `${parsed.error} (${parsed.operationType || 'op'} ${parsed.path || ''})`;
    } catch {
      // plain string message
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error): void {
    console.error('Application ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen flex items-center justify-center bg-[var(--sa-bg)] text-[var(--sa-text)] p-4">
          <div className="w-full max-w-lg rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--sa-border)] flex items-center justify-between">
              <div className="flex items-center gap-2 font-display font-semibold text-sm text-[var(--sa-text)]">
                <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" />
                <span>Smart Accounting — Workspace Notice</span>
              </div>
              <span className="text-xs text-[var(--sa-muted)]">Global Software</span>
            </div>
            <div className="p-5 space-y-4">
              <div className="text-sm font-medium text-red-600 dark:text-red-400">
                The active operation could not be completed.
              </div>
              <div className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface-alt)] p-3 font-mono text-xs break-all text-[var(--sa-text-secondary)]">
                {this.state.message}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className="sa-btn"
                  onClick={() => this.setState({ hasError: false, message: '' })}
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  className="sa-btn-primary"
                  onClick={() => window.location.reload()}
                >
                  Reload Workspace
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

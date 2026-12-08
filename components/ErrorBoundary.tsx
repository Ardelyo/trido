import React from 'react';

interface Props {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('React Error Boundary:', error, errorInfo);
    
    // Send to server for logging (if server has error logging endpoint)
    fetch('/api/log-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        error: error.message,
        stack: error.stack,
        componentStack: errorInfo.componentStack
      })
    }).catch(() => {});
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback || (
        <div className="flex items-center justify-center min-h-screen bg-slate-950 text-white">
          <div className="text-center p-8 max-w-md bg-slate-900/60 backdrop-blur-md rounded-sheet border border-white/5 shadow-2xl">
            <div className="w-16 h-16 bg-red-500/10 text-red-500 rounded-full flex items-center justify-center mx-auto mb-6">
              <span className="text-3xl">⚠️</span>
            </div>
            <h1 className="font-display text-2xl font-black tracking-tight mb-3">Terjadi Kesalahan</h1>
            <p className="text-slate-400 text-sm mb-6 leading-relaxed">
              {this.state.error?.message || 'Kesalahan sistem tidak dikenal.'}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-6 py-2.5 bg-trido hover:bg-trido/50 text-white text-sm font-semibold rounded-2xl shadow-lg shadow-trido/20 active:scale-95 transition-all duration-200 cursor-pointer"
            >
              Muat Ulang Aplikasi
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

interface WidgetBoundaryProps {
  children: React.ReactNode;
  /** Called when the user clicks "Hapus" in the compact fallback. */
  onRemove?: () => void;
  /** When this value changes the boundary tries to render the children again. */
  resetKey?: unknown;
  label?: string;
}

/**
 * Compact per-widget boundary: one malformed widget must not take down the whole board
 * (and again on every reload, because widget configs are persisted).
 */
export class WidgetErrorBoundary extends React.Component<WidgetBoundaryProps, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Widget render error:', error, errorInfo);
  }

  componentDidUpdate(prev: WidgetBoundaryProps) {
    if (this.state.hasError && prev.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: undefined });
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div role="alert" className="w-full h-full min-h-[96px] flex flex-col items-center justify-center gap-2 p-4 bg-rose-50 text-rose-700 text-center">
        <div className="text-xs font-bold">Widget error{this.props.label ? ` – ${this.props.label}` : ''}</div>
        <div className="text-[11px] text-rose-600/80 max-w-xs truncate">{this.state.error?.message || 'Konten widget tidak valid.'}</div>
        {this.props.onRemove && (
          <button
            onClick={(e) => { e.stopPropagation(); this.props.onRemove?.(); }}
            className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
          >
            Hapus
          </button>
        )}
      </div>
    );
  }
}

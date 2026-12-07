import { AlertCircle, Play, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
  fallbackDescription?: string;
  onReset?: () => void;
  onRunOfflineDemo?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error caught by boundary so the UI degrades cleanly without crashing the app
  }

  private handleReset = () => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  private handleOfflineDemo = () => {
    this.setState({ hasError: false });
    this.props.onRunOfflineDemo?.();
  };

  render() {
    if (this.state.hasError) {
      const title = this.props.fallbackTitle ?? 'Something went wrong in this section';
      const description =
        this.props.fallbackDescription ??
        'Your draft is safe. You can try loading this view again or run the offline bakery demo.';

      return (
        <div
          role="alert"
          className="neo-card p-6 sm:p-8 border-dashed border-[var(--accent)] space-y-4"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="w-5 h-5 mt-0.5 text-[var(--accent)] shrink-0"
              aria-hidden="true"
            />
            <div className="space-y-1.5">
              <h2 className="font-serif text-2xl text-[var(--ink)]">{title}</h2>
              <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
                {description}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="neo-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>

            {this.props.onRunOfflineDemo && (
              <button
                type="button"
                onClick={this.handleOfflineDemo}
                className="neo-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Run the offline bakery demo</span>
              </button>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isRouteErrorResponse, useRouteError } from 'react-router';
import { Button } from './ui';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI error', error, info.componentStack);
  }

  override render() {
    if (this.state.error) return <Crash message={this.state.error.message} onReset={() => this.setState({ error: null })} />;
    return this.props.children;
  }
}

function Crash({ message, onReset }: { message: string; onReset?: () => void }) {
  return (
    <div className="mx-auto max-w-lg py-20 text-center">
      <p className="text-sm font-semibold text-rose-600">Something went wrong</p>
      <h1 className="mt-2 text-lg font-semibold text-slate-900">This screen hit an unexpected error</h1>
      <p className="mt-2 text-sm text-slate-500">{message}</p>
      <div className="mt-6 flex justify-center gap-2">
        {onReset ? <Button onClick={onReset}>Try again</Button> : null}
        <Button variant="primary" onClick={() => window.location.assign('/')}>
          Go to dashboard
        </Button>
      </div>
    </div>
  );
}

export function RouteError() {
  const error = useRouteError();
  if (isRouteErrorResponse(error)) return <Crash message={`${error.status} ${error.statusText}`} />;
  return <Crash message={error instanceof Error ? error.message : 'Unknown error'} />;
}

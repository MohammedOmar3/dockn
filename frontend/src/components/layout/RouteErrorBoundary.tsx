import { Component, type ReactNode } from 'react'
import { ErrorState } from '@/components/ui/kit'

interface State {
  error: Error | null
}

/** Keeps one broken page from taking the whole app down. */
export class RouteErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error) {
    console.error('Page crashed', error)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="p-8">
          <ErrorState message="This page hit a problem and stopped. Your work is saved." onRetry={() => this.setState({ error: null })} />
        </div>
      )
    }
    return this.props.children
  }
}

import { Component, type ReactNode } from "react";

/** Without this, one broken view would leave an empty window behind. */
export default class Boundary extends Component<{ report: (text: string) => void; children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    this.props.report(`${error.stack ?? error}${info.componentStack ?? ""}`);
  }
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="empty" role="alert">
        <div>
          <p>Merge Deck ran into a problem and cannot show this. Your repositories are not affected.</p>
          <button className="plain" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}

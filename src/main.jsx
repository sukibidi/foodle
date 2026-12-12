import { Component } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './motion.js';

// A visible boundary: a blank page is the worst way to fail on stage, so the
// error text is dumped into the page instead of only the console.
class Boundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error('Foodle crash:', error, info?.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card" style={{ margin: 24 }}>
        <h2>Something broke on this screen</h2>
        <div className="sub">Reload the page. If it keeps happening, this is the message to report:</div>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{String(this.state.error?.stack || this.state.error)}</pre>
      </div>
    );
  }
}

createRoot(document.getElementById('root')).render(
  <Boundary>
    <App />
  </Boundary>
);

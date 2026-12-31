import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ChefHat, Clock3, Flame, History, RefreshCw } from 'lucide-react';
import { getKitchenQueue, getKitchenHistory, updateKitchenStatus, updateKitchenPriority } from '../../services/adminKitchen.js';
import '../../styles/admin.css';
import '../../styles/admin-kitchen.css';
import { hasPermission } from '../../auth/permissions.js';

const STAGE_META = {
  INCOMING: { label: 'Incoming', empty: 'No incoming orders' },
  PREPARING: { label: 'Preparing', empty: 'No orders in preparation' },
  READY: { label: 'Ready', empty: 'No orders waiting for handoff' },
};

function formatWait(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const rem = total % 60;
  if (minutes < 60) return `${minutes}m ${rem}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export default function KitchenDisplay({ admin }) {
  const canSeeHistory = hasPermission(admin, 'kitchen:history');
  const canSetPriority = hasPermission(admin, 'kitchen:priority');
  const [tickets, setTickets] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    try {
      setLoading(true);
      const q = await getKitchenQueue();
      setTickets(q.tickets || []);
      if (canSeeHistory) {
        const h = await getKitchenHistory({ page: 1, limit: 12 });
        setHistory(h.orders || []);
      } else setHistory([]);
      setError('');
    } catch (e) {
      setError(e.message || 'Failed to load kitchen queue');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    let id = null;
    const start = () => { if (id) clearInterval(id); id = setInterval(load, 12000); };
    const stop = () => { if (id) { clearInterval(id); id = null; } };
    const onVis = () => { if (document.hidden) stop(); else { load(); start(); } };
    start();
    document.addEventListener('visibilitychange', onVis);
    return () => { stop(); document.removeEventListener('visibilitychange', onVis); };
  }, []);

  async function act(id, status) {
    try { await updateKitchenStatus(id, status); await load(); }
    catch (e) { setError(e.message || 'Action failed'); }
  }

  async function togglePriority(t) {
    try { await updateKitchenPriority(t.id, t.priority === 'HIGH' ? 'NORMAL' : 'HIGH'); await load(); }
    catch (e) { setError(e.message || 'Priority failed'); }
  }

  return (
    <div className="admin-page">
      <header className="kitchen-header">
        <div className="kitchen-header-copy">
          <span className="kitchen-header-icon" aria-hidden="true"><ChefHat size={25} /></span>
          <div>
            <p className="kitchen-eyebrow">LIVE KITCHEN QUEUE{admin?.role ? ` · ${admin.role} VIEW` : ''}</p>
            <h2>Kitchen Display</h2>
            <p className="kitchen-subtitle">Live preparation queue across POS and online orders</p>
          </div>
        </div>
        <div className="kitchen-header-actions">
          <span className="kitchen-live-pill"><i aria-hidden="true" />Auto-refresh 12s</span>
          <button type="button" className="kitchen-refresh-btn" onClick={load} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'kitchen-spinning' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {loading && <p className="kitchen-state" role="status">Loading…</p>}
      {error && (
        <p className="kitchen-state kitchen-state-error" role="alert">
          <AlertCircle size={17} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
      {tickets.length === 0 && !loading && <p className="kitchen-state">No active orders.</p>}

      <div className="kitchen-columns">
        {['INCOMING', 'PREPARING', 'READY'].map((stage) => {
          const stageTickets = tickets.filter((t) => t.stage === stage);
          const meta = STAGE_META[stage];
          return (
            <section key={stage} aria-label={`${meta.label} kitchen tickets`}>
              <div className="kitchen-column-head">
                <h3>{meta.label}</h3>
                <span className="kitchen-stage-count">{stageTickets.length}</span>
              </div>
              {stageTickets.length === 0 ? (
                <p className="kitchen-stage-empty">{meta.empty}</p>
              ) : stageTickets.map((t) => (
                <article key={t.id} className={t.priority === 'HIGH' ? 'high-priority' : ''}>
                  <header className="kitchen-ticket-head">
                    <span className="kitchen-order-id">#{t.orderNumber}</span>
                    <div className="kitchen-badges">
                      <span className={`kitchen-badge kitchen-badge-channel${t.channel === 'POS' ? ' is-pos' : ''}`}>
                        {t.channel}
                      </span>
                      <span className="kitchen-badge kitchen-badge-fulfillment">{t.fulfillment}</span>
                    </div>
                  </header>
                  <ul className="kitchen-ticket-items">
                    {t.items.map((i, idx) => (
                      <li key={idx}>
                        <span>{i.name}</span>
                        <span className="kitchen-item-qty">× {i.quantity}</span>
                      </li>
                    ))}
                  </ul>
                  {t.specialInstructions && (
                    <p className="kitchen-instructions">
                      <strong>Preparation Note</strong>
                      {t.specialInstructions}
                    </p>
                  )}
                  <div className="kitchen-ticket-meta">
                    <p className="kitchen-timer">
                      <Clock3 size={13} aria-hidden="true" />
                      <span>Wait {formatWait(t.waitElapsedSeconds)}</span>
                    </p>
                    {canSetPriority && <button
                      type="button"
                      className={`kitchen-priority-btn${t.priority === 'HIGH' ? ' is-high' : ''}`}
                      onClick={() => togglePriority(t)}
                      aria-pressed={t.priority === 'HIGH'}
                    >
                      <Flame size={13} aria-hidden="true" />
                      <span>{t.priority}</span>
                    </button>}
                  </div>
                  <div className="kitchen-ticket-actions">
                    {stage === 'INCOMING' && (
                      <button type="button" className="kitchen-stage-btn" onClick={() => act(t.id, 'PREPARING')}>
                        Start Preparing
                      </button>
                    )}
                    {stage === 'PREPARING' && (
                      <button type="button" className="kitchen-stage-btn is-ready" onClick={() => act(t.id, 'READY')}>
                        Mark Ready
                      </button>
                    )}
                    {stage === 'READY' && (
                      <button type="button" className="kitchen-stage-btn is-complete" onClick={() => act(t.id, 'COMPLETED')}>
                        Complete
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </section>
          );
        })}
      </div>

      {canSeeHistory && <section className="kitchen-history" aria-label="Completed kitchen order history">
        <div className="kitchen-history-head">
          <h3><History size={17} aria-hidden="true" />Completed History</h3>
          <span>{history.length} recent</span>
        </div>
        {history.length === 0 ? (
          <p className="kitchen-stage-empty">No completed orders in recent history.</p>
        ) : (
          <div className="kitchen-history-list">
            {history.map((h) => (
              <div className="kitchen-history-item" key={h.id}>
                <span>#{h.orderNumber}</span>
                <span className={`kitchen-badge kitchen-badge-channel${h.channel === 'POS' ? ' is-pos' : ''}`}>
                  <CheckCircle2 size={12} aria-hidden="true" />
                  {h.channel}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>}
    </div>
  );
}

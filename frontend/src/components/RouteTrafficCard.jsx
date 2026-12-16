import React from 'react';
import { Route, AlertCircle, Gauge } from 'lucide-react';

export default function RouteTrafficCard({
  analysis,
  selectedRouteIndex = 0,
  onSelectRoute,
  accentColor = '#2563eb',
  routeConfirmed = false,
  actionMode = 'inspect', // 'driver' | 'customer' | 'inspect'
  selectable = true
}) {
  if (!analysis) return null;

  const routesList = analysis.allRoutes?.length ? analysis.allRoutes : [analysis];
  const activeRoute = routesList[selectedRouteIndex] || routesList[0];

  return (
    <div className="card" style={{ borderLeft: `4px solid ${accentColor}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.65rem' }}>
        <h3 className="card-title" style={{ margin: 0 }}>
          <Route size={18} color={accentColor} />{' '}
          {actionMode === 'driver'
            ? 'ML Route Prediction — Select & Share Route'
            : actionMode === 'customer'
            ? 'Driver-Selected ML Route & Traffic Analysis'
            : 'All Routes & Traffic Zone Analysis'}
        </h3>
        <span className="badge badge-slate" style={{ fontSize: '0.7rem' }}>
          {analysis.source}
        </span>
      </div>

      {/* All Routes Selector (Free + Moderate + Heavy Traffic Corridors) */}
      <div style={{ marginBottom: '0.85rem' }}>
        <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '0.4rem' }}>
          {actionMode === 'driver'
            ? 'Click a route below to select & sync it to Customer Mode (click another anytime to reallocate)'
            : actionMode === 'customer'
            ? 'ML-predicted corridors — automatically updated when Driver selects or changes route'
            : 'All Predicted & Traffic Corridors (Click to inspect on map)'}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          {routesList.map((r, idx) => {
            const isSelected = idx === selectedRouteIndex;
            const trafficBadge =
              r.heavyCount > 0 ? 'badge-red' : r.moderateCount > 0 ? 'badge-amber' : 'badge-green';
            const trafficLabel =
              r.heavyCount > 0
                ? `${r.heavyCount} Heavy`
                : r.moderateCount > 0
                ? `${r.moderateCount} Moderate`
                : 'Free Flow';

            return (
              <button
                key={idx}
                type="button"
                disabled={!selectable}
                onClick={() => selectable && onSelectRoute && onSelectRoute(idx)}
                style={{
                  textAlign: 'left',
                  padding: '0.6rem 0.75rem',
                  borderRadius: '10px',
                  border: isSelected ? `2px solid ${accentColor}` : '1px solid #e2e8f0',
                  background: isSelected ? (accentColor === '#dc2626' ? '#fef2f2' : '#eff6ff') : '#ffffff',
                  cursor: selectable ? 'pointer' : 'default',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                  opacity: !selectable && !isSelected ? 0.78 : 1
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.84rem', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                    <span>Route {idx + 1}: {r.routeLabel || 'Road Corridor'}</span>
                    {r.isFastest && (
                      <span className="badge badge-blue" style={{ fontSize: '0.66rem' }}>
                        ML FASTEST
                      </span>
                    )}
                    {isSelected && routeConfirmed && (
                      <span className="badge badge-green" style={{ fontSize: '0.66rem' }}>
                        {actionMode === 'customer' ? 'DRIVER ACTIVE' : 'SHARED WITH CUSTOMER'}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px' }}>
                    {r.roadDistanceKm} km · Base {r.baseEtaMinutes}m + {r.trafficDelayMinutes}m traffic delay
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <span className={`badge ${trafficBadge}`} style={{ fontSize: '0.7rem' }}>
                    {trafficLabel}
                  </span>
                  <span style={{ fontWeight: 800, fontSize: '0.92rem', color: accentColor }}>
                    {r.predictedEtaMinutes} min
                  </span>
                  {actionMode === 'driver' && (
                    <span
                      className={`badge ${isSelected && routeConfirmed ? 'badge-green' : 'badge-red'}`}
                      style={{ fontSize: '0.68rem' }}
                    >
                      {isSelected && routeConfirmed ? 'Selected ✓' : routeConfirmed ? 'Reallocate' : 'Select Route'}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.6rem', marginBottom: '0.8rem' }}>
        <div style={{ background: '#f8fafc', padding: '0.6rem', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b' }}>SELECTED ETA</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: accentColor }}>
            {activeRoute.predictedEtaMinutes} min
          </div>
          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
            {activeRoute.baseEtaMinutes}m base + {activeRoute.trafficDelayMinutes}m traffic
          </div>
        </div>

        <div style={{ background: '#f8fafc', padding: '0.6rem', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b' }}>ROAD DISTANCE</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a' }}>
            {activeRoute.roadDistanceKm} km
          </div>
          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Route {selectedRouteIndex + 1}</div>
        </div>

        <div style={{ background: '#f8fafc', padding: '0.6rem', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b' }}>TRAFFIC ZONES</div>
          <div style={{ fontSize: '1.25rem', fontWeight: 800, color: activeRoute.trafficZones?.length ? '#dc2626' : '#16a34a' }}>
            {activeRoute.trafficZones?.length || 0}
          </div>
          <div style={{ fontSize: '0.7rem', color: '#64748b' }}>Hotspots on route</div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.82rem', fontWeight: 600, color: '#334155', marginBottom: '0.7rem' }}>
        <AlertCircle size={15} color={activeRoute.trafficDelayMinutes > 0 ? '#d97706' : '#16a34a'} />
        {activeRoute.congestionSummary}
      </div>

      <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '0.4rem' }}>
        Road Segments on Route {selectedRouteIndex + 1}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', maxHeight: '165px', overflowY: 'auto' }}>
        {(activeRoute.trafficSegments || []).map((seg) => {
          const badgeClass =
            seg.level === 'HEAVY' ? 'badge-red' : seg.level === 'MODERATE' ? 'badge-amber' : 'badge-green';
          return (
            <div
              key={seg.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.5rem',
                fontSize: '0.78rem',
                padding: '0.38rem 0.55rem',
                borderRadius: '8px',
                background: '#f8fafc',
                border: '1px solid #e2e8f0'
              }}
            >
              <span style={{ fontWeight: 600, color: '#0f172a' }}>{seg.streetName}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                <span style={{ color: '#64748b', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                  <Gauge size={12} /> {seg.speedKmh} km/h
                </span>
                <span className={`badge ${badgeClass}`} style={{ fontSize: '0.68rem' }}>
                  {seg.level}{seg.confidence ? ` (${seg.confidence}%)` : ''}{seg.delayMin > 0 ? ` +${seg.delayMin}m` : ''}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

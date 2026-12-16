import React, { useEffect, useState } from 'react';
import { Hospital as HospitalIcon, Route as RouteIcon, Navigation, CheckCircle2 } from 'lucide-react';
import { calculateDistanceKm } from '../utils/xaiEngine';
import { analyzePredictedRoute } from '../utils/trafficRouter';
import LiveMap from './LiveMap';

export default function HospitalRoutesExplorer({
  hospitals = [],
  originLat,
  originLng,
  originLabel = 'Pickup Location',
  severity = 'CRITICAL',
  assignedHospitalId = null,
  preferredHospitalId = null,
  onSelectPreferredHospital = null
}) {
  const [inspectHospitalId, setInspectHospitalId] = useState(assignedHospitalId || null);
  const [routeResult, setRouteResult] = useState(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (assignedHospitalId && !inspectHospitalId) {
      setInspectHospitalId(assignedHospitalId);
    }
  }, [assignedHospitalId, inspectHospitalId]);

  const allSorted = [...hospitals]
    .map((h) => ({
      ...h,
      straightKm:
        originLat != null && originLng != null
          ? calculateDistanceKm(originLat, originLng, h.lat, h.lng)
          : null
    }))
    .sort((a, b) => (a.straightKm ?? 999) - (b.straightKm ?? 999));

  // If nearby hospitals exist around the customer's detected location, hide distant fallback seed hospitals
  const hasNearby = allSorted.some((h) => h.straightKm != null && h.straightKm <= 25);
  const sortedHospitals = hasNearby
    ? allSorted.filter((h) => h.straightKm == null || h.straightKm <= 25 || Number(h.id) === Number(assignedHospitalId))
    : allSorted;

  const inspectedHospital =
    sortedHospitals.find((h) => Number(h.id) === Number(inspectHospitalId)) || null;

  useEffect(() => {
    if (inspectHospitalId && !sortedHospitals.some((h) => Number(h.id) === Number(inspectHospitalId))) {
      setInspectHospitalId(assignedHospitalId || null);
    }
  }, [sortedHospitals.length, originLat, originLng, assignedHospitalId, inspectHospitalId]);

  useEffect(() => {
    if (!inspectedHospital || originLat == null || originLng == null) {
      setRouteResult(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    analyzePredictedRoute(originLat, originLng, inspectedHospital.lat, inspectedHospital.lng, severity).then((res) => {
      if (!cancelled) {
        setRouteResult(res);
        setSelectedIdx(0);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [inspectedHospital?.id, originLat, originLng, severity]);

  if (!hospitals.length) return null;

  const routes = routeResult?.allRoutes || [];
  const chosenRoute = routes[selectedIdx] || routes[0];

  return (
    <div className="card" style={{ borderTop: '4px solid #7c3aed', marginTop: '1.1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.65rem' }}>
        <h3 className="card-title" style={{ margin: 0 }}>
          <HospitalIcon size={18} color="#7c3aed" /> Hospitals Near You ({sortedHospitals.length}) — Routes &amp; Distances
        </h3>
        <span className="badge badge-purple" style={{ fontSize: '0.72rem' }}>
          From {originLabel}
        </span>
      </div>
      <p style={{ fontSize: '0.82rem', color: '#475569', marginTop: 0, marginBottom: '0.85rem' }}>
        Select any hospital below to view all possible road corridors, exact distances (km), and traffic-aware arrival times.
      </p>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '0.65rem', marginBottom: '0.9rem' }}>
        {sortedHospitals.map((h) => {
          const isInspected = Number(h.id) === Number(inspectedHospital?.id);
          const isAssigned = Number(h.id) === Number(assignedHospitalId);
          const isPreferred = Number(h.id) === Number(preferredHospitalId);

          return (
            <div
              key={h.id}
              style={{
                padding: '0.75rem',
                borderRadius: '11px',
                border: isInspected ? '2px solid #7c3aed' : '1px solid #e2e8f0',
                background: isInspected ? '#f5f3ff' : '#f8fafc',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '0.5rem'
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.4rem' }}>
                  <div style={{ fontWeight: 800, fontSize: '0.86rem', color: '#0f172a' }}>{h.name}</div>
                  {h.straightKm != null && (
                    <span className="badge badge-blue" style={{ fontSize: '0.68rem', whiteSpace: 'nowrap' }}>
                      {h.straightKm} km
                    </span>
                  )}
                </div>
                <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '0.2rem' }}>{h.address}</div>
                <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
                  <span className="badge badge-purple" style={{ fontSize: '0.66rem' }}>{h.traumaLevel}</span>
                  <span className="badge badge-green" style={{ fontSize: '0.66rem' }}>ER: {h.availableErBeds} | ICU: {h.availableIcuBeds}</span>
                  {isAssigned && <span className="badge badge-blue" style={{ fontSize: '0.66rem' }}>Assigned</span>}
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`btn ${isInspected ? 'btn-admin' : 'btn-outline'}`}
                  style={{ fontSize: '0.74rem', padding: '0.38rem 0.65rem', flex: 1 }}
                  onClick={() => setInspectHospitalId(h.id)}
                >
                  <RouteIcon size={13} /> {isInspected ? 'Viewing Routes' : 'Routes & Distances'}
                </button>
                {onSelectPreferredHospital && (
                  <button
                    type="button"
                    className={`btn ${isPreferred ? 'btn-customer' : 'btn-outline'}`}
                    style={{ fontSize: '0.74rem', padding: '0.38rem 0.6rem' }}
                    onClick={() => onSelectPreferredHospital(isPreferred ? null : h.id)}
                  >
                    {isPreferred ? (
                      <>
                        <CheckCircle2 size={13} /> Chosen
                      </>
                    ) : (
                      'Reach Here'
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {inspectedHospital && (
        <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '0.85rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.55rem' }}>
            <div style={{ fontWeight: 800, fontSize: '0.88rem', color: '#4c1d95', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <Navigation size={15} /> Possible Routes to {inspectedHospital.name}
            </div>
            {loading && <span className="badge badge-slate">Calculating ML road corridors...</span>}
          </div>

          {routes.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.5rem', marginBottom: '0.8rem' }}>
              {routes.map((r, idx) => {
                const active = idx === selectedIdx;
                const badgeClass =
                  r.heavyCount > 0 ? 'badge-red' : r.moderateCount > 0 ? 'badge-amber' : 'badge-green';
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedIdx(idx)}
                    style={{
                      textAlign: 'left',
                      padding: '0.55rem 0.7rem',
                      borderRadius: '9px',
                      border: active ? '2px solid #7c3aed' : '1px solid #cbd5e1',
                      background: active ? '#f5f3ff' : '#ffffff',
                      cursor: 'pointer'
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: '0.8rem', color: '#0f172a' }}>
                      Route {idx + 1}: {r.routeLabel}{' '}
                      {r.isFastest && <span className="badge badge-blue" style={{ fontSize: '0.62rem' }}>FASTEST</span>}
                    </div>
                    <div style={{ fontSize: '0.76rem', color: '#334155', marginTop: '3px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span><strong>{r.roadDistanceKm} km</strong> · {r.predictedEtaMinutes} min</span>
                      <span className={`badge ${badgeClass}`} style={{ fontSize: '0.64rem' }}>
                        {r.heavyCount > 0 ? `${r.heavyCount} Heavy` : r.moderateCount > 0 ? `${r.moderateCount} Moderate` : 'Clear'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {chosenRoute && (
            <LiveMap
              pickup={{ lat: originLat, lng: originLng, label: originLabel }}
              hospitals={[inspectedHospital]}
              allRoutes={routes}
              selectedRouteIndex={selectedIdx}
              onSelectRoute={setSelectedIdx}
              trafficSegments={chosenRoute.trafficSegments || []}
              trafficZones={routeResult?.allTrafficZones || chosenRoute.trafficZones || []}
              telemetry={{
                startTime: new Date().toISOString(),
                etaMinutes: chosenRoute.predictedEtaMinutes,
                speedKmh: chosenRoute.trafficSegments?.[0]?.speedKmh || 38,
                distanceKm: chosenRoute.roadDistanceKm
              }}
              routeColor="#7c3aed"
              height="300px"
            />
          )}
        </div>
      )}
    </div>
  );
}

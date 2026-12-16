import React, { useEffect, useRef } from 'react';
import L from 'leaflet';

function formatClock(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatArrivalFromEta(etaMinutes) {
  if (etaMinutes == null || Number.isNaN(Number(etaMinutes))) return null;
  const arrival = new Date(Date.now() + Number(etaMinutes) * 60000);
  return arrival.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function createPinIcon(bg, label) {
  return L.divIcon({
    className: 'resq-custom-pin',
    html: `<div style="
      background:${bg};
      color:#fff;
      font-weight:700;
      font-size:11px;
      padding:4px 8px;
      border-radius:999px;
      border:2px solid #ffffff;
      box-shadow:0 3px 10px rgba(15,23,42,0.35);
      white-space:nowrap;
      transform:translate(-50%,-50%);
    ">${label}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
}

function getOperationalStatus(amb) {
  const isDispatched = amb.status === 'DISPATCHED';
  if (isDispatched) return 'DISPATCHED';
  if (amb.status === 'MAINTENANCE') return 'MAINTENANCE';
  const driverOffline = amb.driver?.status === 'OFFLINE' || !amb.driver;
  return driverOffline ? 'UNAVAILABLE' : 'AVAILABLE';
}

function createAnimatedAmbulanceIcon(amb, telemetry = null) {
  const speed = Number(amb.currentSpeedKmh ?? telemetry?.speedKmh ?? 0);
  const opStatus = getOperationalStatus(amb);
  const isDispatched = opStatus === 'DISPATCHED';
  const isAvailable = opStatus === 'AVAILABLE';
  const isUnavailable = opStatus === 'UNAVAILABLE' || opStatus === 'MAINTENANCE';
  const isMoving = speed > 0;
  const accent = isDispatched ? '#dc2626' : isAvailable ? '#059669' : '#64748b';
  const speedText = isMoving ? `${Math.round(speed)} km/h` : isDispatched ? 'IDLE (0 km/h)' : opStatus;

  return L.divIcon({
    className: 'resq-custom-amb-pin',
    html: `<div class="resq-amb-marker-root">
      ${!isUnavailable ? `<div class="resq-amb-halo ${!isDispatched ? 'is-available' : ''}"></div>` : ''}
      <div class="resq-amb-svg-wrap ${isMoving ? 'is-moving' : ''}" style="${isUnavailable ? 'opacity:0.72;' : ''}">
        <svg width="46" height="32" viewBox="0 0 64 44" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="20" y="3" width="10" height="5" rx="2.5" class="${!isUnavailable ? 'resq-amb-siren-light' : ''}" fill="${isUnavailable ? '#94a3b8' : '#ef4444'}"/>
          <path d="M6 12C6 9.79 7.79 8 10 8H38C40.21 8 42 9.79 42 12V32H6V12Z" fill="#FFFFFF" stroke="#0F172A" stroke-width="2.2"/>
          <path d="M42 14H50.5C52.2 14 53.7 14.9 54.5 16.3L58 22.5V32H42V14Z" fill="#F8FAFC" stroke="#0F172A" stroke-width="2.2"/>
          <path d="M44.5 16.5H50.2L54.2 22.5H44.5V16.5Z" fill="#93C5FD" stroke="#1E3A8A" stroke-width="1.2"/>
          <rect x="7.5" y="23" width="33" height="4" fill="${accent}"/>
          <rect x="21" y="12" width="4" height="10" rx="1" fill="#DC2626"/>
          <rect x="18" y="15" width="10" height="4" rx="1" fill="#DC2626"/>
          <circle cx="17" cy="34" r="5.5" fill="#1E293B" stroke="#FFFFFF" stroke-width="1.8"/>
          <circle cx="17" cy="34" r="2" fill="#CBD5E1"/>
          <circle cx="49" cy="34" r="5.5" fill="#1E293B" stroke="#FFFFFF" stroke-width="1.8"/>
          <circle cx="49" cy="34" r="2" fill="#CBD5E1"/>
          <circle cx="57" cy="27" r="2" fill="#FACC15"/>
        </svg>
      </div>
      <div class="resq-amb-tag" style="border-color:${accent};background:${isUnavailable ? 'rgba(71,85,105,0.92)' : 'rgba(15,23,42,0.92)'};">
        ${amb.vehicleNumber} · ${speedText}
      </div>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });
}

export default function LiveMap({
  center = [12.9716, 77.5946],
  pickup,
  dispatchOrigin = null,
  ambulances = [],
  hospitals = [],
  routePoints = [],
  routes = [],
  allRoutes = [],
  selectedRouteIndex = 0,
  trafficSegments = [],
  trafficZones = [],
  telemetry = null,
  routeColor = '#2563eb',
  onMapClick,
  onSelectRoute,
  height = '430px'
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerGroupRef = useRef(null);
  const onClickRef = useRef(onMapClick);
  const onSelectRouteRef = useRef(onSelectRoute);

  useEffect(() => {
    onClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onSelectRouteRef.current = onSelectRoute;
  }, [onSelectRoute]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current).setView(center, 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    map.on('click', (e) => {
      if (onClickRef.current) {
        onClickRef.current(
          Math.round(e.latlng.lat * 100000) / 100000,
          Math.round(e.latlng.lng * 100000) / 100000
        );
      }
    });

    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const bounds = [];

    // 1. Traffic Congestion Zones across all routes (Red/Amber shaded overlays)
    trafficZones.forEach((zone) => {
      const zoneColor = zone.level === 'HEAVY' ? '#dc2626' : '#f59e0b';
      L.circle([zone.lat, zone.lng], {
        radius: zone.radiusMeters || 200,
        color: zoneColor,
        weight: 1.5,
        fillColor: zoneColor,
        fillOpacity: zone.level === 'HEAVY' ? 0.24 : 0.14
      })
        .bindPopup(
          `<strong>${zone.level} Traffic Zone</strong><br/>${zone.areaName}<br/>Est. delay: +${zone.delayMin} min`
        )
        .addTo(group);
    });

    // 2. Render ALL routes including congested alternates with their traffic segment colors
    const drawRouteSegments = (routeObj, isSelected) => {
      const segs = routeObj.trafficSegments || [];
      segs.forEach((seg) => {
        if (!seg.coords || seg.coords.length < 2) return;
        const casing = L.polyline(seg.coords, {
          color: isSelected ? '#0f172a' : '#334155',
          weight: isSelected ? 9 : 6,
          opacity: isSelected ? 0.45 : 0.25,
          lineCap: 'round',
          lineJoin: 'round'
        }).addTo(group);

        const line = L.polyline(seg.coords, {
          color: seg.color,
          weight: isSelected ? 5.5 : 4,
          opacity: isSelected ? 0.98 : 0.72,
          lineCap: 'round',
          lineJoin: 'round'
        })
          .bindPopup(
            `<strong>${routeObj.routeLabel || `Route ${routeObj.routeIndex + 1}`}</strong> ${
              routeObj.isFastest ? '(Fastest Predicted)' : '(Traffic Alternate)'
            }<br/>Street: ${seg.streetName}<br/>Traffic: <b>${seg.level}</b> (~${seg.speedKmh} km/h)${
              seg.delayMin > 0 ? `<br/>Segment Delay: +${seg.delayMin} min` : ''
            }<br/>Route Total: ${routeObj.predictedEtaMinutes} min (${routeObj.roadDistanceKm} km)`
          )
          .addTo(group);

        if (onSelectRouteRef.current) {
          casing.on('click', () => onSelectRouteRef.current(routeObj.routeIndex));
          line.on('click', () => onSelectRouteRef.current(routeObj.routeIndex));
        }

        seg.coords.forEach((pt) => bounds.push(pt));
      });
    };

    if (allRoutes.length > 0) {
      // Draw unselected routes first (so congested routes are clearly visible underneath)
      allRoutes.forEach((r, idx) => {
        if (idx !== selectedRouteIndex) drawRouteSegments(r, false);
      });
      // Draw selected/primary route on top
      const selected = allRoutes[selectedRouteIndex] || allRoutes[0];
      if (selected) drawRouteSegments(selected, true);
    } else if (trafficSegments.length > 0) {
      drawRouteSegments(
        { routeIndex: 0, routeLabel: 'Predicted Route', isFastest: true, trafficSegments },
        true
      );
    } else if (routePoints.length >= 2) {
      L.polyline(routePoints, {
        color: routeColor,
        weight: 4,
        dashArray: '8 6',
        opacity: 0.9
      }).addTo(group);
    }

    routes.forEach((pts) => {
      if (Array.isArray(pts) && pts.length >= 2) {
        L.polyline(pts, {
          color: routeColor,
          weight: 3.5,
          dashArray: '8 6',
          opacity: 0.85
        }).addTo(group);
      }
    });

    // 3. Markers (Dispatch Origin, Pickup, Ambulances, Hospitals)
    if (
      dispatchOrigin &&
      dispatchOrigin.lat != null &&
      dispatchOrigin.lng != null &&
      (!pickup || Math.hypot(dispatchOrigin.lat - pickup.lat, dispatchOrigin.lng - pickup.lng) > 0.0015)
    ) {
      const sm = L.marker([dispatchOrigin.lat, dispatchOrigin.lng], {
        icon: createPinIcon('#0f766e', 'Start Base')
      }).bindPopup(`<strong>🚑 Start Dispatch Base</strong><br/>${dispatchOrigin.label || 'Specific Station Base'}<br/>${dispatchOrigin.lat}, ${dispatchOrigin.lng}`);
      sm.addTo(group);
      bounds.push([dispatchOrigin.lat, dispatchOrigin.lng]);
    }

    if (pickup && pickup.lat != null && pickup.lng != null) {
      const m = L.marker([pickup.lat, pickup.lng], {
        icon: createPinIcon('#2563eb', pickup.label || 'Patient')
      }).bindPopup(`<strong>${pickup.label || 'Emergency Pickup'}</strong><br/>${pickup.lat}, ${pickup.lng}`);
      m.addTo(group);
      bounds.push([pickup.lat, pickup.lng]);
    }

    ambulances.forEach((amb) => {
      if (amb.currentLat == null || amb.currentLng == null) return;
      const opStatus = getOperationalStatus(amb);
      const ambSpeed = Math.round(Number(amb.currentSpeedKmh ?? telemetry?.speedKmh ?? 0));
      const etaLabel =
        telemetry?.etaMinutes != null
          ? `${telemetry.etaMinutes} min (~${formatArrivalFromEta(telemetry.etaMinutes)})`
          : '—';
      const startLabel = telemetry?.startTime ? formatClock(telemetry.startTime) : '—';
      const m = L.marker([amb.currentLat, amb.currentLng], {
        icon: createAnimatedAmbulanceIcon(amb, telemetry)
      }).bindPopup(
        `<strong>🚑 ${amb.vehicleNumber}</strong> (${amb.ambulanceType})<br/>
        Status: <b>${opStatus}</b>${opStatus === 'UNAVAILABLE' ? ' (Driver Offline)' : ''}${amb.driver ? `<br/>Driver: ${amb.driver.fullName}` : ''}<br/>
        Speed: <b>${ambSpeed} km/h</b><br/>
        Start Time: <b>${startLabel}</b><br/>
        Est. Arrival: <b>${etaLabel}</b>`
      );
      m.addTo(group);
      bounds.push([amb.currentLat, amb.currentLng]);
    });

    hospitals.forEach((hosp) => {
      if (hosp.lat == null || hosp.lng == null) return;
      const m = L.marker([hosp.lat, hosp.lng], {
        icon: createPinIcon('#7c3aed', `H: ${hosp.name.split(' ')[0]}`)
      }).bindPopup(
        `<strong>${hosp.name}</strong><br/>${hosp.traumaLevel} | ER Beds: ${hosp.availableErBeds}`
      );
      m.addTo(group);
      bounds.push([hosp.lat, hosp.lng]);
    });

    if (bounds.length >= 2) {
      map.fitBounds(bounds, { padding: [45, 45], maxZoom: 15 });
    } else if (bounds.length === 1) {
      map.setView(bounds[0], 14);
    } else if (Array.isArray(center) && center.length === 2) {
      map.setView(center, 13);
    }
  }, [center, pickup, dispatchOrigin, ambulances, hospitals, routePoints, routes, allRoutes, selectedRouteIndex, trafficSegments, trafficZones, telemetry, routeColor]);

  const showLegend = allRoutes.length > 0 || trafficSegments.length > 0 || trafficZones.length > 0;
  const arrivalClock = telemetry?.etaMinutes != null ? formatArrivalFromEta(telemetry.etaMinutes) : null;
  const startClock = telemetry?.startTime ? formatClock(telemetry.startTime) : null;
  const liveSpeed = Math.round(Number(telemetry?.speedKmh ?? ambulances[0]?.currentSpeedKmh ?? 0));

  return (
    <div style={{ position: 'relative' }}>
      <div ref={containerRef} className="map-wrapper" style={{ height }} />
      {telemetry && (
        <div
          style={{
            position: 'absolute',
            top: '12px',
            right: '12px',
            zIndex: 820,
            background: 'rgba(15, 23, 42, 0.9)',
            backdropFilter: 'blur(8px)',
            color: '#ffffff',
            padding: '0.55rem 0.8rem',
            borderRadius: '11px',
            border: '1px solid rgba(255,255,255,0.18)',
            boxShadow: '0 6px 18px rgba(15,23,42,0.35)',
            display: 'flex',
            alignItems: 'center',
            gap: '0.85rem',
            flexWrap: 'wrap',
            maxWidth: 'calc(100% - 64px)',
            fontSize: '0.75rem'
          }}
        >
          <div>
            <div style={{ fontSize: '0.62rem', color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase' }}>
              Start Time
            </div>
            <div style={{ fontWeight: 800, color: '#e2e8f0' }}>{startClock || 'Pending'}</div>
          </div>
          <div style={{ width: 1, height: 24, background: 'rgba(255,255,255,0.16)' }} />
          <div>
            <div style={{ fontSize: '0.62rem', color: '#93c5fd', fontWeight: 700, textTransform: 'uppercase' }}>
              Est. Arrival (ETA)
            </div>
            <div style={{ fontWeight: 800, color: '#ffffff' }}>
              {telemetry.etaMinutes != null ? `${telemetry.etaMinutes} min` : '—'}
              {arrivalClock ? ` (~${arrivalClock})` : ''}
            </div>
          </div>
          <div style={{ width: 1, height: 24, background: 'rgba(255,255,255,0.16)' }} />
          <div>
            <div style={{ fontSize: '0.62rem', color: '#86efac', fontWeight: 700, textTransform: 'uppercase' }}>
              Vehicle Speed
            </div>
            <div style={{ fontWeight: 800, color: liveSpeed > 0 ? '#4ade80' : '#fde047' }}>
              {liveSpeed} km/h
            </div>
          </div>
          {telemetry.distanceKm != null && (
            <>
              <div style={{ width: 1, height: 24, background: 'rgba(255,255,255,0.16)' }} />
              <div>
                <div style={{ fontSize: '0.62rem', color: '#cbd5e1', fontWeight: 700, textTransform: 'uppercase' }}>
                  Route Dist.
                </div>
                <div style={{ fontWeight: 800, color: '#ffffff' }}>{telemetry.distanceKm} km</div>
              </div>
            </>
          )}
        </div>
      )}
      {showLegend && (
        <div
          style={{
            position: 'absolute',
            left: '12px',
            bottom: '12px',
            zIndex: 800,
            background: 'rgba(15, 23, 42, 0.9)',
            color: '#ffffff',
            padding: '0.45rem 0.75rem',
            borderRadius: '10px',
            fontSize: '0.73rem',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '0.75rem',
            flexWrap: 'wrap',
            boxShadow: '0 4px 12px rgba(15,23,42,0.3)'
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <span style={{ width: 10, height: 10, borderRadius: 99, background: '#16a34a', display: 'inline-block' }} /> Free / Clear
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <span style={{ width: 10, height: 10, borderRadius: 99, background: '#f59e0b', display: 'inline-block' }} /> Moderate Traffic
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <span style={{ width: 10, height: 10, borderRadius: 99, background: '#dc2626', display: 'inline-block' }} /> Heavy Traffic
          </span>
        </div>
      )}
    </div>
  );
}

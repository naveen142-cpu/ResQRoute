import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Navigation,
  Radio,
  Check,
  X,
  MapPin,
  Play,
  Square,
  Truck,
  Hospital as HospitalIcon,
  ExternalLink,
  RefreshCw,
  GitBranch,
  AlertTriangle
} from 'lucide-react';
import { api, getStationOffsetCoords, subscribeSimSync } from '../services/api';
import { getSharedTariffs, getTariffForAmbulance } from '../utils/billing';
import { analyzePredictedRoute, advanceCoordinateAlongRoute } from '../utils/trafficRouter';
import { calculateDistanceKm } from '../utils/xaiEngine';
import { detectLiveLocation, searchAddressCoordinates } from '../utils/locationHelper';
import LiveMap from './LiveMap';
import RouteTrafficCard from './RouteTrafficCard';
import EbillCard from './EbillCard';

function getSegmentSpeed(lat, lng, segments = []) {
  if (!Array.isArray(segments) || segments.length === 0) return 44;
  let best = segments[0];
  let bestDist = Infinity;
  for (const seg of segments) {
    const d = calculateDistanceKm(lat, lng, seg.midLat, seg.midLng);
    if (d < bestDist) {
      bestDist = d;
      best = seg;
    }
  }
  const base = Number(best?.speedKmh || 42);
  const jitter = Math.round(((Math.sin(lat * 1000 + lng * 1000) + 1) * 0.5) * 4 - 2);
  return Math.max(10, base + jitter);
}

function formatTimeShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatArrivalClock(etaMin) {
  if (etaMin == null || Number.isNaN(Number(etaMin))) return '—';
  return new Date(Date.now() + Number(etaMin) * 60000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function DriverMode({ session }) {
  const [drivers, setDrivers] = useState([]);
  const [hospitals, setHospitals] = useState([]);
  const [selectedDriverId, setSelectedDriverId] = useState(session?.driverId || 1);
  const [dashboard, setDashboard] = useState(null);
  const [routeAnalysis, setRouteAnalysis] = useState(null);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [routeRefreshSeq, setRouteRefreshSeq] = useState(0);
  const [routeFeedback, setRouteFeedback] = useState('');
  const [locSyncMessage, setLocSyncMessage] = useState('');
  const [updatingLocation, setUpdatingLocation] = useState(false);
  const [pickingBaseOnMap, setPickingBaseOnMap] = useState(false);
  const [baseAddressQuery, setBaseAddressQuery] = useState('');
  const [predictingRoutes, setPredictingRoutes] = useState(false);
  const [simulatingDrive, setSimulatingDrive] = useState(false);
  const [simPausedForHospitalRoute, setSimPausedForHospitalRoute] = useState(false);
  const [hospitalAutoSelectSec, setHospitalAutoSelectSec] = useState(null);
  const [completedReceiptId, setCompletedReceiptId] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const simTimerRef = useRef(null);
  const simResumePendingRef = useRef(false);
  const lastRouteKeyRef = useRef(null);
  const activeRouteCoordsRef = useRef([]);
  const activeRouteSegmentsRef = useRef([]);
  const routeProgressIdxRef = useRef(0);
  const simTickBusyRef = useRef(false);

  const loadDrivers = useCallback(async () => {
    const list = await api.getDrivers();
    setDrivers(list);
    if (list.length > 0 && !list.find((d) => d.id === Number(selectedDriverId))) {
      setSelectedDriverId(list[0].id);
    }
  }, [selectedDriverId]);

  const loadDashboard = useCallback(async () => {
    if (!selectedDriverId) return;
    const [data, hosps] = await Promise.all([
      api.getDriverDashboard(selectedDriverId),
      api.getHospitals()
    ]);
    setDashboard(data);
    setHospitals(hosps || []);
  }, [selectedDriverId]);

  useEffect(() => {
    loadDrivers();
  }, [loadDrivers]);

  useEffect(() => {
    loadDashboard();
    const interval = setInterval(loadDashboard, 3000);
    const unsub = subscribeSimSync(loadDashboard);
    return () => {
      clearInterval(interval);
      unsub();
    };
  }, [loadDashboard]);

  useEffect(() => {
    return () => {
      if (simTimerRef.current) clearInterval(simTimerRef.current);
    };
  }, []);

  const driver = dashboard?.driver;
  const ambulance = dashboard?.ambulance;
  const assignedActive = (dashboard?.assignments || []).find(
    (a) => a.status !== 'COMPLETED' && a.status !== 'CANCELLED'
  );
  const pendingQueue = dashboard?.pendingRequests || [];
  const activeAssignment = assignedActive || pendingQueue[0] || null;
  const completedReceiptReq = completedReceiptId
    ? (dashboard?.assignments || []).find((a) => Number(a.id) === Number(completedReceiptId)) || null
    : null;

  useEffect(() => {
    if (!pendingQueue.some((p) => p.autoLoginAt)) return undefined;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [pendingQueue]);
  const currentRouteLeg =
    activeAssignment?.status === 'IN_TRANSIT_TO_HOSPITAL' && activeAssignment?.hospital
      ? 'TO_HOSPITAL'
      : 'TO_PICKUP';

  useEffect(() => {
    const routes = routeAnalysis?.allRoutes || [];
    const chosen = routes[selectedRouteIndex] || routes[0];
    activeRouteCoordsRef.current = chosen?.coords || [];
    activeRouteSegmentsRef.current = chosen?.trafficSegments || [];
    routeProgressIdxRef.current = 0;
  }, [routeAnalysis, selectedRouteIndex]);

  useEffect(() => {
    if (!ambulance || !activeAssignment) {
      lastRouteKeyRef.current = null;
      setRouteAnalysis(null);
      setRouteFeedback('');
      return;
    }

    const computeKey = `${activeAssignment.id}:${ambulance.id}:${currentRouteLeg}:${activeAssignment.pickupLat}:${activeAssignment.pickupLng}:${activeAssignment.hospital?.lat || ''}:${activeAssignment.hospital?.lng || ''}:${routeRefreshSeq}`;
    if (lastRouteKeyRef.current === computeKey) return;
    lastRouteKeyRef.current = computeKey;

    let cancelled = false;
    activeRouteCoordsRef.current = [];
    activeRouteSegmentsRef.current = [];
    routeProgressIdxRef.current = 0;
    const toHospital = currentRouteLeg === 'TO_HOSPITAL' && activeAssignment.hospital;
    const targetLat = toHospital ? activeAssignment.hospital.lat : activeAssignment.pickupLat;
    const targetLng = toHospital ? activeAssignment.hospital.lng : activeAssignment.pickupLng;

    setRouteAnalysis(null);
    setPredictingRoutes(true);
    analyzePredictedRoute(ambulance.currentLat, ambulance.currentLng, targetLat, targetLng, activeAssignment.severity).then((res) => {
      if (!cancelled) {
        setRouteAnalysis(res);
        setPredictingRoutes(false);
        if (
          activeAssignment.routeConfirmedByDriver &&
          activeAssignment.routeLeg === currentRouteLeg &&
          activeAssignment.selectedRouteIndex != null
        ) {
          setSelectedRouteIndex(activeAssignment.selectedRouteIndex);
        } else {
          setSelectedRouteIndex(0);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    ambulance?.id,
    ambulance?.currentLat,
    ambulance?.currentLng,
    activeAssignment?.id,
    activeAssignment?.pickupLat,
    activeAssignment?.pickupLng,
    activeAssignment?.hospital?.lat,
    activeAssignment?.hospital?.lng,
    activeAssignment?.routeConfirmedByDriver,
    activeAssignment?.routeLeg,
    activeAssignment?.selectedRouteIndex,
    currentRouteLeg,
    routeRefreshSeq
  ]);

  const handleSelectRoute = useCallback(async (routeIdx) => {
    if (!activeAssignment || !routeAnalysis) return;
    const routes = routeAnalysis.allRoutes?.length ? routeAnalysis.allRoutes : [routeAnalysis];
    const chosen = routes[routeIdx] || routes[0];
    if (!chosen) return;

    const wasConfirmed = Boolean(activeAssignment.routeConfirmedByDriver && activeAssignment.routeLeg === currentRouteLeg);
    const prevLabel = activeAssignment.selectedRouteLabel || `Route ${(activeAssignment.selectedRouteIndex ?? 0) + 1}`;
    const shouldResumeSim = Boolean(simResumePendingRef.current && currentRouteLeg === 'TO_HOSPITAL');

    setHospitalAutoSelectSec(null);
    setSelectedRouteIndex(routeIdx);
    activeRouteCoordsRef.current = chosen?.coords || [];
    activeRouteSegmentsRef.current = chosen?.trafficSegments || [];
    routeProgressIdxRef.current = 0;
    await api.selectRoute(activeAssignment.id, {
      routeIndex: routeIdx,
      routeLabel: chosen.routeLabel || `Route ${routeIdx + 1}`,
      selectedRoute: chosen,
      allRoutes: routes,
      routeLeg: currentRouteLeg
    });

    if (wasConfirmed && (activeAssignment.selectedRouteIndex !== routeIdx || prevLabel !== chosen.routeLabel)) {
      setRouteFeedback(`Route reallocated from ${prevLabel} → Route ${routeIdx + 1} (${chosen.routeLabel}). Customer Mode updated.`);
    } else {
      setRouteFeedback(`Route ${routeIdx + 1} (${chosen.routeLabel}) selected & synced to Customer Mode.`);
    }
    await loadDashboard();

    // If simulation was running and paused at pickup waiting for hospital route selection,
    // or if simulation is already active while the route was reallocated, move immediately along the chosen route.
    if (shouldResumeSim) {
      simResumePendingRef.current = false;
      setSimPausedForHospitalRoute(false);
      startGpsSimLoop();
    } else if (simTimerRef.current) {
      runSimStep();
    }
  }, [activeAssignment, routeAnalysis, currentRouteLeg, loadDashboard]);

  const handleToggleAvailability = async () => {
    if (!driver) return;
    const next = driver.status === 'ONLINE' ? 'OFFLINE' : 'ONLINE';
    const tabId = sessionStorage.getItem('resqroute_tab_id_v1');
    let loc = null;
    if (next === 'ONLINE') {
      loc = await detectLiveLocation({ allowIpFallback: true }).catch(() => null);
    }
    await api.updateDriverStatus(driver.id, next, tabId, loc?.lat ?? null, loc?.lng ?? null);
    if (loc) {
      setLocSyncMessage(`Synced live location (${loc.lat}, ${loc.lng}) & nearby hospitals on Go Online.`);
    }
    await loadDashboard();
  };

  const handleAccept = async () => {
    if (!activeAssignment || !driver) return;
    await api.acceptRequest(activeAssignment.id, driver.id);
    await loadDashboard();
  };

  const handleDecline = async () => {
    if (!activeAssignment || !driver) return;
    stopGpsSim();
    await api.declineRequest(activeAssignment.id, driver.id);
    await loadDashboard();
  };

  const handleStatusChange = async (status) => {
    if (!activeAssignment) return;
    if (status === 'COMPLETED' || status === 'CANCELLED') stopGpsSim();
    if (status === 'ARRIVED' && activeAssignment.hospital) {
      stopGpsSim();
      // Snap ambulance to pickup and auto-transition destination to the hospital
      if (ambulance) {
        await api.pushGps({
          ambulanceId: ambulance.id,
          emergencyRequestId: activeAssignment.id,
          lat: activeAssignment.pickupLat,
          lng: activeAssignment.pickupLng,
          speedKmh: 0
        });
      }
      await api.updateTripStatus(activeAssignment.id, 'IN_TRANSIT_TO_HOSPITAL');
      setRouteFeedback(
        `Arrived at Pickup! Destination switched to ${activeAssignment.hospital.name}. Choose your route to the hospital below.`
      );
      await loadDashboard();
      return;
    }
    await api.updateTripStatus(activeAssignment.id, status);
    if (status === 'COMPLETED') {
      setCompletedReceiptId(activeAssignment.id);
    }
    await loadDashboard();
  };

  const handleMarkBillPaid = async (reqId, method) => {
    await api.markBillPaid(reqId, method);
    await loadDashboard();
  };

  const pushRealGps = async () => {
    if (!ambulance) return;
    setUpdatingLocation(true);
    setLocSyncMessage('Detecting live location & scanning 5 km hospitals...');
    try {
      const loc = await detectLiveLocation({ allowIpFallback: true });
      if (!loc) {
        setLocSyncMessage('Unable to detect device GPS or network location.');
        return;
      }
      const dispatchPos = activeAssignment
        ? { lat: loc.lat, lng: loc.lng }
        : getStationOffsetCoords(loc.lat, loc.lng, Math.max(0, Number(ambulance.id) - 1));
      await api.pushGps({
        ambulanceId: ambulance.id,
        emergencyRequestId: activeAssignment?.id || null,
        lat: dispatchPos.lat,
        lng: dispatchPos.lng,
        speedKmh: loc.speedKmh ?? (activeAssignment ? 42 : 0),
        isCustomBase: false
      });
      const disc = await api.discoverNearbyHospitals(loc.lat, loc.lng, 5, driver?.id || null);
      await loadDashboard();
      setLocSyncMessage(
        `${loc.sourceLabel}: ${loc.lat}, ${loc.lng} · ${disc?.addedCount || 0} new hospitals added (${disc?.totalHospitals ?? hospitals.length} total)`
      );
    } finally {
      setUpdatingLocation(false);
    }
  };

  const setSpecificBaseSpot = async (lat, lng, label) => {
    if (!ambulance) return;
    setUpdatingLocation(true);
    try {
      await api.pushGps({
        ambulanceId: ambulance.id,
        emergencyRequestId: null,
        lat,
        lng,
        speedKmh: 0,
        isCustomBase: true,
        baseLabel: label
      });
      await api.discoverNearbyHospitals(lat, lng, 5, driver?.id || null);
      setPickingBaseOnMap(false);
      await loadDashboard();
      setLocSyncMessage(`Specific Dispatch Base set to ${label} (${lat}, ${lng})`);
    } finally {
      setUpdatingLocation(false);
    }
  };

  const handleSearchBaseSpot = async () => {
    if (baseAddressQuery.trim().length < 3 || !ambulance) return;
    setUpdatingLocation(true);
    try {
      const hit = await searchAddressCoordinates(baseAddressQuery);
      if (hit) {
        await setSpecificBaseSpot(hit.lat, hit.lng, hit.label.split(',')[0]);
      } else {
        setLocSyncMessage(`Could not find "${baseAddressQuery}" — try another landmark or pin on the map.`);
        setUpdatingLocation(false);
      }
    } catch (_) {
      setUpdatingLocation(false);
    }
  };

  const stopGpsSim = ({ preserveHospitalResume = false } = {}) => {
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }
    simTickBusyRef.current = false;
    setSimulatingDrive(false);
    simResumePendingRef.current = Boolean(preserveHospitalResume);
    setSimPausedForHospitalRoute(Boolean(preserveHospitalResume));
    setHospitalAutoSelectSec(preserveHospitalResume ? 3 : null);
  };

  const isRouteConfirmedForLeg = Boolean(
    activeAssignment?.routeConfirmedByDriver &&
      activeAssignment?.routeLeg === currentRouteLeg &&
      !predictingRoutes
  );

  const runSimStep = async () => {
    if (simTickBusyRef.current) return;
    simTickBusyRef.current = true;
    try {
      const latest = await api.getDriverDashboard(selectedDriverId);
      const amb = latest?.ambulance;
      const req = (latest?.assignments || []).find(
        (a) => a.status !== 'COMPLETED' && a.status !== 'CANCELLED'
      );
      if (!amb || !req) {
        stopGpsSim();
        return;
      }
      const leg = req.status === 'IN_TRANSIT_TO_HOSPITAL' && req.hospital ? 'TO_HOSPITAL' : 'TO_PICKUP';
      // Never move automatically without an explicitly selected route for the active leg
      if (!req.routeConfirmedByDriver || req.routeLeg !== leg) {
        stopGpsSim({ preserveHospitalResume: leg === 'TO_HOSPITAL' });
        return;
      }
      const targetLat = leg === 'TO_HOSPITAL' ? req.hospital.lat : req.pickupLat;
      const targetLng = leg === 'TO_HOSPITAL' ? req.hospital.lng : req.pickupLng;

      const stepResult = advanceCoordinateAlongRoute(
        amb.currentLat,
        amb.currentLng,
        activeRouteCoordsRef.current,
        [targetLat, targetLng],
        0.22,
        routeProgressIdxRef.current
      );
      if (stepResult && stepResult.nextIndex != null) {
        routeProgressIdxRef.current = stepResult.nextIndex;
      }
      if (!stepResult || stepResult.arrived) {
        const wasPickupLeg = leg !== 'TO_HOSPITAL';
        // Pause interval cleanly at pickup (preserving resume flag for hospital route choice) or stop at hospital
        stopGpsSim({ preserveHospitalResume: Boolean(wasPickupLeg && req.hospital) });
        routeProgressIdxRef.current = 0;

        let updatedStatus = req.status;
        if (stepResult) {
          const gpsResp = await api.pushGps({
            ambulanceId: amb.id,
            emergencyRequestId: req.id,
            lat: stepResult.lat,
            lng: stepResult.lng,
            speedKmh: 0
          });
          updatedStatus = gpsResp?.activeRequest?.status || updatedStatus;
        }
        if (wasPickupLeg && req.hospital && updatedStatus !== 'IN_TRANSIT_TO_HOSPITAL') {
          await api.updateTripStatus(req.id, 'IN_TRANSIT_TO_HOSPITAL');
        }
        if (wasPickupLeg && req.hospital) {
          setRouteFeedback(
            `Arrived at Pickup! Destination switched to ${req.hospital.name} — choose a route below to automatically resume driving to the hospital.`
          );
        } else if (!wasPickupLeg) {
          setRouteFeedback('Arrived at Hospital! Ready to complete patient handover.');
        }
        await loadDashboard();
        return;
      }
      const dynamicSpeed = getSegmentSpeed(stepResult.lat, stepResult.lng, activeRouteSegmentsRef.current);
      await api.pushGps({
        ambulanceId: amb.id,
        emergencyRequestId: req.id,
        lat: stepResult.lat,
        lng: stepResult.lng,
        speedKmh: dynamicSpeed
      });
      await loadDashboard();
    } finally {
      simTickBusyRef.current = false;
    }
  };

  const startGpsSimLoop = () => {
    if (simTimerRef.current) clearInterval(simTimerRef.current);
    setSimulatingDrive(true);
    setSimPausedForHospitalRoute(false);
    setHospitalAutoSelectSec(null);
    simResumePendingRef.current = false;
    runSimStep();
    simTimerRef.current = setInterval(runSimStep, 1500);
  };

  useEffect(() => {
    if (
      !simPausedForHospitalRoute ||
      currentRouteLeg !== 'TO_HOSPITAL' ||
      predictingRoutes ||
      !routeAnalysis?.allRoutes?.length ||
      (activeAssignment?.routeConfirmedByDriver && activeAssignment?.routeLeg === 'TO_HOSPITAL')
    ) {
      return undefined;
    }
    if (hospitalAutoSelectSec == null) {
      setHospitalAutoSelectSec(3);
      return undefined;
    }
    if (hospitalAutoSelectSec <= 0) {
      handleSelectRoute(0);
      return undefined;
    }
    const timer = setTimeout(() => {
      setHospitalAutoSelectSec((prev) => (prev == null ? null : prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [
    simPausedForHospitalRoute,
    hospitalAutoSelectSec,
    currentRouteLeg,
    predictingRoutes,
    routeAnalysis,
    activeAssignment?.routeConfirmedByDriver,
    activeAssignment?.routeLeg,
    handleSelectRoute
  ]);

  const startGpsSim = () => {
    if (!ambulance || !activeAssignment) return;
    if (simulatingDrive) {
      stopGpsSim();
      return;
    }
    if (!isRouteConfirmedForLeg) {
      setRouteFeedback(
        currentRouteLeg === 'TO_HOSPITAL'
          ? `Select a route to ${activeAssignment.hospital?.name || 'Hospital'} first before driving.`
          : 'Select an ML-predicted route first before simulating the drive.'
      );
      return;
    }
    startGpsSimLoop();
  };

  const selectedRouteObj =
    routeAnalysis?.allRoutes?.[selectedRouteIndex] || routeAnalysis;
  const driverEtaMin =
    activeAssignment?.routeConfirmedByDriver && activeAssignment?.estimatedEtaMinutes != null
      ? activeAssignment.estimatedEtaMinutes
      : selectedRouteObj?.predictedEtaMinutes ?? activeAssignment?.estimatedEtaMinutes;
  const driverDistKm =
    activeAssignment?.estimatedDistanceKm ?? selectedRouteObj?.roadDistanceKm;
  const driverStartTime = activeAssignment?.tripStartedAt || activeAssignment?.createdAt;
  const driverSpeedKmh =
    ambulance?.currentSpeedKmh != null && (ambulance.currentSpeedKmh > 0 || simulatingDrive)
      ? ambulance.currentSpeedKmh
      : activeAssignment?.status === 'EN_ROUTE' || activeAssignment?.status === 'IN_TRANSIT_TO_HOSPITAL'
      ? selectedRouteObj?.trafficSegments?.[0]?.speedKmh || 38
      : 0;
  const driverTelemetry = activeAssignment
    ? {
        startTime: driverStartTime,
        etaMinutes: driverEtaMin,
        speedKmh: driverSpeedKmh,
        distanceKm: driverDistKm
      }
    : null;

  const routePoints = [];
  if (ambulance && activeAssignment) {
    routePoints.push([ambulance.currentLat, ambulance.currentLng]);
    if (activeAssignment.status !== 'IN_TRANSIT_TO_HOSPITAL') {
      routePoints.push([activeAssignment.pickupLat, activeAssignment.pickupLng]);
    }
    if (activeAssignment.hospital) {
      routePoints.push([activeAssignment.hospital.lat, activeAssignment.hospital.lng]);
    }
  }

  const unitTariff = ambulance ? getTariffForAmbulance(ambulance, getSharedTariffs()) : null;

  return (
    <div>
      <div className="mode-banner banner-driver">
        <div>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.9 }}>
            Driver Mode — Dispatch & Navigation Console
          </div>
          <h1 style={{ margin: '0.2rem 0 0', fontSize: '1.55rem', fontWeight: 800 }}>
            Rapid Response Driver Portal
          </h1>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
          {session?.role === 'ADMIN' && (
            <select
              className="form-control"
              style={{ width: 'auto', minWidth: '200px' }}
              value={selectedDriverId}
              onChange={(e) => {
                stopGpsSim();
                setSelectedDriverId(Number(e.target.value));
              }}
            >
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.fullName} ({d.status})
                </option>
              ))}
            </select>
          )}
          {driver && driver.status !== 'ON_TRIP' && (
            <button type="button" className="btn btn-outline" onClick={handleToggleAvailability}>
              <Radio size={15} /> {driver.status === 'ONLINE' ? 'Go Offline' : 'Go Online'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              const params = new URLSearchParams({
                quickCustomer: '1',
                by: session?.name || '',
                phone: session?.phone || ''
              });
              window.open(`/customer?${params.toString()}`, '_blank');
            }}
            title="Open Customer Mode directly in a new tab while keeping this Driver Mode session ONLINE"
          >
            <ExternalLink size={15} /> Open Customer Tab
          </button>
        </div>
      </div>

      {session?.autoLoggedInFromHistory && (
        <div
          style={{
            background: '#eff6ff',
            border: '1.5px solid #3b82f6',
            color: '#1e3a8a',
            padding: '0.75rem 1rem',
            borderRadius: '12px',
            fontSize: '0.84rem',
            fontWeight: 700,
            marginBottom: '1rem'
          }}
        >
          Auto-Login Activated Using Past Driver Data: Signed in automatically as <strong>{session.name}</strong> and set status <strong>ONLINE</strong>.
        </div>
      )}

      {pendingQueue.some((p) => p.autoLoginAt) && (() => {
        const queuedReq = pendingQueue.find((p) => p.autoLoginAt);
        const remainSec = Math.max(
          0,
          Math.ceil((new Date(queuedReq.autoLoginAt).getTime() - nowMs) / 1000)
        );
        const mm = String(Math.floor(remainSec / 60)).padStart(2, '0');
        const ss = String(remainSec % 60).padStart(2, '0');
        return (
          <div
            style={{
              background: '#fffbeb',
              border: '2px solid #f59e0b',
              color: '#92400e',
              padding: '0.8rem 1rem',
              borderRadius: '12px',
              fontSize: '0.84rem',
              fontWeight: 700,
              marginBottom: '1rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem',
              flexWrap: 'wrap'
            }}
          >
            <div>
              Missed-Login Standby Alert (#{queuedReq.id}): Auto-logging in{' '}
              <strong>{queuedReq.standbyTargetDriverName || 'standby driver'}</strong> in{' '}
              <span className="badge badge-red" style={{ fontSize: '0.8rem' }}>{mm}:{ss}</span>
            </div>
            {driver && driver.status === 'OFFLINE' && (
              <button
                type="button"
                className="btn btn-driver"
                style={{ padding: '0.4rem 0.8rem', fontSize: '0.78rem' }}
                onClick={handleToggleAvailability}
              >
                <Radio size={14} /> Go Online Now
              </button>
            )}
          </div>
        );
      })()}

      <div className="grid-2">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          <div className="card" style={{ borderTop: '4px solid #dc2626' }}>
            <h2 className="card-title">
              <Truck size={18} color="#dc2626" /> Unit & Driver Profile
            </h2>
            {driver && (
              <div style={{ fontSize: '0.88rem', lineHeight: 1.6 }}>
                <div><strong>Driver:</strong> {driver.fullName} ({driver.rating} ★)</div>
                <div><strong>License:</strong> {driver.licenseNumber} · {driver.experienceYears} yrs exp</div>
                <div>
                  <strong>Status:</strong>{' '}
                  <span className={`badge ${driver.status === 'ONLINE' ? 'badge-green' : driver.status === 'ON_TRIP' ? 'badge-red' : 'badge-slate'}`}>
                    {driver.status}
                  </span>
                </div>
                {ambulance && (
                  <div style={{ marginTop: '0.5rem', paddingTop: '0.5rem', borderTop: '1px solid #e2e8f0' }}>
                    <div><strong>Ambulance:</strong> {ambulance.vehicleNumber} ({ambulance.ambulanceType})</div>
                    {unitTariff && (
                      <div style={{ color: '#166534', fontSize: '0.8rem', fontWeight: 700 }}>
                        Tariff Rate: ₹{unitTariff.baseFare} Base + ₹{unitTariff.ratePerKm}/km ({unitTariff.label})
                      </div>
                    )}
                    <div style={{ color: '#475569', fontSize: '0.8rem' }}>Equipment: {ambulance.equipmentList}</div>
                    <div style={{ color: '#475569', fontSize: '0.78rem', marginTop: '0.25rem' }}>
                      <strong>Base / Unit GPS:</strong> {ambulance.currentLat}, {ambulance.currentLng}
                    </div>
                    <div style={{ marginTop: '0.5rem', display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-outline"
                        style={{ padding: '0.35rem 0.65rem', fontSize: '0.76rem' }}
                        onClick={pushRealGps}
                        disabled={updatingLocation}
                      >
                        <MapPin size={14} /> {updatingLocation ? 'Updating Location...' : 'Update Live Location & Hospitals'}
                      </button>
                      {!activeAssignment && (
                        <button
                          type="button"
                          className="btn btn-outline"
                          style={{
                            padding: '0.35rem 0.65rem',
                            fontSize: '0.76rem',
                            background: pickingBaseOnMap ? '#fef2f2' : undefined,
                            borderColor: pickingBaseOnMap ? '#dc2626' : undefined
                          }}
                          onClick={() => setPickingBaseOnMap((v) => !v)}
                        >
                          {pickingBaseOnMap ? 'Click Anywhere on Map →' : 'Pin Base Spot on Map'}
                        </button>
                      )}
                    </div>
                    {!activeAssignment && (
                      <div style={{ marginTop: '0.45rem', display: 'flex', gap: '0.4rem' }}>
                        <input
                          className="form-control"
                          style={{ fontSize: '0.78rem', padding: '0.35rem 0.55rem' }}
                          placeholder="Set specific base spot (e.g. Salem Bus Stand)"
                          value={baseAddressQuery}
                          onChange={(e) => setBaseAddressQuery(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-outline"
                          style={{ padding: '0.35rem 0.65rem', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
                          onClick={handleSearchBaseSpot}
                          disabled={updatingLocation}
                        >
                          Set Base
                        </button>
                      </div>
                    )}
                    {locSyncMessage && (
                      <div style={{ marginTop: '0.4rem', fontSize: '0.75rem', fontWeight: 600, color: '#166534' }}>
                        {locSyncMessage}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="card">
            <h2 className="card-title">
              <Navigation size={18} color="#dc2626" /> Active Assignment
            </h2>
            {!activeAssignment ? (
              <div style={{ color: '#64748b', fontSize: '0.9rem', padding: '1rem 0' }}>
                No active emergency dispatch for this unit right now. Keep status <strong>ONLINE</strong> to receive requests.
              </div>
            ) : (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <span className="badge badge-red">
                    {activeAssignment.emergencyType} · {activeAssignment.severity}
                  </span>
                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    {activeAssignment.autoLoggedIn && (
                      <span className="badge badge-blue">AUTO-LOGGED IN</span>
                    )}
                    <span className="badge badge-slate">{activeAssignment.status.replaceAll('_', ' ')}</span>
                  </div>
                </div>

                {activeAssignment.autoLoggedIn && (
                  <div style={{ background: '#eff6ff', border: '1px solid #93c5fd', color: '#1e3a8a', padding: '0.65rem 0.75rem', borderRadius: '9px', fontSize: '0.8rem', fontWeight: 700, marginBottom: '0.75rem' }}>
                    System Auto-Login Active: {activeAssignment.autoLoginNote || 'You missed manual login and were automatically logged in after the 90s standby window. Choose an ML route below to proceed.'}
                  </div>
                )}

                {activeAssignment.status === 'REQUESTED' && activeAssignment.autoLoginAt && (
                  <div style={{ background: '#fffbeb', border: '1px solid #f59e0b', color: '#92400e', padding: '0.65rem 0.75rem', borderRadius: '9px', fontSize: '0.8rem', fontWeight: 700, marginBottom: '0.75rem' }}>
                    Missed-Login Standby: System will auto-login{' '}
                    <strong>{activeAssignment.standbyTargetDriverName || 'standby driver'}</strong> in{' '}
                    {Math.max(0, Math.ceil((new Date(activeAssignment.autoLoginAt).getTime() - nowMs) / 1000))}s if not accepted manually.
                  </div>
                )}

                <div style={{ fontSize: '0.88rem', lineHeight: 1.55, marginBottom: '0.85rem' }}>
                  <div><strong>Patient:</strong> {activeAssignment.patientName || activeAssignment.customer?.fullName}</div>
                  <div><strong>Booked By (Customer):</strong> {activeAssignment.customer?.fullName} ({activeAssignment.customer?.phone})</div>
                  <div><strong>Pickup:</strong> {activeAssignment.pickupAddress}</div>
                  {activeAssignment.dispatchOriginLat != null && (
                    <div style={{ color: '#0f766e', fontWeight: 600 }}>
                      <strong>Start Dispatch Base:</strong> {activeAssignment.dispatchOriginName || 'Specific Dispatch Base'} ({activeAssignment.dispatchOriginLat}, {activeAssignment.dispatchOriginLng})
                    </div>
                  )}
                  <div><strong>Notes:</strong> {activeAssignment.patientNotes || 'None'}</div>
                  <div>
                    <strong>Road Distance / Est. Arrival:</strong>{' '}
                    {driverDistKm} km · {driverEtaMin} min (~{formatArrivalClock(driverEtaMin)})
                  </div>
                  <div>
                    <strong>Start Time:</strong> {formatTimeShort(driverStartTime)} ·{' '}
                    <strong>Vehicle Speed:</strong> {Math.round(Number(driverSpeedKmh || 0))} km/h
                  </div>
                  {activeAssignment.hospital && (
                    <div style={{ color: '#6d28d9', marginTop: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                      <HospitalIcon size={14} /> <strong>Hospital:</strong> {activeAssignment.hospital.name}
                    </div>
                  )}
                </div>

                {/* ML Route Selection / Reallocation Prompt */}
                {routeAnalysis?.allRoutes?.length > 0 && (
                  <div
                    style={{
                      marginBottom: '0.9rem',
                      padding: '0.8rem',
                      borderRadius: '11px',
                      border: activeAssignment.routeConfirmedByDriver
                        ? '1.5px solid #16a34a'
                        : '2px solid #f59e0b',
                      background: activeAssignment.routeConfirmedByDriver ? '#f0fdf4' : '#fffbeb'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.45rem' }}>
                      <div style={{ fontWeight: 800, fontSize: '0.86rem', color: activeAssignment.routeConfirmedByDriver ? '#166534' : '#92400e', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        {activeAssignment.routeConfirmedByDriver ? (
                          <>
                            <Check size={16} /> Active Route Synced to Customer Mode
                          </>
                        ) : (
                          <>
                            <AlertTriangle size={16} />{' '}
                            {currentRouteLeg === 'TO_HOSPITAL'
                              ? `Arrived at Pickup — Choose Route to ${activeAssignment.hospital?.name || 'Hospital'}`
                              : 'Action Required: Select ML-Predicted Route'}
                          </>
                        )}
                      </div>
                      {activeAssignment.routeChangeCount > 0 && (
                        <span className="badge badge-purple" style={{ fontSize: '0.68rem' }}>
                          <GitBranch size={11} /> Reallocated {activeAssignment.routeChangeCount}x
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: '0.78rem', color: '#334155', marginBottom: '0.55rem' }}>
                      {activeAssignment.routeConfirmedByDriver ? (
                        <>
                          Currently sharing <strong>Route {selectedRouteIndex + 1}: {activeAssignment.selectedRouteLabel}</strong> ({activeAssignment.estimatedEtaMinutes} min · {activeAssignment.estimatedDistanceKm} km). Click another route below to reallocate it in Customer Mode:
                        </>
                      ) : currentRouteLeg === 'TO_HOSPITAL' ? (
                        <>
                          <strong>Location switched to Hospital!</strong> Select which ML-predicted route to{' '}
                          <strong>{activeAssignment.hospital?.name || 'Receiving Hospital'}</strong> to take — Customer Mode updates immediately
                          {simPausedForHospitalRoute && hospitalAutoSelectSec != null && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', marginLeft: '0.45rem' }}>
                              <span className="badge badge-amber" style={{ fontSize: '0.72rem' }}>
                                Auto-resuming ML Fastest in {hospitalAutoSelectSec}s
                              </span>
                              <button
                                type="button"
                                className="btn btn-outline"
                                style={{ padding: '0.15rem 0.45rem', fontSize: '0.68rem' }}
                                onClick={() => stopGpsSim()}
                              >
                                Pause Auto-Resume
                              </button>
                            </span>
                          )}
                          :
                        </>
                      ) : (
                        <>
                          Please choose which ML-predicted route (Unit → Patient) to take. Selecting a route updates Customer Mode immediately:
                        </>
                      )}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                      {routeAnalysis.allRoutes.map((r, idx) => {
                        const isConfirmedThis =
                          activeAssignment.routeConfirmedByDriver && idx === selectedRouteIndex;
                        const trafficTone =
                          r.heavyCount > 0 ? 'badge-red' : r.moderateCount > 0 ? 'badge-amber' : 'badge-green';
                        const trafficText =
                          r.heavyCount > 0 ? `${r.heavyCount} Heavy` : r.moderateCount > 0 ? `${r.moderateCount} Moderate` : 'Clear';

                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleSelectRoute(idx)}
                            style={{
                              textAlign: 'left',
                              padding: '0.5rem 0.7rem',
                              borderRadius: '9px',
                              border: isConfirmedThis ? '2px solid #16a34a' : '1px solid #cbd5e1',
                              background: isConfirmedThis ? '#dcfce7' : '#ffffff',
                              cursor: 'pointer',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: '0.5rem',
                              flexWrap: 'wrap'
                            }}
                          >
                            <div>
                              <div style={{ fontWeight: 700, fontSize: '0.8rem', color: '#0f172a' }}>
                                Route {idx + 1}: {r.routeLabel}{' '}
                                {r.isFastest && <span className="badge badge-blue" style={{ fontSize: '0.62rem' }}>FASTEST</span>}
                              </div>
                              <div style={{ fontSize: '0.72rem', color: '#475569' }}>
                                {r.roadDistanceKm} km · {r.predictedEtaMinutes} min ETA ·{' '}
                                <span className={`badge ${trafficTone}`} style={{ fontSize: '0.64rem' }}>{trafficText}</span>
                              </div>
                            </div>
                            <span
                              className={`badge ${isConfirmedThis ? 'badge-green' : 'badge-red'}`}
                              style={{ fontSize: '0.7rem', padding: '0.25rem 0.55rem' }}
                            >
                              {isConfirmedThis
                                ? 'Selected ✓'
                                : activeAssignment.routeConfirmedByDriver
                                ? 'Switch Route'
                                : 'Select This Route'}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {routeFeedback && (
                      <div style={{ marginTop: '0.5rem', fontSize: '0.75rem', fontWeight: 700, color: '#15803d' }}>
                        {routeFeedback}
                      </div>
                    )}
                  </div>
                )}

                {(activeAssignment.status === 'ASSIGNED' || activeAssignment.status === 'REQUESTED') && (
                  <div style={{ display: 'grid', gridTemplateColumns: activeAssignment.status === 'ASSIGNED' ? '1fr 1fr' : '1fr', gap: '0.6rem', marginBottom: '0.75rem' }}>
                    <button type="button" className="btn btn-driver" onClick={handleAccept}>
                      <Check size={16} /> Accept &amp; Dispatch
                    </button>
                    {activeAssignment.status === 'ASSIGNED' && (
                      <button type="button" className="btn btn-outline" onClick={handleDecline}>
                        <X size={16} /> Decline (Re-dispatch)
                      </button>
                    )}
                  </div>
                )}

                {activeAssignment.status !== 'ASSIGNED' && activeAssignment.status !== 'REQUESTED' && (
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
                    {activeAssignment.status === 'EN_ROUTE' && (
                      <button type="button" className="btn btn-driver" onClick={() => handleStatusChange('ARRIVED')}>
                        Mark Arrived at Pickup → Switch to Hospital
                      </button>
                    )}
                    {activeAssignment.status === 'ARRIVED' && (
                      <button type="button" className="btn btn-driver" onClick={() => handleStatusChange('IN_TRANSIT_TO_HOSPITAL')}>
                        Patient Onboard — To Hospital
                      </button>
                    )}
                    {activeAssignment.status === 'IN_TRANSIT_TO_HOSPITAL' && (
                      <button type="button" className="btn btn-driver" onClick={() => handleStatusChange('COMPLETED')}>
                        Complete Handover at Hospital
                      </button>
                    )}
                  </div>
                )}

                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '0.75rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={startGpsSim}
                    disabled={!simulatingDrive && !isRouteConfirmedForLeg}
                    title={
                      !simulatingDrive && !isRouteConfirmedForLeg
                        ? 'Select a route above before simulating GPS drive'
                        : ''
                    }
                  >
                    {simulatingDrive ? <Square size={15} /> : <Play size={15} />}
                    {simulatingDrive
                      ? 'Stop Live GPS Drive Sim'
                      : isRouteConfirmedForLeg
                      ? 'Simulate Driving GPS'
                      : simPausedForHospitalRoute
                      ? 'Paused at Pickup — Select Hospital Route'
                      : 'Select Route First to Drive'}
                  </button>
                  <button type="button" className="btn btn-outline" onClick={pushRealGps}>
                    <MapPin size={15} /> Broadcast Browser GPS
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setRouteRefreshSeq((s) => s + 1)}
                    disabled={predictingRoutes}
                  >
                    <RefreshCw size={15} /> {predictingRoutes ? 'Predicting...' : 'Refresh ML Routes'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {(activeAssignment || completedReceiptReq) && (() => {
            const billTarget = activeAssignment || completedReceiptReq;
            if (billTarget.ambulanceTypeSelected || billTarget.status === 'COMPLETED') {
              return (
                <EbillCard
                  request={billTarget}
                  accentColor="#dc2626"
                  onMarkPaid={handleMarkBillPaid}
                  onDismiss={!activeAssignment && completedReceiptReq ? () => setCompletedReceiptId(null) : null}
                />
              );
            }
            return (
              <div className="card" style={{ borderTop: '4px solid #dc2626', background: '#f8fafc', fontSize: '0.84rem', color: '#475569' }}>
                <strong>E-Bill Pending Type Selection:</strong> Live E-Bill will appear once the Customer selects an Ambulance Type (or on Trip Completion).
              </div>
            );
          })()}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          <div className="card">
            <h3 className="card-title">
              <MapPin size={18} color="#dc2626" /> Predicted Route, Traffic Zones &amp; Live Unit GPS
            </h3>
            {pickingBaseOnMap && !activeAssignment && (
              <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#b91c1c', marginBottom: '0.4rem' }}>
                Tap anywhere on the map below to station {ambulance?.vehicleNumber || 'this ambulance'} at your specific dispatch spot:
              </div>
            )}
            <LiveMap
              pickup={
                activeAssignment
                  ? { lat: activeAssignment.pickupLat, lng: activeAssignment.pickupLng, label: 'Emergency Scene' }
                  : null
              }
              dispatchOrigin={
                activeAssignment?.dispatchOriginLat != null && activeAssignment?.dispatchOriginLng != null
                  ? { lat: activeAssignment.dispatchOriginLat, lng: activeAssignment.dispatchOriginLng, label: activeAssignment.dispatchOriginName || 'Dispatch Base' }
                  : null
              }
              ambulances={ambulance ? [{ ...ambulance, driver }] : []}
              hospitals={
                activeAssignment?.hospital
                  ? [activeAssignment.hospital]
                  : ambulance
                  ? hospitals.filter((h) => calculateDistanceKm(ambulance.currentLat, ambulance.currentLng, h.lat, h.lng) <= 25)
                  : hospitals
              }
              routePoints={routePoints}
              allRoutes={routeAnalysis?.allRoutes || []}
              selectedRouteIndex={selectedRouteIndex}
              onSelectRoute={handleSelectRoute}
              onMapClick={
                pickingBaseOnMap && !activeAssignment
                  ? (lat, lng) => setSpecificBaseSpot(lat, lng, 'Pinned Base Spot')
                  : undefined
              }
              trafficSegments={selectedRouteObj?.trafficSegments || routeAnalysis?.trafficSegments || []}
              trafficZones={routeAnalysis?.allTrafficZones || routeAnalysis?.trafficZones || []}
              telemetry={driverTelemetry}
              routeColor="#dc2626"
              height="480px"
            />
          </div>

          <RouteTrafficCard
            analysis={routeAnalysis}
            selectedRouteIndex={selectedRouteIndex}
            onSelectRoute={handleSelectRoute}
            accentColor="#dc2626"
            routeConfirmed={Boolean(activeAssignment?.routeConfirmedByDriver && activeAssignment?.routeLeg === currentRouteLeg)}
            actionMode="driver"
          />
        </div>
      </div>
    </div>
  );
}

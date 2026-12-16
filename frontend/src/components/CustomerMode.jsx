import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  MapPin,
  Navigation,
  Phone,
  Ambulance as AmbulanceIcon,
  Clock,
  ShieldAlert,
  UserCheck,
  Hospital as HospitalIcon,
  CheckCircle2,
  GitBranch,
  Route as RouteIcon
} from 'lucide-react';
import { api, subscribeSimSync } from '../services/api';
import { getSharedTariffs, getTariffForAmbulance } from '../utils/billing';
import { analyzePredictedRoute } from '../utils/trafficRouter';
import { calculateDistanceKm } from '../utils/xaiEngine';
import { detectLiveLocation, reverseGeocode, searchAddressCoordinates } from '../utils/locationHelper';
import LiveMap from './LiveMap';
import XaiPanel from './XaiPanel';
import RouteTrafficCard from './RouteTrafficCard';
import HospitalRoutesExplorer from './HospitalRoutesExplorer';
import EbillCard from './EbillCard';

function formatClockTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatArrivalClock(etaMin) {
  if (etaMin == null || Number.isNaN(Number(etaMin))) return null;
  return new Date(Date.now() + Number(etaMin) * 60000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const STATUS_STEPS = ['REQUESTED', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_TRANSIT_TO_HOSPITAL', 'COMPLETED'];

function AmbulanceTierGrid({ tariffs, selectedType = '', onSelect, disabled = false }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.45rem' }}>
      {Object.entries(tariffs).map(([typeKey, info]) => {
        const selected = selectedType === typeKey;
        return (
          <button
            key={typeKey}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(typeKey)}
            style={{
              textAlign: 'left',
              border: selected ? '2px solid #2563eb' : '1px solid #cbd5e1',
              background: selected ? '#eff6ff' : '#ffffff',
              borderRadius: '9px',
              padding: '0.5rem 0.6rem',
              cursor: 'pointer'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.15rem' }}>
              <strong style={{ fontSize: '0.78rem', color: selected ? '#1d4ed8' : '#0f172a' }}>{typeKey}</strong>
              <span style={{ fontSize: '0.7rem', fontWeight: 700, color: '#166534' }}>₹{info.baseFare} + ₹{info.ratePerKm}/km</span>
            </div>
            <div style={{ fontSize: '0.67rem', color: '#475569', lineHeight: 1.3 }}>
              {info.defaultEquipment?.split(',').slice(0, 4).join(', ')}
              {info.defaultEquipment?.split(',').length > 4 ? '…' : ''}
            </div>
          </button>
        );
      })}
    </div>
  );
}

export default function CustomerMode({ session }) {
  const [form, setForm] = useState({
    customerId: session?.customerId || null,
    customerEmail: session?.email || '',
    customerName: session?.name || '',
    customerPhone: session?.phone || '',
    bookingForSelf: false,
    patientName: '',
    ambulanceCount: 1,
    emergencyType: 'CARDIAC',
    severity: 'CRITICAL',
    pickupLat: 12.9716,
    pickupLng: 77.6105,
    pickupAddress: '',
    patientNotes: '',
    isAccident: false,
    casualtiesCount: 1,
    vehiclesInvolved: 1,
    preferredHospitalId: null,
    preferredDriverId: '',
    preferredAmbulanceType: ''
  });

  const [hospitals, setHospitals] = useState([]);
  const [driversList, setDriversList] = useState([]);
  const [tariffs, setTariffs] = useState(() => getSharedTariffs());
  const [nowMs, setNowMs] = useState(Date.now());
  const [activeBooking, setActiveBooking] = useState(null);
  const [bulkResult, setBulkResult] = useState(null);
  const [selectedBulkIndex, setSelectedBulkIndex] = useState(0);
  const [escalationNotice, setEscalationNotice] = useState('');
  const [bookingError, setBookingError] = useState('');
  const [routeAnalysis, setRouteAnalysis] = useState(null);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const lastRouteKeyRef = useRef(null);
  const coordDebounceRef = useRef(null);
  const manualEditedLocRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectingType, setSelectingType] = useState(false);
  const [locating, setLocating] = useState(false);
  const [gpsStatus, setGpsStatus] = useState('');
  const [gpsCaptured, setGpsCaptured] = useState(false);
  const [showPickerMap, setShowPickerMap] = useState(false);

  useEffect(() => {
    if (!session) return;
    setForm((prev) => {
      const nextName = session.name || prev.customerName;
      const nextPhone = session.phone || prev.customerPhone;
      return {
        ...prev,
        customerId: session.customerId ?? prev.customerId,
        customerEmail: session.email || prev.customerEmail,
        customerName: nextName,
        customerPhone: nextPhone,
        patientName: prev.bookingForSelf ? nextName : prev.patientName
      };
    });
  }, [session?.customerId, session?.name, session?.phone, session?.email]);

  useEffect(() => {
    if (session?.role !== 'CUSTOMER' || !session?.email) return;
    if (session.name && session.phone && session.customerId) return;
    api
      .resolveCustomerLogin({
        name: session.name || '',
        phone: session.phone || '',
        email: session.email
      })
      .then((cust) => {
        if (!cust?.id) return;
        setForm((prev) => {
          const nextName = cust.fullName || prev.customerName;
          return {
            ...prev,
            customerId: cust.id,
            customerEmail: cust.email || prev.customerEmail,
            customerName: nextName,
            customerPhone: cust.phone || prev.customerPhone,
            patientName: prev.bookingForSelf ? nextName : prev.patientName
          };
        });
      })
      .catch(() => {});
  }, [session?.role, session?.email, session?.name, session?.phone, session?.customerId]);

  const refreshBooking = useCallback(async (id) => {
    if (!id) return;
    const data = await api.getBooking(id);
    if (data && data.request) setActiveBooking(data);
  }, []);

  useEffect(() => {
    api.getHospitals().then(setHospitals);
    api.getDrivers().then(setDriversList);
    api.getTariffs().then(setTariffs);
    const unsub = subscribeSimSync(() => {
      api.getHospitals().then(setHospitals);
      api.getDrivers().then(setDriversList);
      api.getTariffs().then(setTariffs);
    });
    return () => unsub();
  }, []);

  const refreshAllActive = useCallback(async () => {
    if (bulkResult?.bookings?.length) {
      const updated = await Promise.all(
        bulkResult.bookings.map((b) => api.getBooking(b.request.id))
      );
      const valid = updated.filter((u) => u && u.request);
      if (valid.length) {
        setBulkResult((prev) => (prev ? { ...prev, bookings: valid } : prev));
      }
      return;
    }
    if (activeBooking?.request?.id) {
      await refreshBooking(activeBooking.request.id);
    }
  }, [activeBooking?.request?.id, bulkResult?.bookings, refreshBooking]);

  useEffect(() => {
    if (!activeBooking?.request?.id && !bulkResult?.bookings?.length) return;
    const interval = setInterval(refreshAllActive, 3000);
    const unsub = subscribeSimSync(refreshAllActive);
    return () => {
      clearInterval(interval);
      unsub();
    };
  }, [activeBooking?.request?.id, bulkResult?.bookings?.length, refreshAllActive]);

  const applyDetectedLocation = useCallback(async (lat, lng, sourceLabel, fallbackLabel, { preserveAddress = false } = {}) => {
    const numLat = Math.round(Number(lat) * 100000) / 100000;
    const numLng = Math.round(Number(lng) * 100000) / 100000;
    if (Number.isNaN(numLat) || Number.isNaN(numLng)) {
      setLocating(false);
      return;
    }

    // Update pickup coordinates immediately so UI and explorer center on the new spot right away
    setForm((prev) => {
      const prevPref = hospitals.find((h) => Number(h.id) === Number(prev.preferredHospitalId));
      const keepPref =
        prevPref && calculateDistanceKm(numLat, numLng, prevPref.lat, prevPref.lng) <= 25
          ? prev.preferredHospitalId
          : null;
      return {
        ...prev,
        pickupLat: numLat,
        pickupLng: numLng,
        preferredHospitalId: keepPref,
        pickupAddress: preserveAddress ? prev.pickupAddress : (prev.pickupAddress || fallbackLabel || `Locating (${numLat}, ${numLng})...`)
      };
    });
    setGpsStatus(`${sourceLabel}: ${numLat}, ${numLng} · Scanning nearby hospitals within 5 km...`);

    try {
      const [resolvedAddress] = await Promise.all([
        preserveAddress ? Promise.resolve(null) : reverseGeocode(numLat, numLng),
        api.discoverNearbyHospitals(numLat, numLng, 5)
      ]);
      const updatedHosps = await api.getHospitals();
      setHospitals(updatedHosps);
      const nearbyCount = updatedHosps.filter((h) => calculateDistanceKm(numLat, numLng, h.lat, h.lng) <= 5.5).length;

      if (!preserveAddress) {
        const finalAddress = resolvedAddress || fallbackLabel || `Live Location (${numLat}, ${numLng})`;
        setForm((prev) => ({
          ...prev,
          pickupLat: numLat,
          pickupLng: numLng,
          pickupAddress: finalAddress
        }));
      }
      setGpsCaptured(true);
      setGpsStatus(`${sourceLabel}: ${numLat}, ${numLng} · ${nearbyCount} hospitals within 5 km loaded`);
    } catch (_) {
      setGpsCaptured(false);
      setGpsStatus(`Location set to ${numLat}, ${numLng} — hospital discovery retry available.`);
    } finally {
      setLocating(false);
    }
  }, [hospitals]);

  const scheduleCoordDiscovery = useCallback((nextLat, nextLng) => {
    if (coordDebounceRef.current) clearTimeout(coordDebounceRef.current);
    if (Number.isNaN(nextLat) || Number.isNaN(nextLng) || Math.abs(nextLat) > 90 || Math.abs(nextLng) > 180) return;
    coordDebounceRef.current = setTimeout(() => {
      applyDetectedLocation(nextLat, nextLng, 'Coordinates Updated', `Coordinates (${nextLat}, ${nextLng})`, { preserveAddress: true });
    }, 650);
  }, [applyDetectedLocation]);

  useEffect(() => {
    let cancelled = false;
    detectLiveLocation({ allowIpFallback: true }).then((loc) => {
      if (!cancelled && loc && !manualEditedLocRef.current) {
        applyDetectedLocation(loc.lat, loc.lng, loc.sourceLabel, loc.fallbackLabel);
      }
    });
    return () => {
      cancelled = true;
      if (coordDebounceRef.current) clearTimeout(coordDebounceRef.current);
    };
  }, []);

  const handleLocateAddress = async () => {
    const query = String(form.pickupAddress || '').trim();
    if (query.length < 3) {
      setGpsStatus('Enter at least 3 characters of an address or city to locate.');
      return;
    }
    manualEditedLocRef.current = true;
    setLocating(true);
    setGpsCaptured(false);
    setGpsStatus(`Searching "${query}"...`);
    try {
      const hit = await searchAddressCoordinates(query);
      if (hit) {
        await applyDetectedLocation(hit.lat, hit.lng, 'Address Located', hit.label);
      } else {
        setGpsStatus(`Could not find "${query}" — try a city/landmark name or tap the map.`);
        setLocating(false);
      }
    } catch (_) {
      setGpsStatus('Address search failed — try tapping the map or entering coordinates.');
      setLocating(false);
    }
  };

  const handleShareGps = async () => {
    manualEditedLocRef.current = true;
    setLocating(true);
    setGpsCaptured(false);
    setGpsStatus('Detecting your current location...');
    try {
      const loc = await detectLiveLocation({ allowIpFallback: true });
      if (loc) {
        await applyDetectedLocation(loc.lat, loc.lng, loc.sourceLabel, loc.fallbackLabel);
      } else {
        setGpsStatus('Unable to read location — search an address, tap the map, or enter coordinates below.');
        setLocating(false);
      }
    } catch (_) {
      setGpsStatus('Unable to read location — search an address, tap the map, or enter coordinates below.');
      setLocating(false);
    }
  };

  const handleBook = async (e) => {
    e.preventDefault();
    setBookingError('');
    setEscalationNotice('');
    setSubmitting(true);
    try {
      const result = await api.bookBulkAmbulances(form);
      if (result?.noDriversFound) {
        setActiveBooking(null);
        setBulkResult(null);
        setBookingError(
          result?.message || 'No drivers found. No ambulance drivers are currently logged in.'
        );
      } else if (result.requestedCount > 1) {
        setBulkResult(result);
        setSelectedBulkIndex(0);
        setActiveBooking(result.bookings[0] || null);
      } else {
        setBulkResult(null);
        setActiveBooking(result.bookings?.[0] || null);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEscalateMassCasualty = async () => {
    const res = await api.escalateMassCasualtyAlert(form);
    if (res?.escalated) {
      setEscalationNotice(
        `Mass-Casualty Alert #${res.request.id} sent to Admin Command for ${form.ambulanceCount} ambulances.`
      );
    }
  };

  const handleMarkBillPaid = async (reqId, method) => {
    await api.markBillPaid(reqId, method);
    await refreshAllActive();
  };

  const handleSelectBookingAmbType = async (reqId, ambType) => {
    setSelectingType(true);
    try {
      await api.selectBookingAmbulanceType(reqId, ambType);
      await refreshAllActive();
    } finally {
      setSelectingType(false);
    }
  };

  const isBulkView = Boolean(bulkResult && bulkResult.requestedCount > 1);
  const displayedBooking = isBulkView
    ? bulkResult.bookings[selectedBulkIndex] || bulkResult.bookings[0]
    : activeBooking;

  const req = displayedBooking?.request;
  const amb = req?.ambulance;
  const drv = req?.driver;
  const hosp = req?.hospital;

  useEffect(() => {
    if (!req || req.status !== 'REQUESTED' || !req.autoLoginAt) return undefined;
    const t = setInterval(() => {
      const curr = Date.now();
      setNowMs(curr);
      if (curr >= new Date(req.autoLoginAt).getTime()) {
        refreshAllActive();
      }
    }, 1000);
    return () => clearInterval(t);
  }, [req?.id, req?.status, req?.autoLoginAt, refreshAllActive]);
  const currentRouteLeg = req?.status === 'IN_TRANSIT_TO_HOSPITAL' && hosp ? 'TO_HOSPITAL' : 'TO_PICKUP';

  // Sync Customer Mode route state immediately whenever Driver selects or reallocates a route
  useEffect(() => {
    if (!req) return;
    if (req.routeConfirmedByDriver && req.selectedRouteIndex != null) {
      setSelectedRouteIndex(req.selectedRouteIndex);
      if (Array.isArray(req.predictedRoutes) && req.predictedRoutes.length > 0) {
        const chosen = req.predictedRoutes[req.selectedRouteIndex] || req.selectedRouteData || req.predictedRoutes[0];
        setRouteAnalysis({
          source: chosen?.mlModel?.includes('RandomForest')
            ? `Driver Synced · RandomForest & GBR ML (${req.predictedRoutes.length} Routes)`
            : `Driver Synced Route (${req.predictedRoutes.length} Routes)`,
          ...chosen,
          allRoutes: req.predictedRoutes,
          allTrafficZones: req.predictedRoutes.flatMap((r) => r.trafficZones || [])
        });
      }
    }
  }, [req?.id, req?.routeConfirmedByDriver, req?.selectedRouteIndex, req?.routeUpdatedAt, req?.routeChangeCount]);

  useEffect(() => {
    if (!req || !amb) {
      lastRouteKeyRef.current = null;
      setRouteAnalysis(null);
      return;
    }

    // If Driver already pushed a route snapshot for this leg, use it directly
    if (req.routeConfirmedByDriver && req.routeLeg === currentRouteLeg && Array.isArray(req.predictedRoutes) && req.predictedRoutes.length > 0) {
      return;
    }

    const computeKey = `${req.id}:${amb.id}:${currentRouteLeg}:${req.pickupLat}:${req.pickupLng}:${hosp?.lat || ''}:${hosp?.lng || ''}`;
    if (lastRouteKeyRef.current === computeKey) return;
    lastRouteKeyRef.current = computeKey;

    let cancelled = false;
    setRouteAnalysis(null);
    const toHospital = currentRouteLeg === 'TO_HOSPITAL' && hosp;
    const targetLat = toHospital ? hosp.lat : req.pickupLat;
    const targetLng = toHospital ? hosp.lng : req.pickupLng;

    analyzePredictedRoute(amb.currentLat, amb.currentLng, targetLat, targetLng, req.severity).then((res) => {
      if (!cancelled) {
        setRouteAnalysis(res);
        setSelectedRouteIndex(
          req.routeConfirmedByDriver && req.selectedRouteIndex != null ? req.selectedRouteIndex : 0
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    req?.id,
    req?.status,
    req?.pickupLat,
    req?.pickupLng,
    req?.routeConfirmedByDriver,
    req?.routeLeg,
    req?.selectedRouteIndex,
    amb?.id,
    amb?.currentLat,
    amb?.currentLng,
    hosp?.lat,
    hosp?.lng,
    currentRouteLeg
  ]);

  const activeDriverRoute =
    routeAnalysis?.allRoutes?.[selectedRouteIndex] ||
    req?.selectedRouteData ||
    routeAnalysis;

  const customerEtaMin =
    req?.routeConfirmedByDriver && req?.estimatedEtaMinutes != null
      ? req.estimatedEtaMinutes
      : activeDriverRoute?.predictedEtaMinutes ?? req?.estimatedEtaMinutes;
  const customerDistKm =
    req?.routeConfirmedByDriver && req?.estimatedDistanceKm != null
      ? req.estimatedDistanceKm
      : activeDriverRoute?.roadDistanceKm ?? req?.estimatedDistanceKm;
  const customerStartTime = req?.tripStartedAt || req?.createdAt;
  const customerSpeedKmh =
    amb?.currentSpeedKmh != null && Number(amb.currentSpeedKmh) > 0
      ? amb.currentSpeedKmh
      : req?.status === 'EN_ROUTE' || req?.status === 'IN_TRANSIT_TO_HOSPITAL'
      ? activeDriverRoute?.trafficSegments?.[0]?.speedKmh || 38
      : 0;
  const customerTelemetry = req
    ? {
        startTime: customerStartTime,
        etaMinutes: customerEtaMin,
        speedKmh: customerSpeedKmh,
        distanceKm: customerDistKm
      }
    : null;
  const customerArrivalClock = formatArrivalClock(customerEtaMin);

  const bulkAmbulances = isBulkView
    ? bulkResult.bookings.map((b) => b.request?.ambulance).filter(Boolean)
    : amb
    ? [amb]
    : [];

  const bulkRoutes = isBulkView
    ? bulkResult.bookings
        .map((b) => {
          const r = b.request;
          const a = r?.ambulance;
          if (!r || !a) return null;
          const pts = [
            [a.currentLat, a.currentLng],
            [r.pickupLat, r.pickupLng]
          ];
          if (r.hospital && r.status === 'IN_TRANSIT_TO_HOSPITAL') {
            pts.push([r.hospital.lat, r.hospital.lng]);
          }
          return pts;
        })
        .filter(Boolean)
    : [];

  const routePoints = [];
  if (!isBulkView && amb && req) {
    routePoints.push([amb.currentLat, amb.currentLng]);
    routePoints.push([req.pickupLat, req.pickupLng]);
    if (hosp && req.status === 'IN_TRANSIT_TO_HOSPITAL') {
      routePoints.push([hosp.lat, hosp.lng]);
    }
  }

  return (
    <div>
      <div className="mode-banner banner-customer">
        <div>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.9 }}>
            Customer Mode — Emergency Booking &amp; Live Tracking
          </div>
          <h1 style={{ margin: '0.2rem 0 0', fontSize: '1.55rem', fontWeight: 800 }}>
            {req ? 'Live Ambulance Tracking & ETA' : 'Request Immediate Medical Transport'}
          </h1>
        </div>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          {!req ? (
            <button type="button" className="btn btn-outline" onClick={handleShareGps} disabled={locating}>
              <Navigation size={16} /> {locating ? 'Detecting Location...' : 'Share Current Location'}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setActiveBooking(null);
                setBulkResult(null);
              }}
            >
              New Booking
            </button>
          )}
        </div>
      </div>

      {!req ? (
        <div style={{ maxWidth: '680px', margin: '0 auto' }}>
          <form className="card" onSubmit={handleBook}>
            <h2 className="card-title">
              <ShieldAlert size={18} color="#2563eb" /> Book an Ambulance
            </h2>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.35rem', marginBottom: '0.35rem' }}>
                  <label className="form-label" style={{ margin: 0 }}>Booked By (Customer Name)</label>
                  {session?.name && form.customerName === session.name && (
                    <span className="badge badge-green" style={{ fontSize: '0.65rem', padding: '0.1rem 0.45rem' }}>
                      Auto-filled ✓
                    </span>
                  )}
                </div>
                <input
                  className="form-control"
                  placeholder="Enter your name"
                  value={form.customerName}
                  onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Customer Contact Phone</label>
                <input
                  className="form-control"
                  placeholder="Enter contact phone number"
                  value={form.customerPhone}
                  onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
                  required
                />
              </div>
            </div>

            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.75rem', marginBottom: '0.85rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', fontWeight: 600, marginBottom: form.bookingForSelf ? 0 : '0.65rem' }}>
                <input
                  type="checkbox"
                  checked={form.bookingForSelf}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      bookingForSelf: e.target.checked,
                      patientName: e.target.checked ? prev.customerName : ''
                    }))
                  }
                />
                I am the patient (booking for myself)
              </label>

              {!form.bookingForSelf && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Patient Name (person needing emergency transport)</label>
                  <input
                    className="form-control"
                    placeholder="Enter patient name (or 'Unknown' if unidentified)"
                    value={form.patientName}
                    onChange={(e) => setForm({ ...form, patientName: e.target.value })}
                    required
                  />
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group">
                <label className="form-label">Emergency Type</label>
                <select
                  className="form-control"
                  value={form.emergencyType}
                  onChange={(e) => setForm({ ...form, emergencyType: e.target.value })}
                >
                  <option value="CARDIAC">Cardiac</option>
                  <option value="TRAUMA">Trauma / Accident</option>
                  <option value="RESPIRATORY">Respiratory</option>
                  <option value="OBSTETRIC">Obstetric / Neonatal</option>
                  <option value="GENERAL">General Medical</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label">Severity</label>
                <select
                  className="form-control"
                  value={form.severity}
                  onChange={(e) => setForm({ ...form, severity: e.target.value })}
                >
                  <option value="CRITICAL">Critical</option>
                  <option value="HIGH">High</option>
                  <option value="MODERATE">Moderate</option>
                </select>
              </div>
            </div>

            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '0.8rem', marginBottom: '0.9rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem', flexWrap: 'wrap', gap: '0.35rem' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#1e293b' }}>
                  Select Ambulance Type, Equipment &amp; Rate
                </span>
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, preferredAmbulanceType: '' }))}
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: '999px',
                    padding: '0.16rem 0.55rem',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: !form.preferredAmbulanceType ? '#2563eb' : '#ffffff',
                    color: !form.preferredAmbulanceType ? '#ffffff' : '#334155'
                  }}
                >
                  Auto-Match Best (Choose Type Later)
                </button>
              </div>
              <AmbulanceTierGrid
                tariffs={tariffs}
                selectedType={form.preferredAmbulanceType}
                onSelect={(typeKey) =>
                  setForm((prev) => ({
                    ...prev,
                    preferredAmbulanceType: prev.preferredAmbulanceType === typeKey ? '' : typeKey
                  }))
                }
              />
              <div style={{ marginTop: '0.4rem', fontSize: '0.72rem', color: form.preferredAmbulanceType ? '#166534' : '#475569', fontWeight: 600 }}>
                {form.preferredAmbulanceType
                  ? `Selected ${form.preferredAmbulanceType}: E-Bill will use ₹${tariffs[form.preferredAmbulanceType]?.baseFare} Base + ₹${tariffs[form.preferredAmbulanceType]?.ratePerKm}/km.`
                  : 'No ambulance type locked yet — E-Bill will stay hidden until you select an ambulance type.'}
              </div>
            </div>

            <div
              style={{
                background: form.ambulanceCount >= 10 ? '#fef2f2' : '#f8fafc',
                border: `1px solid ${form.ambulanceCount >= 10 ? '#fecaca' : '#e2e8f0'}`,
                borderRadius: '12px',
                padding: '0.85rem',
                marginBottom: '0.9rem'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                <label className="form-label" style={{ margin: 0, color: form.ambulanceCount >= 10 ? '#991b1b' : '#334155' }}>
                  Number of Ambulances Needed
                </label>
                <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                  {[1, 2, 5, 10, 15, 20].map((qty) => (
                    <button
                      key={qty}
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          ambulanceCount: qty,
                          isAccident: qty >= 5 ? true : prev.isAccident,
                          casualtiesCount: Math.max(prev.casualtiesCount, qty)
                        }))
                      }
                      style={{
                        border: '1px solid #cbd5e1',
                        borderRadius: '999px',
                        padding: '0.22rem 0.6rem',
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: form.ambulanceCount === qty ? '#2563eb' : '#ffffff',
                        color: form.ambulanceCount === qty ? '#ffffff' : '#334155'
                      }}
                    >
                      {qty}{qty >= 10 ? '+' : ''}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="number"
                min="1"
                max="50"
                className="form-control"
                value={form.ambulanceCount}
                onChange={(e) => {
                  const val = Math.max(1, Number(e.target.value) || 1);
                  setForm((prev) => ({
                    ...prev,
                    ambulanceCount: val,
                    isAccident: val >= 5 ? true : prev.isAccident,
                    casualtiesCount: Math.max(prev.casualtiesCount, val)
                  }));
                }}
              />

              {form.ambulanceCount >= 2 && (
                <div style={{ marginTop: '0.55rem', fontSize: '0.78rem', lineHeight: 1.5, color: form.ambulanceCount >= 10 ? '#991b1b' : '#1d4ed8' }}>
                  <strong>{form.ambulanceCount >= 10 ? 'Mass-Casualty / Bulk Dispatch (10+ Units):' : 'Multi-Unit Dispatch:'}</strong>{' '}
                  ResQRoute will immediately dispatch all currently online &amp; available ambulances via XAI, distribute patients across nearby hospitals by ER bed capacity, and escalate any remaining unit shortage to Admin Command &amp; Mutual-Aid Reserve.
                </div>
              )}
            </div>

            <div
              style={{
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: '12px',
                padding: '0.85rem',
                marginBottom: '0.9rem'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.55rem' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#1d4ed8', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <MapPin size={15} /> Current Pickup Location
                </span>
                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-customer"
                    style={{ padding: '0.38rem 0.75rem', fontSize: '0.78rem' }}
                    onClick={handleShareGps}
                    disabled={locating}
                  >
                    <Navigation size={14} /> {locating ? 'Detecting...' : 'Share Current Location'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ padding: '0.38rem 0.7rem', fontSize: '0.78rem' }}
                    onClick={() => setShowPickerMap((v) => !v)}
                  >
                    <MapPin size={14} /> {showPickerMap ? 'Hide Map Picker' : 'Tap Map to Pin'}
                  </button>
                </div>
              </div>

              {showPickerMap && (() => {
                const nearbyPickerHosps = hospitals.filter(
                  (h) => calculateDistanceKm(form.pickupLat, form.pickupLng, h.lat, h.lng) <= 25
                );
                return (
                  <div style={{ marginBottom: '0.75rem' }}>
                    <div style={{ fontSize: '0.74rem', color: '#1e40af', fontWeight: 600, marginBottom: '0.35rem' }}>
                      Tap anywhere on the map to set your exact emergency pickup point:
                    </div>
                    <LiveMap
                      center={[form.pickupLat, form.pickupLng]}
                      pickup={{ lat: form.pickupLat, lng: form.pickupLng, label: 'Selected Pickup Spot' }}
                      hospitals={nearbyPickerHosps.length ? nearbyPickerHosps : hospitals}
                      onMapClick={(lat, lng) => {
                        manualEditedLocRef.current = true;
                        applyDetectedLocation(lat, lng, 'Pinned on Map', `Map Pin (${lat}, ${lng})`);
                      }}
                      height="240px"
                    />
                  </div>
                );
              })()}

              <div className="form-group" style={{ marginBottom: '0.6rem' }}>
                <label className="form-label">Pickup Address / Landmark</label>
                <div style={{ display: 'flex', gap: '0.45rem' }}>
                  <input
                    className="form-control"
                    value={form.pickupAddress}
                    onChange={(e) => {
                      manualEditedLocRef.current = true;
                      setForm({ ...form, pickupAddress: e.target.value });
                    }}
                    placeholder="Street, landmark, city, or GPS"
                    required
                  />
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ padding: '0.4rem 0.7rem', fontSize: '0.76rem', whiteSpace: 'nowrap' }}
                    onClick={handleLocateAddress}
                    disabled={locating}
                  >
                    Find Location
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                <div>
                  <label className="form-label">Latitude</label>
                  <input
                    type="number"
                    step="0.00001"
                    className="form-control"
                    value={form.pickupLat}
                    onChange={(e) => {
                      manualEditedLocRef.current = true;
                      const val = Number(e.target.value);
                      setForm({ ...form, pickupLat: val });
                      scheduleCoordDiscovery(val, form.pickupLng);
                    }}
                    required
                  />
                </div>
                <div>
                  <label className="form-label">Longitude</label>
                  <input
                    type="number"
                    step="0.00001"
                    className="form-control"
                    value={form.pickupLng}
                    onChange={(e) => {
                      manualEditedLocRef.current = true;
                      const val = Number(e.target.value);
                      setForm({ ...form, pickupLng: val });
                      scheduleCoordDiscovery(form.pickupLat, val);
                    }}
                    required
                  />
                </div>
              </div>

              {gpsStatus && (
                <div
                  style={{
                    marginTop: '0.55rem',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    color: gpsCaptured ? '#166534' : '#1d4ed8',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.35rem'
                  }}
                >
                  {gpsCaptured && <CheckCircle2 size={14} />}
                  <span>{gpsStatus}</span>
                </div>
              )}
            </div>

            <div className="form-group">
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={form.isAccident}
                  onChange={(e) => setForm({ ...form, isAccident: e.target.checked })}
                />
                Report as Road / Scene Accident
              </label>
            </div>

            {form.isAccident && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '0.85rem' }}>
                <div>
                  <label className="form-label">Casualties</label>
                  <input
                    type="number"
                    min="1"
                    className="form-control"
                    value={form.casualtiesCount}
                    onChange={(e) => setForm({ ...form, casualtiesCount: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="form-label">Vehicles Involved</label>
                  <input
                    type="number"
                    min="1"
                    className="form-control"
                    value={form.vehiclesInvolved}
                    onChange={(e) => setForm({ ...form, vehiclesInvolved: Number(e.target.value) })}
                  />
                </div>
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Standby Auto-Login Target Driver (if no driver is online)</label>
              <select
                className="form-control"
                value={form.preferredDriverId}
                onChange={(e) => setForm({ ...form, preferredDriverId: e.target.value })}
              >
                <option value="">Auto-Select Best Standby Driver (after 90s wait)</option>
                {driversList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.status})
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">Patient Notes / Symptoms</label>
              <textarea
                rows="2"
                className="form-control"
                placeholder="Describe patient condition or symptoms (optional)"
                value={form.patientNotes}
                onChange={(e) => setForm({ ...form, patientNotes: e.target.value })}
              />
            </div>

            {bookingError && (
              <div
                role="alert"
                style={{
                  background: '#fee2e2',
                  border: '1px solid #fca5a5',
                  color: '#991b1b',
                  padding: '0.75rem 0.9rem',
                  borderRadius: '10px',
                  fontSize: '0.86rem',
                  fontWeight: 700,
                  marginBottom: '0.85rem'
                }}
              >
                <div>{bookingError}</div>
                {form.ambulanceCount >= 2 && (
                  <div style={{ marginTop: '0.55rem' }}>
                    <button
                      type="button"
                      className="btn btn-driver"
                      style={{ fontSize: '0.78rem', padding: '0.42rem 0.75rem' }}
                      onClick={handleEscalateMassCasualty}
                    >
                      Send Mass-Casualty Alert ({form.ambulanceCount} Units) to Admin Command
                    </button>
                  </div>
                )}
              </div>
            )}

            {escalationNotice && (
              <div
                style={{
                  background: '#ede9fe',
                  border: '1px solid #c4b5fd',
                  color: '#5b21b6',
                  padding: '0.75rem 0.9rem',
                  borderRadius: '10px',
                  fontSize: '0.84rem',
                  fontWeight: 700,
                  marginBottom: '0.85rem'
                }}
              >
                {escalationNotice}
              </div>
            )}

            {form.preferredHospitalId && (
              <div style={{ background: '#f5f3ff', border: '1px solid #c4b5fd', color: '#5b21b6', padding: '0.6rem 0.85rem', borderRadius: '9px', fontSize: '0.82rem', fontWeight: 700, marginBottom: '0.85rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                <span>
                  Target Hospital Selected: {hospitals.find((h) => Number(h.id) === Number(form.preferredHospitalId))?.name}
                </span>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ padding: '0.2rem 0.5rem', fontSize: '0.72rem' }}
                  onClick={() => setForm((prev) => ({ ...prev, preferredHospitalId: null }))}
                >
                  Auto-Select Best
                </button>
              </div>
            )}

            <button type="submit" className="btn btn-customer" style={{ width: '100%', padding: '0.75rem' }} disabled={submitting}>
              <AmbulanceIcon size={17} />{' '}
              {submitting
                ? 'Dispatching Fleet...'
                : form.ambulanceCount > 1
                ? `Dispatch ${form.ambulanceCount} Ambulances & Track Fleet`
                : 'Book Ambulance & Track on Map'}
            </button>
          </form>

          <HospitalRoutesExplorer
            hospitals={hospitals}
            originLat={form.pickupLat}
            originLng={form.pickupLng}
            originLabel={form.pickupAddress || 'Your Pickup Location'}
            severity={form.severity}
            preferredHospitalId={form.preferredHospitalId}
            onSelectPreferredHospital={(id) =>
              setForm((prev) => ({ ...prev, preferredHospitalId: id }))
            }
          />
        </div>
      ) : (
        <div className="grid-2">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
            {isBulkView && (
              <div className="card" style={{ borderTop: '4px solid #dc2626' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
                  <h2 className="card-title" style={{ margin: 0 }}>
                    <AmbulanceIcon size={18} color="#dc2626" /> Multi-Ambulance Dispatch ({bulkResult.requestedCount} Requested)
                  </h2>
                  <span className="badge badge-blue">
                    {bulkResult.dispatchedCount} Dispatched
                  </span>
                </div>

                {bulkResult.unfulfilledCount > 0 && (
                  <div style={{ background: '#fef3c7', border: '1px solid #fde68a', color: '#92400e', padding: '0.65rem 0.8rem', borderRadius: '9px', fontSize: '0.82rem', marginBottom: '0.75rem' }}>
                    <strong>Admin &amp; Mutual-Aid Escalation Active:</strong> {bulkResult.dispatchedCount} online units dispatched immediately; {bulkResult.unfulfilledCount} additional ambulances escalated to Admin Command &amp; Mutual-Aid Reserve.
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', maxHeight: '220px', overflowY: 'auto' }}>
                  {bulkResult.bookings.map((b, idx) => {
                    const r = b.request;
                    const a = r.ambulance;
                    const active = idx === selectedBulkIndex;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSelectedBulkIndex(idx)}
                        style={{
                          textAlign: 'left',
                          padding: '0.6rem 0.75rem',
                          borderRadius: '10px',
                          border: active ? '2px solid #2563eb' : '1px solid #e2e8f0',
                          background: active ? '#eff6ff' : '#ffffff',
                          cursor: 'pointer',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '0.5rem'
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 700, fontSize: '0.85rem' }}>
                            #{idx + 1} · {a?.vehicleNumber} ({a?.ambulanceType})
                          </div>
                          <div style={{ fontSize: '0.75rem', color: '#475569' }}>
                            Driver: {r.driver?.fullName || 'Assigned'} → {r.hospital?.name?.split(' ')[0] || 'Hospital'}
                          </div>
                        </div>
                        <span className="badge badge-blue">
                          {r.estimatedEtaMinutes ?? '—'} min · {r.estimatedDistanceKm ?? '—'} km
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="card" style={{ borderTop: '4px solid #2563eb' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <h2 className="card-title" style={{ margin: 0 }}>
                  <Clock size={18} color="#2563eb" /> Live Dispatch #{req.id}
                </h2>
                <span className="badge badge-blue">{req.status.replaceAll('_', ' ')}</span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.75rem', marginBottom: '0.9rem' }}>
                <div style={{ background: '#eff6ff', padding: '0.75rem', borderRadius: '10px' }}>
                  <div style={{ fontSize: '0.72rem', color: '#1d4ed8', fontWeight: 700 }}>EST. ARRIVAL TIME (ETA)</div>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800, color: '#1e3a8a' }}>
                    {customerEtaMin != null ? `${customerEtaMin} min` : 'Pending'}
                    {customerArrivalClock && (
                      <span style={{ fontSize: '0.84rem', fontWeight: 700, color: '#2563eb', marginLeft: '6px' }}>
                        (~{customerArrivalClock})
                      </span>
                    )}
                  </div>
                </div>
                <div style={{ background: '#f8fafc', padding: '0.75rem', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: '0.72rem', color: '#475569', fontWeight: 700 }}>SPEED · START TIME</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
                    {Math.round(Number(customerSpeedKmh || 0))} km/h
                    <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginLeft: '8px' }}>
                      · Start {formatClockTime(customerStartTime)}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#64748b', marginTop: '2px' }}>
                    Road Distance: {customerDistKm != null ? `${customerDistKm} km` : '—'}
                  </div>
                </div>
              </div>

              {/* Driver-Synced Route Status / Reallocation Banner */}
              {amb && (
                <div
                  style={{
                    marginBottom: '0.85rem',
                    padding: '0.72rem 0.85rem',
                    borderRadius: '10px',
                    border: req.routeConfirmedByDriver
                      ? req.routeChangeCount > 0
                        ? '1.5px solid #7c3aed'
                        : '1.5px solid #16a34a'
                      : '1px solid #f59e0b',
                    background: req.routeConfirmedByDriver
                      ? req.routeChangeCount > 0
                        ? '#f5f3ff'
                        : '#f0fdf4'
                      : '#fffbeb',
                    fontSize: '0.82rem'
                  }}
                >
                  {req.routeConfirmedByDriver ? (
                    req.routeChangeCount > 0 ? (
                      <div style={{ color: '#5b21b6' }}>
                        <div style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.2rem' }}>
                          <GitBranch size={15} /> Route Reallocated by Driver (Updated Live)
                        </div>
                        <div>
                          Switched from <strong>{req.previousRouteLabel || 'Previous Route'}</strong> to{' '}
                          <strong>Route {selectedRouteIndex + 1}: {req.selectedRouteLabel}</strong> · ETA{' '}
                          <strong>{req.estimatedEtaMinutes ?? activeDriverRoute?.predictedEtaMinutes} min</strong> (
                          {req.estimatedDistanceKm ?? activeDriverRoute?.roadDistanceKm} km).
                        </div>
                      </div>
                    ) : (
                      <div style={{ color: '#166534' }}>
                        <div style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.15rem' }}>
                          <CheckCircle2 size={15} /> Route Confirmed by Driver
                        </div>
                        <div>
                          Active corridor: <strong>Route {selectedRouteIndex + 1}: {req.selectedRouteLabel}</strong> ·{' '}
                          <strong>{req.estimatedEtaMinutes ?? activeDriverRoute?.predictedEtaMinutes} min</strong> (
                          {req.estimatedDistanceKm ?? activeDriverRoute?.roadDistanceKm} km).
                        </div>
                      </div>
                    )
                  ) : (
                    <div style={{ color: '#92400e', display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 600 }}>
                      <RouteIcon size={15} />{' '}
                      {currentRouteLeg === 'TO_HOSPITAL'
                        ? `Arrived at Pickup! Waiting for Driver to choose route to ${hosp?.name || 'Hospital'}...`
                        : 'Waiting for Driver to select one of the ML-predicted routes in Driver Mode...'}
                    </div>
                  )}
                </div>
              )}

              <div style={{ fontSize: '0.82rem', color: '#475569', marginBottom: '0.75rem', lineHeight: 1.5 }}>
                <div><strong>Patient:</strong> {req.patientName || req.customer?.fullName}</div>
                <div><strong>Booked By (Customer):</strong> {req.customer?.fullName} ({req.customer?.phone})</div>
                <div><strong>Pickup:</strong> {req.pickupAddress} ({req.pickupLat}, {req.pickupLng})</div>
              </div>

              <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
                {STATUS_STEPS.map((step) => {
                  const activeIdx = STATUS_STEPS.indexOf(req.status);
                  const stepIdx = STATUS_STEPS.indexOf(step);
                  const done = stepIdx <= activeIdx;
                  return (
                    <span
                      key={step}
                      className={`badge ${done ? 'badge-blue' : 'badge-slate'}`}
                      style={{ opacity: done ? 1 : 0.55, fontSize: '0.68rem' }}
                    >
                      {step.replaceAll('_', ' ')}
                    </span>
                  );
                })}
              </div>

              {!amb && req.status === 'REQUESTED' && (() => {
                const remainSec = req.autoLoginAt
                  ? Math.max(0, Math.ceil((new Date(req.autoLoginAt).getTime() - nowMs) / 1000))
                  : null;
                const mins = remainSec != null ? String(Math.floor(remainSec / 60)).padStart(2, '0') : '01';
                const secs = remainSec != null ? String(remainSec % 60).padStart(2, '0') : '30';
                return (
                  <div style={{ background: '#fef3c7', border: '1.5px solid #f59e0b', color: '#92400e', padding: '0.8rem', borderRadius: '10px', fontSize: '0.84rem', marginBottom: '0.75rem' }}>
                    <div style={{ fontWeight: 800, marginBottom: '0.2rem' }}>
                      No Driver Manually Logged In — Auto-Login Standby Armed
                    </div>
                    {req.standbyTargetDriverName ? (
                      <div>
                        If no driver logs in manually, standby driver{' '}
                        <strong>{req.standbyTargetDriverName}</strong> ({req.standbyTargetVehicle}) will be{' '}
                        <strong>auto-logged in &amp; dispatched</strong> in{' '}
                        <span className="badge badge-red" style={{ fontSize: '0.78rem' }}>
                          {remainSec != null ? `${mins}:${secs}` : '1-2 min'}
                        </span>
                        .
                      </div>
                    ) : (
                      <div>Your emergency request is queued and will be auto-assigned as soon as a standby driver is activated.</div>
                    )}
                  </div>
                );
              })()}

              {req.autoLoggedIn && (
                <div style={{ background: '#dbeafe', border: '1.5px solid #3b82f6', color: '#1e3a8a', padding: '0.72rem 0.85rem', borderRadius: '10px', fontSize: '0.82rem', fontWeight: 700, marginBottom: '0.75rem' }}>
                  AUTO-LOGIN RESCUE ACTIVATED: {req.autoLoginNote || `${drv?.fullName || 'Standby driver'} was automatically logged in after the 90s missed-login timeout.`}
                </div>
              )}

              {amb && (() => {
                const ambTariff = getTariffForAmbulance(amb, tariffs);
                const billUnlocked = Boolean(req.ambulanceTypeSelected || req.status === 'COMPLETED');
                return (
                  <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '0.75rem', fontSize: '0.86rem' }}>
                    <div style={{ fontWeight: 700, marginBottom: '0.35rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <AmbulanceIcon size={16} color="#2563eb" /> {amb.vehicleNumber} ({amb.ambulanceType})
                      </span>
                      {billUnlocked && (
                        <span className="badge badge-green" style={{ fontSize: '0.72rem' }}>
                          ₹{ambTariff.baseFare} Base + ₹{ambTariff.ratePerKm}/km
                        </span>
                      )}
                    </div>
                    {req.dispatchOriginLat != null && (
                      <div style={{ color: '#0f766e', fontWeight: 600, fontSize: '0.8rem', marginBottom: '0.25rem' }}>
                        Starting Location: {req.dispatchOriginName || 'Specific Dispatch Base'} ({req.dispatchOriginLat}, {req.dispatchOriginLng})
                      </div>
                    )}
                    <div style={{ color: '#475569', marginBottom: '0.5rem' }}>
                      Onboard Equipment: {amb.equipmentList}
                    </div>
                  </div>
                );
              })()}

              {drv && (
                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '0.75rem', fontSize: '0.86rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                      <UserCheck size={15} color="#2563eb" /> {drv.fullName}
                    </div>
                    <div style={{ color: '#475569', fontSize: '0.78rem' }}>
                      License: {drv.licenseNumber} · Rating {drv.rating} ★
                    </div>
                  </div>
                  <a href={`tel:${drv.phone}`} className="btn btn-outline" style={{ textDecoration: 'none', padding: '0.4rem 0.7rem' }}>
                    <Phone size={14} /> {drv.phone}
                  </a>
                </div>
              )}

              {hosp && (
                <div style={{ borderTop: '1px solid #e2e8f0', marginTop: '0.75rem', paddingTop: '0.75rem', fontSize: '0.84rem' }}>
                  <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.35rem', color: '#6d28d9' }}>
                    <HospitalIcon size={15} /> Receiving Hospital: {hosp.name}
                  </div>
                  <div style={{ color: '#475569', fontSize: '0.78rem' }}>
                    {hosp.address} · ER Beds: {hosp.availableErBeds} | ICU Beds: {hosp.availableIcuBeds}
                  </div>
                </div>
              )}
            </div>

            {req.ambulanceTypeSelected || req.status === 'COMPLETED' ? (
              <EbillCard
                request={req}
                accentColor="#2563eb"
                onMarkPaid={handleMarkBillPaid}
              />
            ) : (
              <div className="card" style={{ borderTop: '4px solid #2563eb', background: '#f8fafc' }}>
                <h3 className="card-title" style={{ marginBottom: '0.35rem' }}>
                  Select Ambulance Type to Display E-Bill
                </h3>
                <p style={{ margin: '0 0 0.7rem', fontSize: '0.8rem', color: '#475569' }}>
                  Choose the ambulance tier below to calculate and reveal the live service E-Bill (no upfront charge shown before selection).
                </p>
                <AmbulanceTierGrid
                  tariffs={tariffs}
                  disabled={selectingType}
                  onSelect={(typeKey) => handleSelectBookingAmbType(req.id, typeKey)}
                />
              </div>
            )}

            <XaiPanel
              xaiLog={displayedBooking?.xaiLog}
              candidates={displayedBooking?.candidates}
              accentColor="#2563eb"
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
            <div className="card">
              <h3 className="card-title">
                <MapPin size={18} color="#2563eb" />
                {isBulkView
                  ? `Real-Time Fleet Map & Traffic (${bulkAmbulances.length} Dispatched Units)`
                  : 'Predicted Road Route & Live Traffic Map'}
              </h3>
              <LiveMap
                pickup={{ lat: req.pickupLat, lng: req.pickupLng, label: 'Emergency Pickup' }}
                dispatchOrigin={
                  req.dispatchOriginLat != null && req.dispatchOriginLng != null
                    ? { lat: req.dispatchOriginLat, lng: req.dispatchOriginLng, label: req.dispatchOriginName || 'Dispatch Base' }
                    : null
                }
                ambulances={bulkAmbulances}
                hospitals={isBulkView ? hospitals : hosp ? [hosp] : hospitals}
                routePoints={routePoints}
                routes={bulkRoutes}
                allRoutes={routeAnalysis?.allRoutes || []}
                selectedRouteIndex={selectedRouteIndex}
                onSelectRoute={req.routeConfirmedByDriver ? undefined : setSelectedRouteIndex}
                trafficSegments={activeDriverRoute?.trafficSegments || routeAnalysis?.trafficSegments || []}
                trafficZones={routeAnalysis?.allTrafficZones || routeAnalysis?.trafficZones || []}
                telemetry={customerTelemetry}
                routeColor="#2563eb"
                height="480px"
              />
            </div>

            <RouteTrafficCard
              analysis={routeAnalysis}
              selectedRouteIndex={selectedRouteIndex}
              onSelectRoute={req.routeConfirmedByDriver ? undefined : setSelectedRouteIndex}
              accentColor="#2563eb"
              routeConfirmed={Boolean(req.routeConfirmedByDriver)}
              actionMode="customer"
              selectable={!req.routeConfirmedByDriver}
            />
          </div>
        </div>
      )}

      {req && (
        <HospitalRoutesExplorer
          hospitals={hospitals}
          originLat={amb && req.status === 'IN_TRANSIT_TO_HOSPITAL' ? amb.currentLat : req.pickupLat}
          originLng={amb && req.status === 'IN_TRANSIT_TO_HOSPITAL' ? amb.currentLng : req.pickupLng}
          originLabel={amb && req.status === 'IN_TRANSIT_TO_HOSPITAL' ? 'Current Ambulance GPS' : 'Emergency Pickup Spot'}
          severity={req.severity}
          assignedHospitalId={hosp?.id || null}
        />
      )}
    </div>
  );
}

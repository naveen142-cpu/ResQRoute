import {
  calculateDistanceKm,
  estimateEtaMinutes,
  evaluateXaiCandidates,
  scoreCandidatesWithMl,
  selectBestHospital
} from '../utils/xaiEngine';
import {
  AMBULANCE_TARIFF,
  buildAmbulanceEbill,
  getSharedTariffs,
  normalizeTariffs,
  setSharedTariffs
} from '../utils/billing';

const PAGE_HOST =
  typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : 'localhost';
const PRIMARY_API_BASE = import.meta.env.VITE_API_URL || `http://${PAGE_HOST}:8080/api`;
const PROXY_API_BASE = '/api';
const SHARED_API_BASE = import.meta.env.VITE_SHARED_API_URL || `http://${PAGE_HOST}:5001/api`;
const STORE_KEY = 'resqroute_sim_state_v3';
const HEARTBEAT_KEY = 'resqroute_active_drivers_v1';
const HEARTBEAT_TTL_MS = 5 * 60 * 1000;
const AUTO_LOGIN_DELAY_SEC = 90;
const STATION_OFFSETS = [
  [0.014, 0.016],
  [-0.017, 0.011],
  [0.019, -0.014],
  [-0.013, -0.018]
];
const STATION_LABELS = [
  'North Dispatch Base · EMS Zone A',
  'East Dispatch Hub · EMS Zone B',
  'West Dispatch Station · EMS Zone C',
  'South Standby Depot · EMS Zone D'
];

function getStationLabel(unitIdx = 0) {
  return STATION_LABELS[Math.abs(Number(unitIdx) || 0) % STATION_LABELS.length];
}

export function getStationOffsetCoords(anchorLat, anchorLng, unitIdx = 0) {
  const [dLat, dLng] = STATION_OFFSETS[Math.abs(Number(unitIdx) || 0) % STATION_OFFSETS.length];
  return {
    lat: Math.round((Number(anchorLat) + dLat) * 100000) / 100000,
    lng: Math.round((Number(anchorLng) + dLng) * 100000) / 100000
  };
}

const CHANNEL_NAME = 'resqroute_sync_channel';

let activeApiBase = null;
let backendKind = 'CHECKING'; // 'SPRING_BOOT' | 'SHARED_LIVE' | 'LOCAL_SIM'
let backendProbePromise = null;
let lastSimProbeTs = 0;

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

function loadHeartbeats() {
  try {
    return JSON.parse(localStorage.getItem(HEARTBEAT_KEY) || '{}');
  } catch (_) {
    return {};
  }
}

function saveHeartbeats(map) {
  localStorage.setItem(HEARTBEAT_KEY, JSON.stringify(map));
}

function pruneStaleDrivers(state) {
  const hb = loadHeartbeats();
  const now = Date.now();
  let hbChanged = false;
  const liveDriverIds = new Set();

  Object.entries(hb).forEach(([key, entry]) => {
    if (!entry || now - entry.lastSeen > HEARTBEAT_TTL_MS) {
      delete hb[key];
      hbChanged = true;
    } else {
      liveDriverIds.add(Number(entry.driverId));
    }
  });

  if (hbChanged) saveHeartbeats(hb);

  let stateChanged = false;
  state.drivers.forEach((d) => {
    if (d.status === 'ONLINE' && !liveDriverIds.has(Number(d.id))) {
      d.status = 'OFFLINE';
      stateChanged = true;
    }
  });
  if (stateChanged) saveSim(state);
}

function processPendingAutoLoginsSim(state) {
  const nowSec = Date.now() / 1000;
  let changed = false;

  state.requests.forEach((req) => {
    if (req.status !== 'REQUESTED' || req.autoLoginEpoch == null || nowSec < Number(req.autoLoginEpoch)) {
      return;
    }

    let fleet = hydrateFleet(state);
    let rankedOnline = evaluateXaiCandidates(
      fleet,
      req.emergencyType,
      req.severity,
      req.pickupLat,
      req.pickupLng,
      [],
      false
    );
    let wasAutoLogged = false;

    if (rankedOnline.length === 0) {
      let targetDrv =
        req.standbyTargetDriverId != null
          ? state.drivers.find((d) => Number(d.id) === Number(req.standbyTargetDriverId) && d.status !== 'ON_TRIP')
          : null;
      if (!targetDrv) {
        const offlineRanked = evaluateXaiCandidates(
          fleet,
          req.emergencyType,
          req.severity,
          req.pickupLat,
          req.pickupLng,
          [],
          true
        );
        if (offlineRanked.length > 0) {
          const targetAmb = state.ambulances.find((a) => a.id === offlineRanked[0].ambulanceId);
          targetDrv = state.drivers.find((d) => d.id === targetAmb?.driverId) || null;
        }
      }
      if (targetDrv) {
        targetDrv.status = 'ONLINE';
        const hb = loadHeartbeats();
        hb[`${targetDrv.id}_autologin`] = {
          driverId: Number(targetDrv.id),
          tabId: 'autologin',
          lastSeen: Date.now(),
          autoLogin: true
        };
        saveHeartbeats(hb);
        wasAutoLogged = true;
        fleet = hydrateFleet(state);
        rankedOnline = evaluateXaiCandidates(
          fleet,
          req.emergencyType,
          req.severity,
          req.pickupLat,
          req.pickupLng,
          [],
          false
        );
      }
    }

    if (rankedOnline.length === 0) return;

    const winner =
      rankedOnline.find((c) => {
        const a = state.ambulances.find((x) => x.id === c.ambulanceId);
        return req.standbyTargetDriverId != null && Number(a?.driverId) === Number(req.standbyTargetDriverId);
      }) || rankedOnline[0];

    const amb = state.ambulances.find((a) => a.id === winner.ambulanceId);
    amb.status = 'DISPATCHED';
    amb.currentSpeedKmh = 0;
    const drv = state.drivers.find((d) => d.id === amb.driverId) || null;
    if (drv) drv.status = 'ON_TRIP';
    const hosp = state.hospitals.find((h) => h.id === req.hospitalId) || null;

    req.ambulanceId = amb.id;
    req.driverId = drv ? drv.id : null;
    req.status = 'ASSIGNED';
    req.estimatedDistanceKm = winner.distanceKm;
    req.estimatedEtaMinutes = winner.etaMinutes;
    req.initialPickupKm = winner.distanceKm;
    req.pickupLegKm = 0;
    req.hospitalLegKm = 0;
    req.distanceTravelledKm = 0;
    req.lastAmbLat = amb.currentLat;
    req.lastAmbLng = amb.currentLng;
    req.dispatchOriginLat = amb.currentLat;
    req.dispatchOriginLng = amb.currentLng;
    req.dispatchOriginName = amb.baseLocationName || getStationLabel(amb.id - 1);
    req.tripStartedAt = new Date().toISOString();
    req.autoLoggedIn = wasAutoLogged;
    req.autoLoggedInAt = wasAutoLogged ? new Date().toISOString() : null;
    if (wasAutoLogged && drv) {
      req.autoLoginNote = `Driver ${drv.fullName} missed manual login and was auto-logged in after ${AUTO_LOGIN_DELAY_SEC}s standby timeout.`;
    }
    delete req.autoLoginEpoch;
    syncSimEbill(state, req, false);

    const prefix = wasAutoLogged ? '[AUTO-LOGIN STANDBY RESCUE] ' : '';
    state.xaiLogs.unshift({
      id: ++state.nextId,
      emergencyRequestId: req.id,
      selectedAmbulanceId: amb.id,
      totalScore: winner.totalScore,
      availabilityScore: winner.availabilityScore,
      etaScore: winner.etaScore,
      equipmentScore: winner.equipmentScore,
      estimatedEtaMinutes: winner.etaMinutes,
      estimatedDistanceKm: winner.distanceKm,
      matchedEquipment: winner.matchedEquipment.join(','),
      missingEquipment: winner.missingEquipment.join(','),
      explanationSummary: `${prefix}Dispatched ${winner.vehicleNumber} (${winner.ambulanceType}) with ${winner.totalScore}/100 confidence (ETA ${winner.etaMinutes} min, ${winner.distanceKm} km).`,
      candidateBreakdownJson: JSON.stringify(rankedOnline),
      createdAt: new Date().toISOString()
    });
    changed = true;
  });

  if (changed) saveSim(state);
}

let useSimulationMode = false;
const modeListeners = new Set();

export function getSimulationMode() {
  return useSimulationMode;
}

export function getBackendKind() {
  return backendKind;
}

export function setSimulationMode(val) {
  useSimulationMode = val;
  if (val) {
    activeApiBase = null;
    backendKind = 'LOCAL_SIM';
  }
  modeListeners.forEach((cb) => cb(useSimulationMode, backendKind));
}

export function subscribeModeChange(cb) {
  modeListeners.add(cb);
  return () => modeListeners.delete(cb);
}

export function subscribeSimSync(cb) {
  const channelHandler = (event) => cb(event.data);
  if (channel) channel.addEventListener('message', channelHandler);

  const storageHandler = (event) => {
    if (!event.key || event.key === STORE_KEY) {
      cb({ type: 'STORAGE_SYNC', ts: Date.now() });
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', storageHandler);
  }

  return () => {
    if (channel) channel.removeEventListener('message', channelHandler);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', storageHandler);
    }
  };
}

function initialSimState() {
  return {
    nextId: 100,
    customers: [
      {
        id: 1,
        fullName: 'Aarav Sharma',
        email: 'aarav@resqroute.io',
        phone: '+91-9876543210',
        bloodGroup: 'O+',
        emergencyContactName: 'Priya Sharma',
        emergencyContactPhone: '+91-9876543211',
        role: 'CUSTOMER'
      },
      {
        id: 2,
        fullName: 'Meera Nair',
        email: 'meera@resqroute.io',
        phone: '+91-9811122233',
        bloodGroup: 'A+',
        emergencyContactName: 'Rohan Nair',
        emergencyContactPhone: '+91-9811122234',
        role: 'CUSTOMER'
      }
    ],
    drivers: [
      { id: 1, fullName: 'Rajesh Kumar', phone: '+91-9001100111', email: 'rajesh.driver@resqroute.io', licenseNumber: 'DL-AMB-2021-001', experienceYears: 7, rating: 4.92, status: 'OFFLINE' },
      { id: 2, fullName: 'Suresh Patel', phone: '+91-9001100222', email: 'suresh.driver@resqroute.io', licenseNumber: 'DL-AMB-2020-014', experienceYears: 5, rating: 4.84, status: 'OFFLINE' },
      { id: 3, fullName: 'Ananya Verma', phone: '+91-9001100333', email: 'ananya.driver@resqroute.io', licenseNumber: 'DL-AMB-2022-039', experienceYears: 4, rating: 4.95, status: 'OFFLINE' },
      { id: 4, fullName: 'Karthik Reddy', phone: '+91-9001100444', email: 'karthik.driver@resqroute.io', licenseNumber: 'DL-AMB-2019-008', experienceYears: 9, rating: 4.78, status: 'OFFLINE' }
    ],
    ambulances: [
      { id: 1, vehicleNumber: 'TN-30-EM-1081', ambulanceType: 'ICU', equipmentList: AMBULANCE_TARIFF.ICU.defaultEquipment, status: 'AVAILABLE', currentLat: 12.9765, currentLng: 77.5993, fuelLevel: 92, driverId: 1 },
      { id: 2, vehicleNumber: 'TN-30-EM-1082', ambulanceType: 'ALS', equipmentList: AMBULANCE_TARIFF.ALS.defaultEquipment, status: 'AVAILABLE', currentLat: 12.9612, currentLng: 77.6387, fuelLevel: 86, driverId: 2 },
      { id: 3, vehicleNumber: 'TN-30-EM-1083', ambulanceType: 'NEONATAL', equipmentList: AMBULANCE_TARIFF.NEONATAL.defaultEquipment, status: 'AVAILABLE', currentLat: 12.9918, currentLng: 77.5698, fuelLevel: 95, driverId: 3 },
      { id: 4, vehicleNumber: 'TN-30-EM-1084', ambulanceType: 'BLS', equipmentList: AMBULANCE_TARIFF.BLS.defaultEquipment, status: 'AVAILABLE', currentLat: 12.9352, currentLng: 77.6245, fuelLevel: 78, driverId: 4 }
    ],
    tariffs: normalizeTariffs({}),
    hospitals: [
      { id: 1, name: 'St. Jude Apex Trauma & Heart Institute', address: '14 MG Road, Central Medical District', phone: '+91-80-40001100', lat: 12.9752, lng: 77.6062, traumaLevel: 'LEVEL_1', availableErBeds: 14, availableIcuBeds: 7, specialties: 'CARDIAC,TRAUMA,RESPIRATORY,NEURO' },
      { id: 2, name: 'Metro Lifecare Emergency Hospital', address: '88 Indiranagar 100ft Road', phone: '+91-80-40002200', lat: 12.9718, lng: 77.6412, traumaLevel: 'LEVEL_1', availableErBeds: 11, availableIcuBeds: 5, specialties: 'CARDIAC,TRAUMA,OBSTETRIC,GENERAL' },
      { id: 3, name: 'Hope Maternal & Critical Care Center', address: '22 Malleswaram West', phone: '+91-80-40003300', lat: 13.0031, lng: 77.5643, traumaLevel: 'LEVEL_2', availableErBeds: 9, availableIcuBeds: 4, specialties: 'OBSTETRIC,RESPIRATORY,GENERAL' }
    ],
    requests: [
      {
        id: 1,
        customerId: 2,
        ambulanceId: 2,
        driverId: 2,
        hospitalId: 2,
        emergencyType: 'TRAUMA',
        severity: 'HIGH',
        pickupLat: 12.9562,
        pickupLng: 77.641,
        pickupAddress: 'Domlur Flyover Junction',
        patientNotes: 'Two-wheeler collision, conscious patient with leg fracture',
        status: 'COMPLETED',
        estimatedDistanceKm: 0.61,
        estimatedEtaMinutes: 2,
        createdAt: new Date(Date.now() - 3600 * 1000).toISOString()
      }
    ],
    accidents: [
      {
        id: 1,
        emergencyRequestId: 1,
        locationDescription: 'Domlur Flyover Junction Eastbound',
        lat: 12.9562,
        lng: 77.641,
        accidentType: 'Road Traffic Collision',
        casualtiesCount: 1,
        vehiclesInvolved: 2,
        severity: 'HIGH',
        responderNotes: 'Trauma stabilization applied on scene; transported to Metro Lifecare.',
        reportedAt: new Date(Date.now() - 3500 * 1000).toISOString()
      }
    ],
    xaiLogs: [
      {
        id: 1,
        emergencyRequestId: 1,
        selectedAmbulanceId: 2,
        totalScore: 92.4,
        availabilityScore: 96,
        etaScore: 94,
        equipmentScore: 86.67,
        estimatedEtaMinutes: 2,
        estimatedDistanceKm: 0.61,
        matchedEquipment: 'TraumaKit,Stretcher,Oxygen',
        missingEquipment: '',
        explanationSummary:
          'Selected TN-30-EM-1082 (ALS) with 92.4/100 overall confidence: fastest arrival (2 min, 0.61 km) and full trauma stabilization equipment match.',
        candidateBreakdownJson: '[]',
        createdAt: new Date(Date.now() - 3600 * 1000).toISOString()
      }
    ]
  };
}

function loadSim() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const migrated = raw.includes('KA-01-EM-') ? raw.replace(/KA-01-EM-/g, 'TN-30-EM-') : raw;
      if (migrated !== raw) localStorage.setItem(STORE_KEY, migrated);
      const parsed = JSON.parse(migrated);
      parsed.tariffs = normalizeTariffs(parsed.tariffs || {});
      return parsed;
    }
  } catch (_) {}
  const init = initialSimState();
  localStorage.setItem(STORE_KEY, JSON.stringify(init));
  return init;
}

function emitSync() {
  if (channel) channel.postMessage({ type: 'SYNC', ts: Date.now() });
}

function saveSim(state) {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
  emitSync();
}

function upsertSimCustomer(state, payload = {}) {
  const rawId = payload.customerId ? Number(payload.customerId) : null;
  const name = String(payload.customerName || payload.fullName || '').trim();
  const phone = String(payload.customerPhone || payload.phone || '').trim();
  const email = String(payload.customerEmail || payload.email || '').trim().toLowerCase();

  let match = null;
  if (rawId) {
    const byId = state.customers.find((c) => c.id === rawId);
    if (byId && (!name || byId.fullName?.toLowerCase() === name.toLowerCase())) {
      match = byId;
    }
  }
  if (!match && email && !email.endsWith('@resqroute.io')) {
    match = state.customers.find((c) => c.email?.toLowerCase() === email) || null;
  }
  if (!match && phone) {
    match = state.customers.find((c) => c.phone === phone && (!name || c.fullName?.toLowerCase() === name.toLowerCase())) || null;
  }
  if (!match && name) {
    match = state.customers.find((c) => c.fullName?.toLowerCase() === name.toLowerCase()) || null;
  }

  if (match) {
    if (name && (!match.fullName || match.fullName.toLowerCase() === name.toLowerCase() || rawId === match.id)) {
      match.fullName = name;
    }
    if (phone) match.phone = phone;
    if (email && !email.endsWith('@resqroute.io')) match.email = email;
    if (payload.bloodGroup) match.bloodGroup = payload.bloodGroup;
    return match.id;
  }

  if (name || email || phone) {
    const cid = ++state.nextId;
    state.customers.push({
      id: cid,
      fullName: name || (email ? email.split('@')[0] : 'Emergency Caller'),
      phone: phone || '+91-9000000000',
      email: email || `caller.${cid}@resqroute.io`,
      bloodGroup: payload.bloodGroup || 'Unknown',
      role: 'CUSTOMER'
    });
    return cid;
  }
  return rawId || 1;
}

function syncSimEbill(state, req, isFinal = false) {
  if (!req) return;
  if (isFinal || req.ambulanceTypeSelected) {
    const hyd = hydrateRequest(state, req);
    req.ebill = buildAmbulanceEbill(hyd, hyd.ambulance, hyd.driver, hyd.hospital, isFinal);
  } else {
    req.ebill = null;
  }
}

function hydrateFleet(state) {
  return state.ambulances.map((a) => ({
    ...a,
    driver: state.drivers.find((d) => d.id === a.driverId) || null
  }));
}

function hydrateRequest(state, r) {
  return {
    ...r,
    customer: state.customers.find((c) => c.id === r.customerId) || { fullName: r.customerName || 'Emergency Caller', phone: r.customerPhone || '' },
    ambulance: state.ambulances.find((a) => a.id === r.ambulanceId) || null,
    driver: state.drivers.find((d) => d.id === r.driverId) || null,
    hospital: state.hospitals.find((h) => h.id === r.hospitalId) || null
  };
}

async function probeUrl(url, timeoutMs = 900) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    return ct.includes('application/json');
  } catch (_) {
    clearTimeout(timer);
    return false;
  }
}

async function resolveBackend(force = false) {
  if (!force && activeApiBase) return activeApiBase;
  if (backendProbePromise && !force) return backendProbePromise;

  backendProbePromise = (async () => {
    if (await probeUrl(`${PRIMARY_API_BASE}/admin/overview`, 700)) {
      activeApiBase = PRIMARY_API_BASE;
      backendKind = 'SPRING_BOOT';
      useSimulationMode = false;
      modeListeners.forEach((cb) => cb(false, backendKind));
      return activeApiBase;
    }
    if (await probeUrl(`${PROXY_API_BASE}/admin/overview`, 1100)) {
      activeApiBase = PROXY_API_BASE;
      backendKind = 'SHARED_LIVE';
      useSimulationMode = false;
      modeListeners.forEach((cb) => cb(false, backendKind));
      return activeApiBase;
    }
    if (await probeUrl(`${SHARED_API_BASE}/admin/overview`, 1400)) {
      activeApiBase = SHARED_API_BASE;
      backendKind = 'SHARED_LIVE';
      useSimulationMode = false;
      modeListeners.forEach((cb) => cb(false, backendKind));
      return activeApiBase;
    }
    activeApiBase = null;
    backendKind = 'LOCAL_SIM';
    useSimulationMode = true;
    modeListeners.forEach((cb) => cb(true, backendKind));
    return null;
  })();

  try {
    return await backendProbePromise;
  } finally {
    backendProbePromise = null;
  }
}

async function tryFetch(path, options = {}, timeoutMs = 4500) {
  if (useSimulationMode) {
    if (Date.now() - lastSimProbeTs < 5000) throw new Error('SIM_MODE');
    lastSimProbeTs = Date.now();
    const recovered = await resolveBackend(true);
    if (!recovered) throw new Error('SIM_MODE');
  }
  const base = activeApiBase || (await resolveBackend(false));
  if (!base) throw new Error('NO_BACKEND');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}${path}`, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      signal: controller.signal,
      ...options
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    clearTimeout(timer);
    // Do not permanently lock the app into simulation mode because one external-lookup
    // endpoint timed out; re-probe the server health first.
    if (!err?.message?.startsWith('HTTP ') && err?.name !== 'AbortError') {
      const alive = await probeUrl(`${base}/admin/overview`, 1000);
      if (!alive) setSimulationMode(true);
    }
    throw err;
  }
}

export const api = {
  async checkBackend(force = false) {
    const base = await resolveBackend(force);
    return Boolean(base);
  },

  async bookAmbulance(payload) {
    try {
      const res = await tryFetch('/customer/bookings', { method: 'POST', body: JSON.stringify(payload) });
      emitSync();
      return res;
    } catch (_) {
      const state = loadSim();
      pruneStaleDrivers(state);
      const nearestAvailableDist = Math.min(
        ...state.ambulances
          .filter((a) => a.status === 'AVAILABLE')
          .map((a) => calculateDistanceKm(a.currentLat, a.currentLng, payload.pickupLat, payload.pickupLng)),
        Infinity
      );
      state.ambulances.forEach((a, idx) => {
        if (a.status !== 'AVAILABLE') return;
        const ambDist = calculateDistanceKm(a.currentLat, a.currentLng, payload.pickupLat, payload.pickupLng);
        if (nearestAvailableDist > 25 || ambDist < 0.8 || (ambDist < 1.2 && !a.customBaseSpot)) {
          const st = getStationOffsetCoords(payload.pickupLat, payload.pickupLng, idx);
          a.currentLat = st.lat;
          a.currentLng = st.lng;
          a.customBaseSpot = false;
          a.baseLocationName = getStationLabel(idx);
        } else if (!a.baseLocationName) {
          a.baseLocationName = getStationLabel(idx);
        }
      });
      if (nearestAvailableDist > 25) {
        const hasNearbyHosp = state.hospitals.some(
          (h) => calculateDistanceKm(h.lat, h.lng, payload.pickupLat, payload.pickupLng) <= 15
        );
        if (!hasNearbyHosp) {
          state.hospitals.forEach((h, idx) => {
            if (!h.source) {
              const [dLat, dLng] = STATION_OFFSETS[(idx + 1) % STATION_OFFSETS.length];
              h.lat = Math.round((payload.pickupLat - dLat * 1.1) * 100000) / 100000;
              h.lng = Math.round((payload.pickupLng - dLng * 1.1) * 100000) / 100000;
            }
          });
        }
      }
      const fleet = hydrateFleet(state);
      const baseRanked = evaluateXaiCandidates(
        fleet,
        payload.emergencyType,
        payload.severity,
        payload.pickupLat,
        payload.pickupLng,
        [],
        false,
        payload.preferredAmbulanceType || null
      );
      const hospital =
        (payload.preferredHospitalId &&
          state.hospitals.find((h) => Number(h.id) === Number(payload.preferredHospitalId))) ||
        selectBestHospital(state.hospitals, payload.emergencyType, payload.pickupLat, payload.pickupLng);
      const id = ++state.nextId;

      const customerId = upsertSimCustomer(state, payload);

      if (baseRanked.length === 0) {
        const offlineRanked = evaluateXaiCandidates(
          fleet,
          payload.emergencyType,
          payload.severity,
          payload.pickupLat,
          payload.pickupLng,
          [],
          true,
          payload.preferredAmbulanceType || null
        );
        let targetCand = null;
        if (payload.preferredDriverId != null && payload.preferredDriverId !== '') {
          targetCand =
            offlineRanked.find((c) => {
              const a = state.ambulances.find((x) => x.id === c.ambulanceId);
              return Number(a?.driverId) === Number(payload.preferredDriverId);
            }) || null;
        }
        if (!targetCand && offlineRanked.length > 0) targetCand = offlineRanked[0];

        if (!targetCand) {
          const busyCount = state.drivers.filter((d) => d.status === 'ON_TRIP').length;
          return {
            noDriversFound: true,
            message:
              busyCount > 0
                ? 'All drivers are currently busy on active trips. Complete a trip in Driver Mode or add another driver.'
                : 'No standby drivers or available ambulances found.'
          };
        }

        const targetAmb = state.ambulances.find((a) => a.id === targetCand.ambulanceId);
        const autoEpoch = Date.now() / 1000 + AUTO_LOGIN_DELAY_SEC;
        const queuedReq = {
          id,
          customerId,
          customerName: payload.customerName,
          customerPhone: payload.customerPhone,
          patientName: payload.bookingForSelf ? payload.customerName : (payload.patientName || payload.customerName),
          ambulanceId: null,
          driverId: null,
          hospitalId: hospital ? hospital.id : null,
          emergencyType: payload.emergencyType,
          severity: payload.severity,
          pickupLat: payload.pickupLat,
          pickupLng: payload.pickupLng,
          pickupAddress: payload.pickupAddress || 'Live GPS Coordinates',
          patientNotes: payload.patientNotes || '',
          status: 'REQUESTED',
          estimatedDistanceKm: targetCand.distanceKm,
          estimatedEtaMinutes: targetCand.etaMinutes,
          standbyTargetDriverId: targetAmb?.driverId || null,
          standbyTargetDriverName: targetCand.driverName,
          standbyTargetVehicle: targetCand.vehicleNumber,
          standbyTargetAmbType: targetCand.ambulanceType,
          autoLoginSeconds: AUTO_LOGIN_DELAY_SEC,
          autoLoginEpoch: autoEpoch,
          autoLoginAt: new Date(autoEpoch * 1000).toISOString(),
          autoLoggedIn: false,
          tripStartedAt: new Date().toISOString(),
          createdAt: new Date().toISOString()
        };
        state.requests.unshift(queuedReq);
        saveSim(state);
        return {
          request: hydrateRequest(state, queuedReq),
          xaiLog: null,
          candidates: [],
          queuedForAutoLogin: true
        };
      }
      const mlScored = await scoreCandidatesWithMl(baseRanked);
      const ranked = mlScored.candidates;

      const winner = ranked[0] || null;
      let ambId = null;
      let drvId = null;
      let winnerAmb = null;
      let winnerDrv = null;
      if (winner) {
        winnerAmb = state.ambulances.find((a) => a.id === winner.ambulanceId);
        winnerAmb.status = 'DISPATCHED';
        winnerAmb.currentSpeedKmh = 0;
        ambId = winnerAmb.id;
        if (winnerAmb.driverId) {
          winnerDrv = state.drivers.find((d) => d.id === winnerAmb.driverId);
          if (winnerDrv) {
            winnerDrv.status = 'ON_TRIP';
            drvId = winnerDrv.id;
          }
        }
      }

      const req = {
        id,
        customerId,
        customerName: payload.customerName,
        customerPhone: payload.customerPhone,
        patientName: payload.bookingForSelf ? payload.customerName : (payload.patientName || payload.customerName),
        ambulanceId: ambId,
        driverId: drvId,
        hospitalId: hospital ? hospital.id : null,
        emergencyType: payload.emergencyType,
        severity: payload.severity,
        pickupLat: payload.pickupLat,
        pickupLng: payload.pickupLng,
        pickupAddress: payload.pickupAddress || 'Live GPS Coordinates',
        patientNotes: payload.patientNotes || '',
        status: winner ? 'ASSIGNED' : 'REQUESTED',
        estimatedDistanceKm: winner ? winner.distanceKm : null,
        estimatedEtaMinutes: winner ? winner.etaMinutes : null,
        initialPickupKm: winner ? winner.distanceKm : 0,
        pickupLegKm: 0,
        hospitalLegKm: 0,
        distanceTravelledKm: 0,
        lastAmbLat: winnerAmb ? winnerAmb.currentLat : null,
        lastAmbLng: winnerAmb ? winnerAmb.currentLng : null,
        dispatchOriginLat: winnerAmb ? winnerAmb.currentLat : null,
        dispatchOriginLng: winnerAmb ? winnerAmb.currentLng : null,
        dispatchOriginName: winnerAmb ? (winnerAmb.baseLocationName || 'Specific Dispatch Base') : null,
        ambulanceTypeSelected: Boolean(payload.preferredAmbulanceType),
        selectedAmbulanceType: payload.preferredAmbulanceType || (winnerAmb ? winnerAmb.ambulanceType : null),
        tripStartedAt: new Date().toISOString(),
        createdAt: new Date().toISOString()
      };
      syncSimEbill(state, req, false);
      state.requests.unshift(req);

      if (payload.isAccident) {
        state.accidents.unshift({
          id: ++state.nextId,
          emergencyRequestId: id,
          locationDescription: req.pickupAddress,
          lat: req.pickupLat,
          lng: req.pickupLng,
          accidentType: `${req.emergencyType} Incident`,
          casualtiesCount: payload.casualtiesCount || 1,
          vehiclesInvolved: payload.vehiclesInvolved || 1,
          severity: req.severity,
          responderNotes: req.patientNotes || 'Awaiting responder notes',
          reportedAt: new Date().toISOString()
        });
      }

      let xaiLog = null;
      if (winner) {
        const runnerUp = ranked[1] ? ` Outranked ${ranked[1].vehicleNumber} (${ranked[1].totalScore}/100) on combined ETA & readiness.` : '';
        const modelLabel = mlScored.mlModel ? `[${mlScored.mlModel}] ` : '';
        xaiLog = {
          id: ++state.nextId,
          emergencyRequestId: id,
          selectedAmbulanceId: ambId,
          totalScore: winner.totalScore,
          availabilityScore: winner.availabilityScore,
          etaScore: winner.etaScore,
          equipmentScore: winner.equipmentScore,
          estimatedEtaMinutes: winner.etaMinutes,
          estimatedDistanceKm: winner.distanceKm,
          matchedEquipment: winner.matchedEquipment.join(','),
          missingEquipment: winner.missingEquipment.join(','),
          shapContributions: winner.shapContributions || null,
          mlModel: mlScored.mlModel || 'Weighted XAI Heuristic',
          explanationSummary: `${modelLabel}Selected ${winner.vehicleNumber} (${winner.ambulanceType}) with ${winner.totalScore}/100 XAI confidence for ${req.emergencyType} (${req.severity}). Availability ${winner.availabilityScore}/100, ETA ${winner.etaMinutes} min (${winner.distanceKm} km, score ${winner.etaScore}/100), Equipment ${winner.equipmentScore}/100 (${winner.matchedEquipment.length}/${winner.matchedEquipment.length + winner.missingEquipment.length} required items matched).${runnerUp}`,
          candidateBreakdownJson: JSON.stringify(ranked),
          createdAt: new Date().toISOString()
        };
        state.xaiLogs.unshift(xaiLog);
      }

      saveSim(state);
      return { request: hydrateRequest(state, req), xaiLog, candidates: ranked };
    }
  },

  async bookBulkAmbulances(payload) {
    if (!useSimulationMode) {
      if (!activeApiBase) await resolveBackend(false);
      if (backendKind === 'SHARED_LIVE') {
        try {
          return await tryFetch('/customer/bookings/bulk', { method: 'POST', body: JSON.stringify(payload) });
        } catch (_) {}
      }
    }

    const requestedCount = Math.max(1, Number(payload.ambulanceCount || 1));
    if (requestedCount === 1) {
      const single = await this.bookAmbulance(payload);
      if (single?.noDriversFound) return single;
      return {
        requestedCount: 1,
        dispatchedCount: single?.request?.ambulance ? 1 : 0,
        unfulfilledCount: single?.request?.ambulance ? 0 : 1,
        bookings: single?.request ? [single] : [],
        escalatedToAdmin: false
      };
    }

    const bookings = [];
    for (let i = 0; i < requestedCount; i += 1) {
      const unitPayload = {
        ...payload,
        patientName: payload.bookingForSelf
          ? payload.customerName
          : `${payload.patientName || 'Mass Casualty Patient'} #${i + 1}`,
        isAccident: i === 0 ? true : false,
        casualtiesCount: payload.casualtiesCount || requestedCount
      };
      const res = await this.bookAmbulance(unitPayload);
      if (res?.noDriversFound) break;
      if (res?.request) bookings.push(res);
    }

    if (bookings.length === 0) {
      return {
        noDriversFound: true,
        requestedCount,
        dispatchedCount: 0,
        unfulfilledCount: requestedCount,
        message: `No drivers found. ${requestedCount} ambulances were requested, but 0 ambulance drivers are currently logged in.`
      };
    }

    // Balance hospitals across multi-ambulance dispatches and queue remaining shortage for incoming drivers/admin
    const state = loadSim();
    const unfulfilledCount = Math.max(0, requestedCount - bookings.length);
    if (state.hospitals.length > 1) {
      bookings.forEach((b, idx) => {
        const storedReq = state.requests.find((r) => r.id === b.request.id);
        const hosp = state.hospitals[idx % state.hospitals.length];
        if (storedReq && hosp) {
          storedReq.hospitalId = hosp.id;
          b.request.hospital = hosp;
        }
      });
    }

    if (unfulfilledCount > 0) {
      state.accidents.unshift({
        id: ++state.nextId,
        emergencyRequestId: bookings[0].request.id,
        locationDescription: payload.pickupAddress || `Mass Casualty (${payload.pickupLat}, ${payload.pickupLng})`,
        lat: payload.pickupLat,
        lng: payload.pickupLng,
        accidentType: `Mass-Casualty Bulk Request (${requestedCount} Ambulances)`,
        casualtiesCount: payload.casualtiesCount || requestedCount,
        vehiclesInvolved: payload.vehiclesInvolved || 1,
        severity: 'CRITICAL',
        responderNotes: `Dispatched ${bookings.length}/${requestedCount} online units; ${unfulfilledCount} additional ambulances escalated to Admin & Mutual-Aid.`,
        reportedAt: new Date().toISOString()
      });
    }
    saveSim(state);

    return {
      requestedCount,
      dispatchedCount: bookings.length,
      unfulfilledCount,
      bookings,
      escalatedToAdmin: unfulfilledCount > 0
    };
  },

  async escalateMassCasualtyAlert(payload) {
    try {
      return await tryFetch('/customer/escalate', { method: 'POST', body: JSON.stringify(payload) });
    } catch (_) {
      const state = loadSim();
    const requestedCount = Math.max(2, Number(payload.ambulanceCount || 10));
    const id = ++state.nextId;
    const req = {
      id,
      customerId: payload.customerId || 1,
      customerName: payload.customerName,
      customerPhone: payload.customerPhone,
      patientName: payload.patientName || `Mass Casualty (${requestedCount} Units Needed)`,
      ambulanceId: null,
      driverId: null,
      hospitalId: state.hospitals[0]?.id || null,
      emergencyType: payload.emergencyType || 'TRAUMA',
      severity: 'CRITICAL',
      pickupLat: payload.pickupLat,
      pickupLng: payload.pickupLng,
      pickupAddress: payload.pickupAddress || 'Live GPS Coordinates',
      patientNotes: `MASS-CASUALTY ADMIN ESCALATION (${requestedCount} ambulances requested, 0 drivers online): ${payload.patientNotes || ''}`,
      status: 'REQUESTED',
      estimatedDistanceKm: null,
      estimatedEtaMinutes: null,
      createdAt: new Date().toISOString()
    };
    state.requests.unshift(req);
    state.accidents.unshift({
      id: ++state.nextId,
      emergencyRequestId: id,
      locationDescription: req.pickupAddress,
      lat: req.pickupLat,
      lng: req.pickupLng,
      accidentType: `Mass-Casualty Alert (${requestedCount} Ambulances Needed)`,
      casualtiesCount: payload.casualtiesCount || requestedCount,
      vehiclesInvolved: payload.vehiclesInvolved || 2,
      severity: 'CRITICAL',
      responderNotes: 'Escalated to Admin Command Center — awaiting online drivers / mutual-aid fleet.',
      reportedAt: new Date().toISOString()
    });
    saveSim(state);
    return { escalated: true, request: hydrateRequest(state, req) };
    }
  },

  async getBooking(id) {
    try {
      return await tryFetch(`/customer/bookings/${id}`);
    } catch (_) {
      const state = loadSim();
      pruneStaleDrivers(state);
      processPendingAutoLoginsSim(state);
      const req = state.requests.find((r) => r.id === Number(id));
      if (!req) return null;
      const xaiLog = state.xaiLogs.find((l) => l.emergencyRequestId === req.id) || null;
      let candidates = [];
      try {
        if (xaiLog?.candidateBreakdownJson) candidates = JSON.parse(xaiLog.candidateBreakdownJson);
      } catch (_) {}
      return { request: hydrateRequest(state, req), xaiLog, candidates };
    }
  },

  async getHospitals() {
    try {
      return await tryFetch('/customer/hospitals');
    } catch (_) {
      return loadSim().hospitals;
    }
  },

  async getDrivers() {
    try {
      return await tryFetch('/driver/list');
    } catch (_) {
      return loadSim().drivers;
    }
  },

  async resolveCustomerLogin({ name, phone, email, bloodGroup }) {
    try {
      const res = await tryFetch(
        '/customer/login-session',
        {
          method: 'POST',
          body: JSON.stringify({ name, phone, email, bloodGroup })
        },
        9000
      );
      emitSync();
      return res;
    } catch (_) {
      const state = loadSim();
      const cid = upsertSimCustomer(state, { fullName: name, phone, email, bloodGroup });
      saveSim(state);
      return state.customers.find((c) => c.id === cid) || { id: cid, fullName: name, phone, email, role: 'CUSTOMER' };
    }
  },

  async updateUserProfile(role, session, profile) {
    if (role === 'CUSTOMER') {
      const cid = session?.customerId;
      try {
        const res = cid
          ? await tryFetch(`/customer/${cid}`, {
              method: 'PATCH',
              body: JSON.stringify({
                fullName: profile.fullName,
                phone: profile.phone,
                email: profile.email,
                bloodGroup: profile.bloodGroup
              })
            })
          : await tryFetch('/customer/login-session', {
              method: 'POST',
              body: JSON.stringify({
                name: profile.fullName,
                phone: profile.phone,
                email: profile.email,
                bloodGroup: profile.bloodGroup
              })
            });
        emitSync();
        return res;
      } catch (_) {
        const state = loadSim();
        const nextId = upsertSimCustomer(state, { customerId: cid, ...profile });
        saveSim(state);
        return state.customers.find((c) => c.id === nextId) || profile;
      }
    }

    if (role === 'DRIVER' && session?.driverId) {
      const did = Number(session.driverId);
      try {
        const res = await tryFetch(`/driver/${did}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: profile.fullName,
            phone: profile.phone,
            email: profile.email,
            licenseNumber: profile.licenseNumber
          })
        });
        emitSync();
        return res;
      } catch (_) {
        const state = loadSim();
        const drv = state.drivers.find((d) => d.id === did);
        if (drv) {
          if (profile.fullName) drv.fullName = profile.fullName;
          if (profile.phone) drv.phone = profile.phone;
          if (profile.email) drv.email = profile.email;
          if (profile.licenseNumber) drv.licenseNumber = profile.licenseNumber;
          saveSim(state);
          return drv;
        }
      }
    }
    return profile;
  },

  async resolveDriverLogin({ name, phone, email, licenseNumber, lat, lng }) {
    const tabId =
      (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('resqroute_tab_id_v1')) ||
      `tab-${Date.now()}`;
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('resqroute_tab_id_v1', tabId);
    }

    try {
      const loggedIn = await tryFetch(
        '/driver/login-session',
        {
          method: 'POST',
          body: JSON.stringify({ name, phone, email, licenseNumber, tabId, lat, lng })
        },
        9000
      );
      emitSync();
      return loggedIn;
    } catch (_) {}

    const drivers = await this.getDrivers();
    const matched = drivers.find((d) => d.email?.toLowerCase() === String(email).trim().toLowerCase());
    if (matched) {
      this.registerDriverSession(matched.id, tabId);
      await this.updateDriverStatus(matched.id, 'ONLINE', tabId);
      if (lat != null && lng != null) {
        await this.discoverNearbyHospitals(lat, lng, 5, matched.id);
      }
      return { ...matched, status: 'ONLINE' };
    }

    try {
      const created = await tryFetch(
        '/admin/drivers',
        {
          method: 'POST',
          body: JSON.stringify({
            fullName: name || email.split('@')[0],
            phone: phone || '',
            email,
            licenseNumber: licenseNumber || `DL-${Date.now().toString().slice(-6)}`,
            experienceYears: 2,
            status: 'ONLINE',
            lat,
            lng
          })
        },
        9000
      );
      return created;
    } catch (_) {
      const state = loadSim();
      const scanLat = lat != null ? Number(lat) : 12.9716;
      const scanLng = lng != null ? Number(lng) : 77.5946;
      const newDrv = {
        id: ++state.nextId,
        fullName: name || email.split('@')[0],
        phone: phone || '',
        email,
        licenseNumber: licenseNumber || `DL-${state.nextId}`,
        experienceYears: 2,
        rating: 4.9,
        status: 'ONLINE',
        registeredAt: new Date().toISOString(),
        isNewRegistration: true,
        registrationLat: Math.round(scanLat * 100000) / 100000,
        registrationLng: Math.round(scanLng * 100000) / 100000
      };
      state.drivers.push(newDrv);

      let assignedAmb =
        state.ambulances.find((a) => !a.driverId && a.status === 'AVAILABLE') ||
        state.ambulances.find((a) => a.status === 'AVAILABLE');
      if (!assignedAmb) {
        const ambId = ++state.nextId;
        const st = getStationOffsetCoords(scanLat, scanLng, state.ambulances.length);
        assignedAmb = {
          id: ambId,
          vehicleNumber: `TN-30-EM-${1080 + state.ambulances.length + 1}`,
          ambulanceType: 'ALS',
          equipmentList: 'Defibrillator,ECG,Oxygen,TraumaKit,Stretcher',
          status: 'AVAILABLE',
          currentLat: st.lat,
          currentLng: st.lng,
          fuelLevel: 95,
          driverId: newDrv.id
        };
        state.ambulances.push(assignedAmb);
      } else {
        assignedAmb.driverId = newDrv.id;
        if (!assignedAmb.customBaseSpot) {
          const st = getStationOffsetCoords(scanLat, scanLng, Math.max(0, Number(assignedAmb.id) - 1));
          assignedAmb.currentLat = st.lat;
          assignedAmb.currentLng = st.lng;
        }
      }

      saveSim(state);
      this.registerDriverSession(newDrv.id, tabId);
      const added = await this.discoverNearbyHospitals(scanLat, scanLng, 5, newDrv.id);
      return { ...newDrv, addedHospitalsCount: added?.addedCount || 0 };
    }
  },

  async discoverNearbyHospitals(lat, lng, radiusKm = 5, driverId = null) {
    if (lat == null || lng == null) return { addedCount: 0, addedHospitals: [] };
    try {
      const res = await tryFetch(
        '/admin/hospitals/discover',
        {
          method: 'POST',
          body: JSON.stringify({ lat: Number(lat), lng: Number(lng), radiusKm, driverId })
        },
        18000
      );
      if (channel && res?.addedCount > 0) channel.postMessage({ type: 'SYNC', ts: Date.now() });
      return res;
    } catch (_) {
      const state = loadSim();
      const added = [];
      try {
        const deg = Math.max(0.055, radiusKm / 90);
        const url = `https://nominatim.openstreetmap.org/search?q=hospital&format=jsonv2&bounded=1&viewbox=${lng - deg},${lat + deg},${lng + deg},${lat - deg}&limit=40&extratags=1&addressdetails=1`;
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (res.ok) {
          const items = await res.json();
          for (const item of items) {
            const hLat = Math.round(Number(item.lat) * 100000) / 100000;
            const hLng = Math.round(Number(item.lon) * 100000) / 100000;
            const d = calculateDistanceKm(lat, lng, hLat, hLng);
            if (d > radiusKm) continue;
            const rawName = String(item.name || item.display_name?.split(',')[0] || '').trim();
            if (!rawName || rawName.toLowerCase() === 'hospital') continue;
            const dup = state.hospitals.some(
              (ex) =>
                ex.name.toLowerCase().trim() === rawName.toLowerCase() ||
                calculateDistanceKm(ex.lat, ex.lng, hLat, hLng) < 0.12
            );
            if (dup) continue;
            const newH = {
              id: ++state.nextId,
              name: rawName.slice(0, 155),
              address: item.display_name?.split(',').slice(1, 4).join(', ').trim() || `Within ${d} km`,
              phone: item.extratags?.phone || '+91-80-40009108',
              lat: hLat,
              lng: hLng,
              traumaLevel: 'LEVEL_1',
              availableErBeds: 10 + (state.nextId % 7),
              availableIcuBeds: 4 + (state.nextId % 5),
              specialties: 'CARDIAC,TRAUMA,RESPIRATORY,GENERAL',
              source: 'AUTO_DETECTED_5KM',
              discoveredForDriverId: driverId,
              discoveredAt: new Date().toISOString()
            };
            state.hospitals.push(newH);
            added.push(newH);
          }
        }
      } catch (_) {}
      if (added.length > 0) saveSim(state);
      return { addedCount: added.length, addedHospitals: added, totalHospitals: state.hospitals.length };
    }
  },

  registerDriverSession(driverId, tabId) {
    if (!driverId || !tabId) return;
    if (!useSimulationMode) {
      tryFetch(`/driver/${driverId}/heartbeat`, {
        method: 'POST',
        body: JSON.stringify({ tabId, action: 'register' })
      }).catch(() => {});
    }
    const hb = loadHeartbeats();
    hb[`${driverId}_${tabId}`] = { driverId: Number(driverId), tabId, lastSeen: Date.now() };
    saveHeartbeats(hb);

    const state = loadSim();
    const drv = state.drivers.find((d) => d.id === Number(driverId));
    if (drv && drv.status !== 'ON_TRIP') {
      drv.status = 'ONLINE';
    }
    let linkedAmb = state.ambulances.find((a) => a.driverId === Number(driverId));
    if (!linkedAmb) {
      linkedAmb =
        state.ambulances.find((a) => !a.driverId && a.status === 'AVAILABLE') ||
        state.ambulances.find((a) => a.status === 'AVAILABLE');
      if (linkedAmb) {
        linkedAmb.driverId = Number(driverId);
      } else {
        const ambId = ++state.nextId;
        state.ambulances.push({
          id: ambId,
          vehicleNumber: `TN-30-EM-${1080 + state.ambulances.length + 1}`,
          ambulanceType: 'ALS',
          equipmentList: 'Defibrillator,ECG,Oxygen,TraumaKit,Stretcher',
          status: 'AVAILABLE',
          currentLat: 12.9716,
          currentLng: 77.5946,
          fuelLevel: 95,
          driverId: Number(driverId)
        });
      }
    }
    saveSim(state);
  },

  async getDriverDashboard(driverId) {
    try {
      return await tryFetch(`/driver/${driverId}/dashboard`);
    } catch (_) {
      const state = loadSim();
      pruneStaleDrivers(state);
      processPendingAutoLoginsSim(state);
      const id = Number(driverId);
      const driver = state.drivers.find((d) => d.id === id);
      const rawAmb = state.ambulances.find((a) => a.driverId === id) || null;
      const ambulance = rawAmb ? { ...rawAmb, driver: driver || null } : null;
      const assignments = state.requests.filter((r) => r.driverId === id).map((r) => hydrateRequest(state, r));
      const pendingRequests = state.requests
        .filter((r) => r.status === 'REQUESTED')
        .map((r) => {
          const hydrated = hydrateRequest(state, r);
          if (ambulance) {
            const dist = calculateDistanceKm(ambulance.currentLat, ambulance.currentLng, r.pickupLat, r.pickupLng);
            hydrated.estimatedDistanceKm = dist;
            hydrated.estimatedEtaMinutes = estimateEtaMinutes(dist);
          }
          return hydrated;
        });
      return { driver, ambulance, assignments, pendingRequests };
    }
  },

  async updateDriverStatus(driverId, status, tabId = null, lat = null, lng = null) {
    try {
      const res = await tryFetch(`/driver/${driverId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, tabId, lat, lng })
      }, 15000);
      emitSync();
      return res;
    } catch (_) {
      const state = loadSim();
      const drv = state.drivers.find((d) => d.id === Number(driverId));
      if (drv) drv.status = status;
      if (status === 'OFFLINE') {
        const hb = loadHeartbeats();
        Object.keys(hb).forEach((k) => {
          if (Number(hb[k]?.driverId) === Number(driverId) && (!tabId || hb[k]?.tabId === tabId)) {
            delete hb[k];
          }
        });
        saveHeartbeats(hb);
      } else if (status === 'ONLINE') {
        if (lat != null && lng != null) {
          const amb = state.ambulances.find((a) => a.driverId === Number(driverId));
          if (amb && amb.status === 'AVAILABLE' && !amb.customBaseSpot) {
            const st = getStationOffsetCoords(lat, lng, Math.max(0, Number(amb.id) - 1));
            amb.currentLat = st.lat;
            amb.currentLng = st.lng;
          }
        }
        if (tabId) {
          const hb = loadHeartbeats();
          hb[`${driverId}_${tabId}`] = { driverId: Number(driverId), tabId, lastSeen: Date.now() };
          saveHeartbeats(hb);
        }
      }
      saveSim(state);
      if (status === 'ONLINE' && lat != null && lng != null) {
        await this.discoverNearbyHospitals(lat, lng, 5, driverId);
      }
      return drv;
    }
  },

  heartbeatDriver(driverId, tabId) {
    if (!driverId || !tabId) return;
    if (!useSimulationMode) {
      tryFetch(`/driver/${driverId}/heartbeat`, {
        method: 'POST',
        body: JSON.stringify({ tabId, action: 'ping' })
      }).catch(() => {});
    }
    const state = loadSim();
    const drv = state.drivers.find((d) => d.id === Number(driverId));
    if (drv && drv.status === 'OFFLINE') return;
    const hb = loadHeartbeats();
    hb[`${driverId}_${tabId}`] = { driverId: Number(driverId), tabId, lastSeen: Date.now() };
    saveHeartbeats(hb);
  },

  unregisterDriverHeartbeat(driverId, tabId) {
    if (!driverId) return;
    if (activeApiBase && typeof fetch !== 'undefined') {
      try {
        fetch(`${activeApiBase}/driver/${driverId}/heartbeat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tabId, action: 'unregister' }),
          keepalive: true
        }).catch(() => {});
      } catch (_) {}
    }
    const hb = loadHeartbeats();
    Object.keys(hb).forEach((k) => {
      if (Number(hb[k]?.driverId) === Number(driverId) && (!tabId || hb[k]?.tabId === tabId)) {
        delete hb[k];
      }
    });
    saveHeartbeats(hb);

    const stillActive = Object.values(hb).some((e) => Number(e?.driverId) === Number(driverId));
    if (!stillActive) {
      const state = loadSim();
      const drv = state.drivers.find((d) => d.id === Number(driverId));
      if (drv && drv.status === 'ONLINE') {
        drv.status = 'OFFLINE';
        saveSim(state);
      }
    }
  },

  async acceptRequest(requestId, driverId) {
    try {
      const res = await tryFetch(`/driver/requests/${requestId}/accept?driverId=${driverId}`, { method: 'POST' });
      if (channel) channel.postMessage({ type: 'SYNC', ts: Date.now() });
      return res;
    } catch (_) {
      const state = loadSim();
      const req = state.requests.find((r) => r.id === Number(requestId));
      const drv = state.drivers.find((d) => d.id === Number(driverId));
      const amb = state.ambulances.find((a) => a.driverId === Number(driverId));
      if (req) {
        if (!req.driverId && drv) req.driverId = drv.id;
        if (!req.ambulanceId && amb) {
          req.ambulanceId = amb.id;
          amb.status = 'DISPATCHED';
          const dist = calculateDistanceKm(amb.currentLat, amb.currentLng, req.pickupLat, req.pickupLng);
          req.estimatedDistanceKm = dist;
          req.estimatedEtaMinutes = estimateEtaMinutes(dist);
        }
        if (drv) drv.status = 'ON_TRIP';
        if (amb) amb.currentSpeedKmh = amb.currentSpeedKmh || 36;
        req.status = 'EN_ROUTE';
        req.tripStartedAt = new Date().toISOString();
      }
      saveSim(state);
      return hydrateRequest(state, req);
    }
  },

  async declineRequest(requestId, driverId) {
    try {
      return await tryFetch(`/driver/requests/${requestId}/decline?driverId=${driverId}`, { method: 'POST' });
    } catch (_) {
      const state = loadSim();
      const req = state.requests.find((r) => r.id === Number(requestId));
      const excluded = [];
      if (req.ambulanceId) {
        excluded.push(req.ambulanceId);
        const oldAmb = state.ambulances.find((a) => a.id === req.ambulanceId);
        if (oldAmb) oldAmb.status = 'AVAILABLE';
      }
      if (req.driverId) {
        const oldDrv = state.drivers.find((d) => d.id === req.driverId);
        if (oldDrv) oldDrv.status = 'ONLINE';
      }
      const ranked = evaluateXaiCandidates(hydrateFleet(state), req.emergencyType, req.severity, req.pickupLat, req.pickupLng, excluded);
      if (ranked.length > 0) {
        const next = ranked[0];
        const amb = state.ambulances.find((a) => a.id === next.ambulanceId);
        amb.status = 'DISPATCHED';
        req.ambulanceId = amb.id;
        req.driverId = amb.driverId || null;
        if (amb.driverId) {
          const d = state.drivers.find((drv) => drv.id === amb.driverId);
          if (d) d.status = 'ON_TRIP';
        }
        req.status = 'ASSIGNED';
        req.estimatedDistanceKm = next.distanceKm;
        req.estimatedEtaMinutes = next.etaMinutes;
        state.xaiLogs.unshift({
          id: ++state.nextId,
          emergencyRequestId: req.id,
          selectedAmbulanceId: amb.id,
          totalScore: next.totalScore,
          availabilityScore: next.availabilityScore,
          etaScore: next.etaScore,
          equipmentScore: next.equipmentScore,
          estimatedEtaMinutes: next.etaMinutes,
          estimatedDistanceKm: next.distanceKm,
          matchedEquipment: next.matchedEquipment.join(','),
          missingEquipment: next.missingEquipment.join(','),
          explanationSummary: `Re-dispatched to ${next.vehicleNumber} (${next.ambulanceType}) after decline — XAI confidence ${next.totalScore}/100, ETA ${next.etaMinutes} min.`,
          candidateBreakdownJson: JSON.stringify(ranked),
          createdAt: new Date().toISOString()
        });
      } else {
        req.ambulanceId = null;
        req.driverId = null;
        req.status = 'REQUESTED';
      }
      req.routeConfirmedByDriver = false;
      req.selectedRouteIndex = null;
      req.selectedRouteLabel = null;
      req.selectedRouteData = null;
      req.predictedRoutes = null;
      req.previousRouteLabel = null;
      req.routeChangeCount = 0;
      saveSim(state);
      return { request: hydrateRequest(state, req), candidates: ranked };
    }
  },

  async selectRoute(requestId, routePayload) {
    try {
      const res = await tryFetch(`/driver/requests/${requestId}/route`, {
        method: 'PATCH',
        body: JSON.stringify({
          routeIndex: routePayload.routeIndex,
          routeLabel: routePayload.routeLabel,
          selectedRoute: routePayload.selectedRoute || null,
          allRoutes: routePayload.allRoutes || null,
          routeLeg: routePayload.routeLeg || 'TO_PICKUP',
          estimatedDistanceKm: routePayload.selectedRoute?.roadDistanceKm,
          estimatedEtaMinutes: routePayload.selectedRoute?.predictedEtaMinutes
        })
      });
      if (channel) channel.postMessage({ type: 'SYNC', ts: Date.now() });
      return res;
    } catch (_) {
      const state = loadSim();
      const req = state.requests.find((r) => r.id === Number(requestId));
      if (!req) return null;

      const prevLabel = req.selectedRouteLabel || (req.selectedRouteIndex != null ? `Route ${req.selectedRouteIndex + 1}` : null);
      const isReallocation = Boolean(
        req.routeConfirmedByDriver &&
          (req.selectedRouteIndex !== routePayload.routeIndex || prevLabel !== routePayload.routeLabel)
      );

      req.selectedRouteIndex = routePayload.routeIndex;
      req.selectedRouteLabel = routePayload.routeLabel;
      req.selectedRouteData = routePayload.selectedRoute || null;
      req.predictedRoutes = Array.isArray(routePayload.allRoutes) ? routePayload.allRoutes : null;
      req.routeLeg = routePayload.routeLeg || 'TO_PICKUP';
      req.routeConfirmedByDriver = true;
      req.routeUpdatedAt = new Date().toISOString();
      if (isReallocation) {
        req.routeChangeCount = (req.routeChangeCount || 0) + 1;
        req.previousRouteLabel = prevLabel;
      } else if (!req.routeChangeCount) {
        req.routeChangeCount = 0;
        req.previousRouteLabel = null;
      }

      if (routePayload.selectedRoute) {
        req.estimatedDistanceKm = routePayload.selectedRoute.roadDistanceKm ?? req.estimatedDistanceKm;
        req.estimatedEtaMinutes = routePayload.selectedRoute.predictedEtaMinutes ?? req.estimatedEtaMinutes;
        if (req.routeLeg === 'TO_HOSPITAL') {
          req.hospitalRouteDistanceKm = routePayload.selectedRoute.roadDistanceKm ?? req.hospitalRouteDistanceKm;
        } else {
          req.pickupRouteDistanceKm = routePayload.selectedRoute.roadDistanceKm ?? req.pickupRouteDistanceKm;
        }
      }

      const hyd = hydrateRequest(state, req);
      req.ebill = buildAmbulanceEbill(hyd, hyd.ambulance, hyd.driver, hyd.hospital, false);
      saveSim(state);
      return hydrateRequest(state, req);
    }
  },

  async markBillPaid(requestId, paymentMethod = 'UPI / Cash') {
    try {
      return await tryFetch(`/driver/requests/${requestId}/bill/pay`, {
        method: 'PATCH',
        body: JSON.stringify({ paymentMethod })
      });
    } catch (_) {
      const state = loadSim();
      const req = state.requests.find((r) => r.id === Number(requestId));
      if (!req) return null;
      const hyd = hydrateRequest(state, req);
      const ebill = req.ebill || buildAmbulanceEbill(hyd, hyd.ambulance, hyd.driver, hyd.hospital, req.status === 'COMPLETED');
      ebill.paymentStatus = 'PAID';
      ebill.paymentMethod = paymentMethod;
      ebill.paidAt = new Date().toISOString();
      req.ebill = ebill;
      saveSim(state);
      return hydrateRequest(state, req);
    }
  },

  async updateTripStatus(requestId, status) {
    try {
      const res = await tryFetch(`/driver/requests/${requestId}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      if (channel) channel.postMessage({ type: 'SYNC', ts: Date.now() });
      return res;
    } catch (_) {
      const state = loadSim();
      const req = state.requests.find((r) => r.id === Number(requestId));
      if (req) {
        req.status = status;
        if (status === 'IN_TRANSIT_TO_HOSPITAL') {
          req.routeConfirmedByDriver = false;
          req.selectedRouteIndex = null;
          req.selectedRouteLabel = null;
          req.selectedRouteData = null;
          req.predictedRoutes = null;
          req.previousRouteLabel = null;
          req.routeChangeCount = 0;
          req.routeLeg = 'TO_HOSPITAL';
        }
        if (status === 'ARRIVED' || status === 'COMPLETED' || status === 'CANCELLED') {
          const amb = state.ambulances.find((a) => a.id === req.ambulanceId);
          if (amb) {
            amb.currentSpeedKmh = 0;
            if (status === 'COMPLETED' || status === 'CANCELLED') {
              amb.status = 'AVAILABLE';
              if (amb.customBaseLat != null && amb.customBaseLng != null) {
                amb.currentLat = amb.customBaseLat;
                amb.currentLng = amb.customBaseLng;
              }
            }
          }
          if (status === 'COMPLETED' || status === 'CANCELLED') {
            const drv = state.drivers.find((d) => d.id === req.driverId);
            if (drv) drv.status = 'ONLINE';
          }
        }
        if (status === 'COMPLETED') {
          req.completedAt = new Date().toISOString();
          req.ambulanceTypeSelected = true;
          syncSimEbill(state, req, true);
          req.distanceTravelledKm = req.ebill.totalKmTravelled;
        } else {
          syncSimEbill(state, req, false);
        }
      }
      saveSim(state);
      return hydrateRequest(state, req);
    }
  },

  async pushGps(payload) {
    try {
      const res = await tryFetch('/driver/gps', { method: 'POST', body: JSON.stringify(payload) });
      if (channel) channel.postMessage({ type: 'SYNC', ts: Date.now() });
      return res;
    } catch (_) {
      const state = loadSim();
      const amb = state.ambulances.find((a) => a.id === Number(payload.ambulanceId));
      if (amb) {
        amb.currentLat = payload.lat;
        amb.currentLng = payload.lng;
        if (payload.isCustomBase) {
          amb.customBaseSpot = true;
          amb.customBaseLat = payload.lat;
          amb.customBaseLng = payload.lng;
          if (payload.baseLabel) amb.baseLocationName = payload.baseLabel;
        }
        if (payload.speedKmh != null) {
          amb.currentSpeedKmh = Math.round(Number(payload.speedKmh) * 10) / 10;
        }
      }
      let activeReq = null;
      if (payload.emergencyRequestId) {
        activeReq = state.requests.find((r) => r.id === Number(payload.emergencyRequestId));
        if (activeReq) {
          if (activeReq.lastAmbLat != null && activeReq.lastAmbLng != null) {
            const stepKm = calculateDistanceKm(activeReq.lastAmbLat, activeReq.lastAmbLng, payload.lat, payload.lng);
            if (stepKm > 0 && stepKm < 25) {
              if (activeReq.status === 'IN_TRANSIT_TO_HOSPITAL') {
                activeReq.hospitalLegKm = Math.round(((activeReq.hospitalLegKm || 0) + stepKm) * 100) / 100;
              } else {
                activeReq.pickupLegKm = Math.round(((activeReq.pickupLegKm || 0) + stepKm) * 100) / 100;
              }
              activeReq.distanceTravelledKm = Math.round(((activeReq.pickupLegKm || 0) + (activeReq.hospitalLegKm || 0)) * 100) / 100;
            }
          }
          activeReq.lastAmbLat = payload.lat;
          activeReq.lastAmbLng = payload.lng;

          const hosp = state.hospitals.find((h) => h.id === activeReq.hospitalId);
          if ((activeReq.status === 'ASSIGNED' || activeReq.status === 'EN_ROUTE') && hosp) {
            const distPickup = calculateDistanceKm(payload.lat, payload.lng, activeReq.pickupLat, activeReq.pickupLng);
            if (distPickup < 0.15) {
              activeReq.status = 'IN_TRANSIT_TO_HOSPITAL';
              activeReq.arrivedAtPickupAt = new Date().toISOString();
              activeReq.tripStartedAt = new Date().toISOString();
              activeReq.routeConfirmedByDriver = false;
              activeReq.selectedRouteIndex = null;
              activeReq.selectedRouteLabel = null;
              activeReq.selectedRouteData = null;
              activeReq.predictedRoutes = null;
              activeReq.previousRouteLabel = null;
              activeReq.routeChangeCount = 0;
              activeReq.routeLeg = 'TO_HOSPITAL';
              if (amb) amb.currentSpeedKmh = 0;
            }
          }

          const toHospital = activeReq.status === 'IN_TRANSIT_TO_HOSPITAL' && hosp;
          const targetLat = toHospital ? hosp.lat : activeReq.pickupLat;
          const targetLng = toHospital ? hosp.lng : activeReq.pickupLng;
          const dist = calculateDistanceKm(payload.lat, payload.lng, targetLat, targetLng);
          activeReq.estimatedDistanceKm = dist;
          if (activeReq.selectedRouteData?.roadDistanceKm > 0 && activeReq.selectedRouteData?.predictedEtaMinutes > 0) {
            const ratio = Math.min(1, Math.max(0.08, dist / activeReq.selectedRouteData.roadDistanceKm));
            activeReq.estimatedEtaMinutes = Math.max(1, Math.round(activeReq.selectedRouteData.predictedEtaMinutes * ratio));
          } else {
            activeReq.estimatedEtaMinutes = estimateEtaMinutes(dist);
          }
          syncSimEbill(state, activeReq, false);
        }
      }
      saveSim(state);
      return { ok: true, activeRequest: activeReq ? hydrateRequest(state, activeReq) : null };
    }
  },

  async getTariffs() {
    try {
      const res = await tryFetch('/admin/tariffs');
      return setSharedTariffs(res);
    } catch (_) {
      const state = loadSim();
      return setSharedTariffs(state.tariffs || {});
    }
  },

  async updateTariffs(payload) {
    try {
      const res = await tryFetch('/admin/tariffs', {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      const updated = setSharedTariffs(res?.tariffs || res);
      emitSync();
      return { tariffs: updated, appliedEquipmentToExisting: Boolean(res?.appliedEquipmentToExisting) };
    } catch (_) {
      const state = loadSim();
      const incoming = payload?.tariffs || payload || {};
      const next = normalizeTariffs({ ...(state.tariffs || {}), ...incoming });
      state.tariffs = next;
      if (payload?.applyEquipmentToExisting) {
        state.ambulances.forEach((a) => {
          if (next[a.ambulanceType]?.defaultEquipment) {
            a.equipmentList = next[a.ambulanceType].defaultEquipment;
          }
        });
      }
      state.requests.forEach((r) => {
        if (r.status !== 'COMPLETED' && r.status !== 'CANCELLED') {
          const hyd = hydrateRequest(state, r);
          r.ebill = buildAmbulanceEbill(hyd, hyd.ambulance, hyd.driver, hyd.hospital, false);
        }
      });
      setSharedTariffs(next);
      saveSim(state);
      return { tariffs: next, appliedEquipmentToExisting: Boolean(payload?.applyEquipmentToExisting) };
    }
  },

  async selectBookingAmbulanceType(requestId, ambulanceType) {
    try {
      const res = await tryFetch(`/customer/bookings/${requestId}/ambulance-type`, {
        method: 'PATCH',
        body: JSON.stringify({ ambulanceType })
      });
      emitSync();
      return res;
    } catch (_) {
      const state = loadSim();
      const req = state.requests.find((r) => r.id === Number(requestId));
      if (!req) return null;
      const type = String(ambulanceType || '').toUpperCase();
      req.ambulanceTypeSelected = true;
      req.selectedAmbulanceType = type;
      const tariffs = normalizeTariffs(state.tariffs || {});
      const tierEquip = tariffs[type]?.defaultEquipment || '';

      let curAmb = state.ambulances.find((a) => Number(a.id) === Number(req.ambulanceId)) || null;
      if (req.status === 'ASSIGNED' && (!curAmb || curAmb.ambulanceType !== type)) {
        const matchAvail = state.ambulances.find((a) => {
          if (a.ambulanceType !== type || a.status !== 'AVAILABLE' || !a.driverId) return false;
          const d = state.drivers.find((drv) => drv.id === a.driverId);
          return d?.status === 'ONLINE';
        });
        if (matchAvail) {
          if (curAmb) {
            curAmb.status = 'AVAILABLE';
            const od = state.drivers.find((d) => d.id === curAmb.driverId);
            if (od) od.status = 'ONLINE';
          }
          matchAvail.status = 'DISPATCHED';
          const nd = state.drivers.find((d) => d.id === matchAvail.driverId);
          if (nd) nd.status = 'ON_TRIP';
          req.ambulanceId = matchAvail.id;
          req.driverId = matchAvail.driverId;
          req.lastAmbLat = matchAvail.currentLat;
          req.lastAmbLng = matchAvail.currentLng;
          req.dispatchOriginLat = matchAvail.currentLat;
          req.dispatchOriginLng = matchAvail.currentLng;
          req.dispatchOriginName = matchAvail.baseLocationName || getStationLabel(matchAvail.id - 1);
          const dist = calculateDistanceKm(matchAvail.currentLat, matchAvail.currentLng, req.pickupLat, req.pickupLng);
          req.estimatedDistanceKm = dist;
          req.estimatedEtaMinutes = estimateEtaMinutes(dist);
          curAmb = matchAvail;
        }
      }
      if (curAmb && curAmb.ambulanceType !== type) {
        curAmb.ambulanceType = type;
        if (tierEquip) curAmb.equipmentList = tierEquip;
      }
      syncSimEbill(state, req, req.status === 'COMPLETED');
      saveSim(state);
      return { request: hydrateRequest(state, req) };
    }
  },

  async getAdminData() {
    try {
      const [overview, ambulances, drivers, customers, requests, accidents, hospitals, xaiLogs, tariffs] = await Promise.all([
        tryFetch('/admin/overview'),
        tryFetch('/admin/ambulances'),
        tryFetch('/admin/drivers'),
        tryFetch('/admin/customers'),
        tryFetch('/admin/requests'),
        tryFetch('/admin/accidents'),
        tryFetch('/admin/hospitals'),
        tryFetch('/admin/xai-logs'),
        tryFetch('/admin/tariffs').catch(() => getSharedTariffs())
      ]);
      const normalizedTariffs = setSharedTariffs(tariffs);
      return { overview, ambulances, drivers, customers, requests, accidents, hospitals, xaiLogs, tariffs: normalizedTariffs };
    } catch (_) {
      const state = loadSim();
      const tariffs = setSharedTariffs(state.tariffs || {});
      const requests = state.requests.map((r) => hydrateRequest(state, r));
      const availableAmbulances = state.ambulances.filter((a) => {
        if (a.status !== 'AVAILABLE' || !a.driverId) return false;
        const drv = state.drivers.find((d) => d.id === a.driverId);
        return drv?.status === 'ONLINE';
      }).length;
      const dispatchedAmbulances = state.ambulances.filter((a) => a.status === 'DISPATCHED').length;
      const activeEmergencies = requests.filter((r) => r.status !== 'COMPLETED' && r.status !== 'CANCELLED').length;
      const etaValues = requests.map((r) => r.estimatedEtaMinutes).filter((v) => typeof v === 'number');
      const avgEta = etaValues.length ? Math.round((etaValues.reduce((a, b) => a + b, 0) / etaValues.length) * 10) / 10 : 0;

      return {
        overview: {
          totalAmbulances: state.ambulances.length,
          availableAmbulances,
          dispatchedAmbulances,
          activeEmergencies,
          totalBookings: requests.length,
          averageEtaMinutes: avgEta,
          totalDrivers: state.drivers.length,
          totalHospitals: state.hospitals.length,
          totalAccidents: state.accidents.length
        },
        ambulances: hydrateFleet(state),
        drivers: state.drivers,
        customers: state.customers,
        requests,
        accidents: state.accidents,
        hospitals: state.hospitals,
        tariffs,
        xaiLogs: state.xaiLogs.map((log) => ({
          ...log,
          selectedAmbulance: state.ambulances.find((a) => a.id === log.selectedAmbulanceId) || null
        }))
      };
    }
  },

  async createAmbulance(payload) {
    const type = payload.ambulanceType || 'ALS';
    const equip = String(payload.equipmentList || '').trim() || getSharedTariffs()[type]?.defaultEquipment || AMBULANCE_TARIFF.ALS.defaultEquipment;
    const enriched = { ...payload, ambulanceType: type, equipmentList: equip };
    try {
      const res = await tryFetch('/admin/ambulances', { method: 'POST', body: JSON.stringify(enriched) });
      emitSync();
      return res;
    } catch (_) {
      const state = loadSim();
      const item = { id: ++state.nextId, ...enriched };
      state.ambulances.push(item);
      saveSim(state);
      return item;
    }
  },

  async updateAmbulance(id, payload) {
    try {
      const res = await tryFetch(`/admin/ambulances/${id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      emitSync();
      return res;
    } catch (_) {
      const state = loadSim();
      const amb = state.ambulances.find((a) => a.id === Number(id));
      if (!amb) return null;
      if (payload.vehicleNumber) amb.vehicleNumber = payload.vehicleNumber;
      if (payload.ambulanceType) amb.ambulanceType = payload.ambulanceType;
      if (payload.equipmentList != null) amb.equipmentList = payload.equipmentList;
      if (payload.status) amb.status = payload.status;
      if (payload.fuelLevel != null) amb.fuelLevel = Number(payload.fuelLevel);
      if ('baseFare' in payload) {
        if (payload.baseFare === '' || payload.baseFare == null) delete amb.baseFare;
        else amb.baseFare = Number(payload.baseFare);
      }
      if ('ratePerKm' in payload) {
        if (payload.ratePerKm === '' || payload.ratePerKm == null) delete amb.ratePerKm;
        else amb.ratePerKm = Number(payload.ratePerKm);
      }
      state.requests.forEach((r) => {
        if (Number(r.ambulanceId) === Number(id) && r.status !== 'COMPLETED' && r.status !== 'CANCELLED') {
          const hyd = hydrateRequest(state, r);
          r.ebill = buildAmbulanceEbill(hyd, hyd.ambulance, hyd.driver, hyd.hospital, false);
        }
      });
      saveSim(state);
      return amb;
    }
  },

  async createDriver(payload) {
    try {
      const res = await tryFetch('/admin/drivers', { method: 'POST', body: JSON.stringify(payload) }, 9000);
      emitSync();
      return res;
    } catch (_) {
      const state = loadSim();
      const scanLat = payload.lat != null ? Number(payload.lat) : 12.9716;
      const scanLng = payload.lng != null ? Number(payload.lng) : 77.5946;
      const item = {
        id: ++state.nextId,
        rating: 4.85,
        status: 'OFFLINE',
        registeredAt: new Date().toISOString(),
        isNewRegistration: true,
        registrationLat: scanLat,
        registrationLng: scanLng,
        ...payload
      };
      state.drivers.push(item);
      saveSim(state);
      const added = await this.discoverNearbyHospitals(scanLat, scanLng, 5, item.id);
      return { ...item, addedHospitalsCount: added?.addedCount || 0 };
    }
  },

  async createHospital(payload) {
    try {
      return await tryFetch('/admin/hospitals', { method: 'POST', body: JSON.stringify(payload) });
    } catch (_) {
      const state = loadSim();
      const item = { id: ++state.nextId, ...payload };
      state.hospitals.push(item);
      saveSim(state);
      return item;
    }
  }
};

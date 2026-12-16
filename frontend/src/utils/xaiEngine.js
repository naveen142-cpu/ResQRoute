const EARTH_RADIUS_KM = 6371.0;
const URBAN_SPEED_KMH = 38.0;

export function calculateDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

export function estimateEtaMinutes(distanceKm) {
  return Math.max(2, Math.ceil((distanceKm / URBAN_SPEED_KMH) * 60));
}

export function requiredEquipmentFor(emergencyType, severity) {
  switch (emergencyType) {
    case 'CARDIAC':
      return ['Defibrillator', 'ECG', 'Oxygen'];
    case 'TRAUMA':
      return severity === 'CRITICAL'
        ? ['TraumaKit', 'Stretcher', 'Oxygen', 'SuctionUnit']
        : ['TraumaKit', 'Stretcher', 'Oxygen'];
    case 'RESPIRATORY':
      return ['Ventilator', 'Oxygen', 'ECG'];
    case 'OBSTETRIC':
      return ['NeonatalIncubator', 'Oxygen', 'Stretcher'];
    default:
      return ['Oxygen', 'Stretcher'];
  }
}

export function evaluateXaiCandidates(
  fleet,
  emergencyType,
  severity,
  pickupLat,
  pickupLng,
  excludedIds = [],
  includeOffline = false,
  preferredAmbulanceType = null
) {
  const required = requiredEquipmentFor(emergencyType, severity);
  const excludedSet = new Set(excludedIds);

  const candidates = fleet
    .filter(
      (amb) =>
        !excludedSet.has(amb.id) &&
        amb.status === 'AVAILABLE' &&
        amb.driver &&
        (includeOffline ? amb.driver.status !== 'ON_TRIP' : amb.driver.status === 'ONLINE')
    )
    .map((amb) => {
      const distanceKm = calculateDistanceKm(amb.currentLat, amb.currentLng, pickupLat, pickupLng);
      const etaMinutes = estimateEtaMinutes(distanceKm);

      let availabilityScore = 0;
      if (amb.status === 'AVAILABLE') availabilityScore += 75;
      else if (amb.status === 'DISPATCHED') availabilityScore += 20;
      if (amb.driver && amb.driver.status === 'ONLINE') availabilityScore += 15;
      availabilityScore += Math.min(10, (amb.fuelLevel ?? 80) / 10);
      availabilityScore = Math.round(Math.min(100, availabilityScore) * 100) / 100;

      const etaScore = Math.round(Math.max(10, Math.min(100, 100 - etaMinutes * 2.8)) * 100) / 100;

      const availableEquip = new Set(
        String(amb.equipmentList || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
      const matchedEquipment = required.filter((eq) => availableEquip.has(eq));
      const missingEquipment = required.filter((eq) => !availableEquip.has(eq));
      const matchRatio = required.length === 0 ? 1 : matchedEquipment.length / required.length;

      let typeBonus = 10;
      if (emergencyType === 'CARDIAC' || emergencyType === 'RESPIRATORY') {
        typeBonus =
          amb.ambulanceType === 'ICU' || amb.ambulanceType === 'CARDIAC' || amb.ambulanceType === 'ALS'
            ? 15
            : 0;
      } else if (emergencyType === 'OBSTETRIC') {
        typeBonus = amb.ambulanceType === 'NEONATAL' ? 20 : 5;
      } else if (emergencyType === 'TRAUMA') {
        typeBonus = amb.ambulanceType === 'ICU' || amb.ambulanceType === 'ALS' ? 12 : 4;
      }

      const equipmentScore = Math.round(Math.min(100, matchRatio * 85 + typeBonus) * 100) / 100;
      let totalScore =
        Math.round((availabilityScore * 0.3 + etaScore * 0.4 + equipmentScore * 0.3) * 100) / 100;
      if (preferredAmbulanceType && amb.ambulanceType === preferredAmbulanceType) {
        totalScore = Math.round(Math.min(100, totalScore + 12) * 100) / 100;
      }

      return {
        ambulanceId: amb.id,
        vehicleNumber: amb.vehicleNumber,
        ambulanceType: amb.ambulanceType,
        driverName: amb.driver ? amb.driver.fullName : 'Unassigned',
        totalScore,
        availabilityScore,
        etaScore,
        equipmentScore,
        distanceKm,
        etaMinutes,
        equipMatchRatio: Math.round(matchRatio * 100) / 100,
        fuelLevel: amb.fuelLevel ?? 80,
        tierMatch: typeBonus >= 12 ? 1 : 0,
        driverRating: amb.driver?.rating ?? 4.8,
        matchedEquipment,
        missingEquipment,
        summaryReason: `${amb.vehicleNumber} (${amb.ambulanceType}): score ${totalScore} — ${etaMinutes} min (${distanceKm} km), ${amb.status}`
      };
    });

  candidates.sort((a, b) => {
    if (preferredAmbulanceType) {
      const aPref = a.ambulanceType === preferredAmbulanceType ? 1 : 0;
      const bPref = b.ambulanceType === preferredAmbulanceType ? 1 : 0;
      if (aPref !== bPref) return bPref - aPref;
    }
    return b.totalScore - a.totalScore;
  });
  return candidates;
}

const PAGE_HOST =
  typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : 'localhost';
const DIRECT_ML_BASE = import.meta.env.VITE_ML_URL || `http://${PAGE_HOST}:5001`;
const ML_BASES = ['/ml', DIRECT_ML_BASE];

export async function scoreCandidatesWithMl(candidates) {
  if (!candidates || candidates.length === 0) return { candidates: [], mlModel: null };
  for (const mlBase of ML_BASES) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1600);
      const res = await fetch(`${mlBase}/score-dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ candidates })
      });
      clearTimeout(timer);
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = await res.json();
        return {
          candidates: data.candidates || candidates,
          mlModel: data.mlModel || 'GradientBoostingRegressor + SHAP TreeExplainer',
          baseValue: data.baseValue
        };
      }
    } catch (_) {}
  }
  return { candidates, mlModel: null };
}

export function selectBestHospital(hospitals, emergencyType, lat, lng) {
  if (!hospitals || hospitals.length === 0) return null;
  return [...hospitals].sort((a, b) => {
    const distA = calculateDistanceKm(lat, lng, a.lat, a.lng);
    const distB = calculateDistanceKm(lat, lng, b.lat, b.lng);
    const specA = String(a.specialties || '').includes(emergencyType) ? 2 : 0;
    const specB = String(b.specialties || '').includes(emergencyType) ? 2 : 0;
    const penA = (a.availableErBeds ?? 0) <= 0 ? 15 : 0;
    const penB = (b.availableErBeds ?? 0) <= 0 ? 15 : 0;
    return distA - specA + penA - (distB - specB + penB);
  })[0];
}

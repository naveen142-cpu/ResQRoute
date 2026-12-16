import { calculateDistanceKm } from './xaiEngine';

const PAGE_HOST =
  typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : 'localhost';
const DIRECT_ML_BASE = import.meta.env.VITE_ML_URL || `http://${PAGE_HOST}:5001`;
const ML_BASES = ['/ml', DIRECT_ML_BASE];

const TRAFFIC_COLORS = {
  CLEAR: '#16a34a',
  MODERATE: '#f59e0b',
  HEAVY: '#dc2626'
};

export function getTrafficColor(level) {
  return TRAFFIC_COLORS[level] || '#2563eb';
}

function hashSeed(lat, lng, idx) {
  const raw = Math.abs(Math.sin(lat * 127.1 + lng * 311.7 + idx * 17.3) * 43758.5453);
  return raw - Math.floor(raw);
}

function buildFallbackRoadCoords(startLat, startLng, endLat, endLng, bendFactor = 0.0022) {
  const steps = 14;
  const pts = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const bend = Math.sin(t * Math.PI) * bendFactor;
    const lat = startLat + (endLat - startLat) * t + bend;
    const lng = startLng + (endLng - startLng) * t - bend * 0.72;
    pts.push([Math.round(lat * 100000) / 100000, Math.round(lng * 100000) / 100000]);
  }
  return pts;
}

function rawDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return 6371.0 * c;
}

/**
 * Advances a simulated GPS coordinate monotonically forward along a selected route polyline.
 */
export function advanceCoordinateAlongRoute(
  currentLat,
  currentLng,
  routeCoords = [],
  fallbackTarget = null,
  stepKm = 0.22,
  minIndex = 0
) {
  if (!Array.isArray(routeCoords) || routeCoords.length < 2) {
    if (!fallbackTarget) return null;
    const dLat = fallbackTarget[0] - currentLat;
    const dLng = fallbackTarget[1] - currentLng;
    if (Math.hypot(dLat, dLng) < 0.0008) {
      return { arrived: true, lat: fallbackTarget[0], lng: fallbackTarget[1], nextIndex: 0 };
    }
    return {
      arrived: false,
      lat: Math.round((currentLat + dLat * 0.18) * 100000) / 100000,
      lng: Math.round((currentLng + dLng * 0.18) * 100000) / 100000,
      nextIndex: 0
    };
  }

  const safeMin = Math.max(0, Math.min(routeCoords.length - 1, Number(minIndex) || 0));
  let nearestIdx = safeMin;
  let nearestDist = Infinity;
  // On a fresh/reallocated route (minIndex === 0), search the full polyline so mid-trip route switches lock onto the closest point;
  // otherwise search forward in a local window so U-turns/loops never snap backwards.
  const searchEnd = safeMin === 0 ? routeCoords.length - 1 : Math.min(routeCoords.length - 1, safeMin + 60);
  for (let i = safeMin; i <= searchEnd; i += 1) {
    const d = rawDistanceKm(currentLat, currentLng, routeCoords[i][0], routeCoords[i][1]);
    if (d < nearestDist) {
      nearestDist = d;
      nearestIdx = i;
    }
  }

  const endPt = routeCoords[routeCoords.length - 1];
  const remainingDirect = rawDistanceKm(currentLat, currentLng, endPt[0], endPt[1]);
  if (
    (remainingDirect < 0.08 && nearestIdx >= Math.floor(routeCoords.length * 0.6)) ||
    nearestIdx >= routeCoords.length - 1
  ) {
    return { arrived: true, lat: endPt[0], lng: endPt[1], nextIndex: routeCoords.length - 1 };
  }

  let traversed = 0;
  let cursor = [currentLat, currentLng];
  let idx = nearestIdx + 1;
  while (idx < routeCoords.length) {
    const nextPt = routeCoords[idx];
    const segLen = rawDistanceKm(cursor[0], cursor[1], nextPt[0], nextPt[1]);
    if (traversed + segLen >= stepKm && segLen > 0.0001) {
      const ratio = (stepKm - traversed) / segLen;
      const lat = cursor[0] + (nextPt[0] - cursor[0]) * ratio;
      const lng = cursor[1] + (nextPt[1] - cursor[1]) * ratio;
      return {
        arrived: false,
        lat: Math.round(lat * 100000) / 100000,
        lng: Math.round(lng * 100000) / 100000,
        nextIndex: Math.max(nearestIdx, idx - 1)
      };
    }
    traversed += segLen;
    cursor = nextPt;
    idx += 1;
  }

  return { arrived: true, lat: endPt[0], lng: endPt[1], nextIndex: routeCoords.length - 1 };
}

function sliceCoordsIntoRawSegments(coords, streetNames = []) {
  if (!coords || coords.length < 2) return [];
  const targetSegments = Math.min(10, Math.max(4, Math.floor(coords.length / 3)));
  const chunkSize = Math.max(1, Math.floor((coords.length - 1) / targetSegments));
  const raw = [];

  for (let i = 0, segIdx = 0; i < coords.length - 1; i += chunkSize, segIdx += 1) {
    const endIdx = Math.min(coords.length - 1, i + chunkSize);
    const slice = coords.slice(i, endIdx + 1);
    if (slice.length < 2) continue;

    const mid = slice[Math.floor(slice.length / 2)];
    const streetName = streetNames[segIdx % Math.max(1, streetNames.length)] || `Corridor Segment ${segIdx + 1}`;
    let segDist = 0;
    for (let j = 0; j < slice.length - 1; j += 1) {
      segDist += calculateDistanceKm(slice[j][0], slice[j][1], slice[j + 1][0], slice[j + 1][1]);
    }
    raw.push({
      id: `seg-${segIdx}`,
      coords: slice,
      streetName,
      midLat: mid[0],
      midLng: mid[1],
      distanceKm: Math.round(segDist * 100) / 100
    });
  }
  return raw;
}

function classifySegmentHeuristic(lat, lng, idx, streetName = '', corridorBias = 0) {
  const nameLower = String(streetName).toLowerCase();
  const h = hashSeed(lat, lng, idx) * 0.75 + corridorBias + (idx % 3 === 1 ? 0.18 : 0);
  if (nameLower.includes('junction') || nameLower.includes('flyover') || nameLower.includes('circle') || h > 0.72) {
    return { level: 'HEAVY', speedKmh: 16, delayPerKm: 1.45 };
  }
  if (h > 0.42) {
    return { level: 'MODERATE', speedKmh: 28, delayPerKm: 0.65 };
  }
  return { level: 'CLEAR', speedKmh: 46, delayPerKm: 0.0 };
}

function analyzeHeuristic(rawSegments, baseRoadDistKm, baseDurationMin, corridorBias = 0, routeIdx = 0) {
  let totalDelay = 0;
  let heavyCount = 0;
  let moderateCount = 0;
  const trafficSegments = [];
  const trafficZones = [];

  rawSegments.forEach((seg, segIdx) => {
    const cls = classifySegmentHeuristic(seg.midLat, seg.midLng, segIdx, seg.streetName, corridorBias);
    const segDelay = Math.round(seg.distanceKm * cls.delayPerKm * 10) / 10;
    totalDelay += segDelay;
    if (cls.level === 'HEAVY') heavyCount += 1;
    else if (cls.level === 'MODERATE') moderateCount += 1;

    trafficSegments.push({
      ...seg,
      level: cls.level,
      color: getTrafficColor(cls.level),
      speedKmh: cls.speedKmh,
      delayMin: Math.round(segDelay)
    });

    if (cls.level === 'HEAVY' || cls.level === 'MODERATE') {
      trafficZones.push({
        id: `r${routeIdx}-zone-${segIdx}`,
        lat: seg.midLat,
        lng: seg.midLng,
        radiusMeters: cls.level === 'HEAVY' ? 230 : 165,
        level: cls.level,
        areaName: seg.streetName,
        delayMin: Math.max(1, Math.round(segDelay))
      });
    }
  });

  const roundedDelay = Math.round(totalDelay);
  const predictedEtaMinutes = Math.max(2, Math.round(baseDurationMin + roundedDelay));
  const congestionSummary =
    heavyCount > 0
      ? `${heavyCount} Heavy & ${moderateCount} Moderate traffic zones (+${roundedDelay} min)`
      : moderateCount > 0
      ? `${moderateCount} Moderate traffic zones (+${roundedDelay} min)`
      : 'All road segments clear for rapid transit';

  return {
    mlModel: 'Heuristic Fallback (Start Python ML Service for RandomForest + GBR)',
    trafficSegments,
    trafficZones,
    heavyCount,
    moderateCount,
    roadDistanceKm: Math.round(baseRoadDistKm * 100) / 100,
    baseEtaMinutes: Math.max(2, Math.round(baseDurationMin)),
    trafficDelayMinutes: roundedDelay,
    predictedEtaMinutes,
    congestionSummary
  };
}

async function analyzeWithMlOrFallback(
  coords,
  streetNames,
  roadDistKm,
  baseDurationMin,
  severity = 'CRITICAL',
  corridorBias = 0,
  routeIdx = 0
) {
  const rawSegments = sliceCoordsIntoRawSegments(coords, streetNames);
  if (rawSegments.length === 0) {
    return analyzeHeuristic([], roadDistKm, baseDurationMin, corridorBias, routeIdx);
  }

  for (const mlBase of ML_BASES) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1600);
      const res = await fetch(`${mlBase}/predict-route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          roadDistanceKm: roadDistKm,
          severity,
          corridorBias,
          segments: rawSegments.map((s) => ({
            id: s.id,
            streetName: s.streetName,
            midLat: s.midLat,
            midLng: s.midLng,
            distanceKm: s.distanceKm
          }))
        })
      });
      clearTimeout(timer);

      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const ml = await res.json();
        const trafficSegments = (ml.trafficSegments || []).map((seg, idx) => ({
          ...rawSegments[idx],
          ...seg,
          color: getTrafficColor(seg.level)
        }));
        const trafficZones = (ml.trafficZones || []).map((z, idx) => ({
          ...z,
          id: `r${routeIdx}-zone-${idx}`
        }));
        const heavyCount = trafficSegments.filter((s) => s.level === 'HEAVY').length;
        const moderateCount = trafficSegments.filter((s) => s.level === 'MODERATE').length;
        const delay = ml.trafficDelayMinutes || 0;
        const congestionSummary =
          heavyCount > 0
            ? `ML predicted ${heavyCount} Heavy & ${moderateCount} Moderate traffic zones (+${delay} min)`
            : moderateCount > 0
            ? `ML predicted ${moderateCount} Moderate traffic zones (+${delay} min)`
            : 'ML predicted clear road corridor for rapid transit';

        return {
          mlModel: ml.mlModel || 'RandomForestClassifier + GradientBoostingRegressor',
          trafficSegments,
          trafficZones,
          heavyCount,
          moderateCount,
          roadDistanceKm: ml.roadDistanceKm ?? Math.round(roadDistKm * 100) / 100,
          baseEtaMinutes: ml.baseEtaMinutes ?? Math.max(2, Math.round(baseDurationMin)),
          trafficDelayMinutes: delay,
          predictedEtaMinutes: ml.predictedEtaMinutes ?? Math.max(2, Math.round(baseDurationMin + delay)),
          congestionSummary,
          metrics: ml.metrics
        };
      }
    } catch (_) {}
  }

  return analyzeHeuristic(rawSegments, roadDistKm, baseDurationMin, corridorBias, routeIdx);
}

async function fetchOsrmRoutes(startLat, startLng, endLat, endLng) {
  const collected = [];
  const seenDist = new Set();

  const pushRoute = (r, labelHint) => {
    const key = `${Math.round((r.distance || 0) / 50)}_${r.geometry?.coordinates?.length || 0}`;
    if (!seenDist.has(key)) {
      seenDist.add(key);
      collected.push({ route: r, labelHint });
    }
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const url = `https://router.project-osrm.org/route/v1/driving/${startLng},${startLat};${endLng},${endLat}?overview=full&geometries=geojson&steps=true&alternatives=true`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      (data?.routes || []).forEach((r, idx) => pushRoute(r, idx === 0 ? 'Primary Arterial' : `Alternate Corridor ${idx + 1}`));
    }
  } catch (_) {}

  // If OSRM gave fewer than 3 distinct corridors, query via-waypoint road routes so user sees ALL corridors including congested ones
  if (collected.length > 0 && collected.length < 3) {
    const midLat = (startLat + endLat) / 2;
    const midLng = (startLng + endLng) / 2;
    const dLat = endLat - startLat;
    const dLng = endLng - startLng;
    const span = Math.max(0.008, Math.hypot(dLat, dLng) * 0.45);
    const viaOffsets = [
      { lat: midLat + span * 0.8, lng: midLng - span * 0.8, hint: 'City Center Junction Corridor' },
      { lat: midLat - span * 0.8, lng: midLng + span * 0.8, hint: 'Ring Road / Flyover Corridor' }
    ];

    await Promise.all(
      viaOffsets.map(async (via) => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2400);
          const url = `https://router.project-osrm.org/route/v1/driving/${startLng},${startLat};${via.lng},${via.lat};${endLng},${endLat}?overview=full&geometries=geojson&steps=true`;
          const res = await fetch(url, { signal: controller.signal });
          clearTimeout(timer);
          if (res.ok) {
            const data = await res.json();
            if (data?.routes?.[0]) pushRoute(data.routes[0], via.hint);
          }
        } catch (_) {}
      })
    );
  }

  return collected.slice(0, 3);
}

export async function analyzePredictedRoute(startLat, startLng, endLat, endLng, severity = 'CRITICAL') {
  const straightDist = calculateDistanceKm(startLat, startLng, endLat, endLng);
  const osrmRoutes = await fetchOsrmRoutes(startLat, startLng, endLat, endLng);

  const corridorBiases = [0.05, 0.34, 0.56];
  let analyzedRoutes = [];

  const fallbackSpecs = [
    { bend: 0.0022, mult: 1.18, bias: 0.04, label: 'Express Medical Corridor', streets: ['Express Avenue', 'Hospital Approach Road', 'Central Boulevard'] },
    { bend: -0.0055, mult: 1.32, bias: 0.38, label: 'City Market Junction Route', streets: ['Market Junction', 'MG Cross Road', 'Clock Tower Circle'] },
    { bend: 0.0072, mult: 1.44, bias: 0.58, label: 'Outer Flyover Ring Route', streets: ['Silk Flyover', 'Ring Road Junction', 'Commercial Street'] }
  ];

  if (osrmRoutes.length > 0) {
    analyzedRoutes = await Promise.all(
      osrmRoutes.map(async ({ route: r, labelHint }, rIdx) => {
        const coords = (r.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng]);
        const streetNames = (r.legs || [])
          .flatMap((leg) => leg.steps || [])
          .map((s) => s.name)
          .filter((n) => n && n.trim().length > 0);
        const distKm = (r.distance || 0) / 1000;
        const baseMin = (r.duration || 0) / 60;
        const bias = corridorBiases[rIdx % corridorBiases.length];
        const analysis = await analyzeWithMlOrFallback(coords, streetNames, distKm, baseMin, severity, bias, rIdx);
        const uniqueStreets = [...new Set(streetNames)].slice(0, 6);
        return {
          routeIndex: rIdx,
          routeLabel: uniqueStreets[0] ? `Via ${uniqueStreets[0]}` : labelHint,
          coords,
          streetNames: uniqueStreets,
          ...analysis
        };
      })
    );

    // Ensure at least 3 distinct ML-evaluated corridors are presented to Driver Mode
    if (analyzedRoutes.length < 3) {
      const extraSpecs = fallbackSpecs.slice(analyzedRoutes.length);
      const extras = await Promise.all(
        extraSpecs.map(async (spec, eIdx) => {
          const rIdx = analyzedRoutes.length + eIdx;
          const coords = buildFallbackRoadCoords(startLat, startLng, endLat, endLng, spec.bend);
          const distKm = Math.round(Math.max(0.8, straightDist * spec.mult) * 100) / 100;
          const baseMin = Math.max(2, Math.ceil((distKm / 38) * 60));
          const analysis = await analyzeWithMlOrFallback(coords, spec.streets, distKm, baseMin, severity, spec.bias, rIdx);
          return {
            routeIndex: rIdx,
            routeLabel: spec.label,
            coords,
            streetNames: spec.streets,
            ...analysis
          };
        })
      );
      analyzedRoutes = [...analyzedRoutes, ...extras];
    }
  } else {
    // Offline multi-corridor fallback (3 distinct corridors: Clear, Moderate, Heavy)
    analyzedRoutes = await Promise.all(
      fallbackSpecs.map(async (spec, rIdx) => {
        const coords = buildFallbackRoadCoords(startLat, startLng, endLat, endLng, spec.bend);
        const distKm = Math.round(Math.max(0.8, straightDist * spec.mult) * 100) / 100;
        const baseMin = Math.max(2, Math.ceil((distKm / 38) * 60));
        const analysis = await analyzeWithMlOrFallback(coords, spec.streets, distKm, baseMin, severity, spec.bias, rIdx);
        return {
          routeIndex: rIdx,
          routeLabel: spec.label,
          coords,
          streetNames: spec.streets,
          ...analysis
        };
      })
    );
  }

  analyzedRoutes.sort((a, b) => a.predictedEtaMinutes - b.predictedEtaMinutes);
  analyzedRoutes = analyzedRoutes.map((r, idx) => ({
    ...r,
    routeIndex: idx,
    isFastest: idx === 0
  }));

  const best = analyzedRoutes[0];
  const allTrafficZones = analyzedRoutes.flatMap((r) => r.trafficZones || []);

  return {
    source: best.mlModel.includes('RandomForest')
      ? `OSRM Roads + RandomForest & GBR ML (${analyzedRoutes.length} Routes)`
      : `Predicted Road Corridors (${analyzedRoutes.length} Routes)`,
    ...best,
    allRoutes: analyzedRoutes,
    allTrafficZones
  };
}

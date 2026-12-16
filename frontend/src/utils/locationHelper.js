function roundCoord(val) {
  return Math.round(Number(val) * 100000) / 100000;
}

export async function reverseGeocode(lat, lng) {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.display_name || null;
  } catch (_) {
    return null;
  }
}

export async function searchAddressCoordinates(query) {
  const q = String(query || '').trim();
  if (q.length < 3) return null;
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=1&addressdetails=1`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) return null;
    const top = items[0];
    return {
      lat: roundCoord(top.lat),
      lng: roundCoord(top.lon),
      label: top.display_name || q
    };
  } catch (_) {
    return null;
  }
}

export async function fetchIpLocation() {
  const providers = [
    async () => {
      const res = await fetch('https://ipwho.is/');
      if (!res.ok) return null;
      const d = await res.json();
      if (d?.success && typeof d.latitude === 'number' && typeof d.longitude === 'number') {
        return {
          lat: roundCoord(d.latitude),
          lng: roundCoord(d.longitude),
          label: [d.city, d.region, d.country].filter(Boolean).join(', ')
        };
      }
      return null;
    },
    async () => {
      const res = await fetch('https://get.geojs.io/v1/ip/geo.json');
      if (!res.ok) return null;
      const d = await res.json();
      if (d?.latitude != null && d?.longitude != null) {
        return {
          lat: roundCoord(d.latitude),
          lng: roundCoord(d.longitude),
          label: [d.city, d.region, d.country].filter(Boolean).join(', ')
        };
      }
      return null;
    },
    async () => {
      const res = await fetch('https://ipapi.co/json/');
      if (!res.ok) return null;
      const d = await res.json();
      if (typeof d?.latitude === 'number' && typeof d?.longitude === 'number') {
        return {
          lat: roundCoord(d.latitude),
          lng: roundCoord(d.longitude),
          label: [d.city, d.region, d.country_name].filter(Boolean).join(', ')
        };
      }
      return null;
    }
  ];

  for (const probe of providers) {
    try {
      const hit = await probe();
      if (hit && !Number.isNaN(hit.lat) && !Number.isNaN(hit.lng)) return hit;
    } catch (_) {}
  }
  return null;
}

function getBrowserPosition(options) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('UNSUPPORTED'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

/**
 * Detects the current coordinates using high-accuracy browser GPS, a fast
 * network-positioning retry, and finally multi-provider IP geolocation fallback.
 */
export async function detectLiveLocation({ allowIpFallback = true } = {}) {
  const isInsecureRemote =
    typeof window !== 'undefined' &&
    window.isSecureContext === false;

  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    try {
      const pos = await getBrowserPosition({
        enableHighAccuracy: true,
        timeout: 6000,
        maximumAge: 0
      });
      return {
        lat: roundCoord(pos.coords.latitude),
        lng: roundCoord(pos.coords.longitude),
        speedKmh: pos.coords.speed ? Math.round(pos.coords.speed * 3.6 * 10) / 10 : null,
        sourceLabel: 'GPS Location Captured',
        fallbackLabel: `GPS (${roundCoord(pos.coords.latitude)}, ${roundCoord(pos.coords.longitude)})`,
        accuracyMode: 'GPS'
      };
    } catch (err) {
      if (err?.code !== 1) {
        try {
          const pos = await getBrowserPosition({
            enableHighAccuracy: false,
            timeout: 4500,
            maximumAge: 30000
          });
          return {
            lat: roundCoord(pos.coords.latitude),
            lng: roundCoord(pos.coords.longitude),
            speedKmh: pos.coords.speed ? Math.round(pos.coords.speed * 3.6 * 10) / 10 : null,
            sourceLabel: 'Browser Location Captured',
            fallbackLabel: `Location (${roundCoord(pos.coords.latitude)}, ${roundCoord(pos.coords.longitude)})`,
            accuracyMode: 'BROWSER'
          };
        } catch (_) {}
      }
    }
  }

  if (allowIpFallback) {
    const ipLoc = await fetchIpLocation();
    if (ipLoc) {
      return {
        lat: ipLoc.lat,
        lng: ipLoc.lng,
        speedKmh: null,
        sourceLabel: isInsecureRemote
          ? 'Network Location Captured (Browser GPS requires HTTPS on LAN)'
          : 'Approximate Location Captured (via Network)',
        fallbackLabel: ipLoc.label || `Network (${ipLoc.lat}, ${ipLoc.lng})`,
        accuracyMode: 'NETWORK',
        insecureHttpBlocked: isInsecureRemote
      };
    }
  }

  return null;
}

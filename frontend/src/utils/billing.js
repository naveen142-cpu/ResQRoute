export const EQUIPMENT_CATALOG = [
  'Oxygen',
  'FirstAid',
  'Stretcher',
  'Splints',
  'PulseOximeter',
  'BPMonitor',
  'Defibrillator',
  'ECG',
  '12LeadECG',
  'PacemakerMonitor',
  'TraumaKit',
  'IVInfusionPump',
  'Glucometer',
  'Ventilator',
  'SuctionUnit',
  'SyringePump',
  'MultiparaMonitor',
  'NeonatalIncubator',
  'InfantVentilator',
  'PhototherapyUnit',
  'ThermalWarmer'
];

export const AMBULANCE_TARIFF = {
  BLS: {
    baseFare: 350,
    ratePerKm: 25,
    label: 'Basic Life Support (BLS)',
    defaultEquipment: 'Oxygen,FirstAid,Stretcher,Splints,PulseOximeter,BPMonitor'
  },
  ALS: {
    baseFare: 500,
    ratePerKm: 35,
    label: 'Advanced Life Support (ALS)',
    defaultEquipment: 'Defibrillator,ECG,Oxygen,TraumaKit,Stretcher,IVInfusionPump,Glucometer'
  },
  CARDIAC: {
    baseFare: 680,
    ratePerKm: 44,
    label: 'Cardiac Critical Care (CCU)',
    defaultEquipment: 'Defibrillator,12LeadECG,ECG,PacemakerMonitor,Ventilator,Oxygen,SyringePump,Stretcher'
  },
  NEONATAL: {
    baseFare: 750,
    ratePerKm: 48,
    label: 'Neonatal Critical Care (NICU)',
    defaultEquipment: 'NeonatalIncubator,InfantVentilator,PhototherapyUnit,Oxygen,ECG,Stretcher,ThermalWarmer'
  },
  ICU: {
    baseFare: 900,
    ratePerKm: 55,
    label: 'Mobile ICU Unit',
    defaultEquipment: 'Ventilator,Defibrillator,ECG,MultiparaMonitor,SuctionUnit,SyringePump,TraumaKit,Oxygen,Stretcher'
  }
};

const TARIFF_CACHE_KEY = 'resqroute_tariffs_v1';
let cachedTariffs = null;

export function normalizeTariffs(raw) {
  const merged = {};
  Object.entries(AMBULANCE_TARIFF).forEach(([key, def]) => {
    const custom = raw?.[key] || {};
    merged[key] = {
      ...def,
      ...custom,
      baseFare: Number(custom.baseFare ?? def.baseFare),
      ratePerKm: Number(custom.ratePerKm ?? def.ratePerKm),
      defaultEquipment: custom.defaultEquipment || def.defaultEquipment,
      label: custom.label || def.label
    };
  });
  return merged;
}

export function getSharedTariffs() {
  if (cachedTariffs) return cachedTariffs;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(TARIFF_CACHE_KEY);
      if (raw) {
        cachedTariffs = normalizeTariffs(JSON.parse(raw));
        return cachedTariffs;
      }
    }
  } catch (_) {}
  return normalizeTariffs({});
}

export function setSharedTariffs(rawTariffs) {
  cachedTariffs = normalizeTariffs(rawTariffs);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TARIFF_CACHE_KEY, JSON.stringify(cachedTariffs));
    }
  } catch (_) {}
  return cachedTariffs;
}

export function getEquipmentForType(ambType, customTariffs = null) {
  const map = customTariffs ? normalizeTariffs(customTariffs) : getSharedTariffs();
  return (map[ambType] || map.ALS).defaultEquipment;
}

export function getTariffForAmbulance(amb, customTariffs = null) {
  const ambType = amb?.ambulanceType || 'ALS';
  const map = customTariffs ? normalizeTariffs(customTariffs) : getSharedTariffs();
  const tier = map[ambType] || map.ALS;
  const baseFare = amb?.baseFare != null && amb.baseFare !== '' ? Number(amb.baseFare) : tier.baseFare;
  const ratePerKm = amb?.ratePerKm != null && amb.ratePerKm !== '' ? Number(amb.ratePerKm) : tier.ratePerKm;
  return {
    ...tier,
    baseFare,
    ratePerKm,
    isCustomRate:
      (amb?.baseFare != null && Number(amb.baseFare) !== tier.baseFare) ||
      (amb?.ratePerKm != null && Number(amb.ratePerKm) !== tier.ratePerKm)
  };
}

function haversineKmRaw(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371.0 * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function buildAmbulanceEbill(req, amb, drv, hosp, isFinal = false) {
  const ambType = amb?.ambulanceType || 'ALS';
  const tariff = getTariffForAmbulance(amb);

  const pickupGpsKm = Number(req.pickupLegKm || 0);
  const hospitalGpsKm = Number(req.hospitalLegKm || 0);
  const plannedPickupKm = Number(req.pickupRouteDistanceKm || req.initialPickupKm || 0);
  let plannedHospKm = Number(req.hospitalRouteDistanceKm || 0);
  if (!plannedHospKm && hosp && req.pickupLat != null && req.pickupLng != null) {
    plannedHospKm = Math.round(haversineKmRaw(req.pickupLat, req.pickupLng, hosp.lat, hosp.lng) * 100) / 100;
  }

  let billedPickupKm = Math.round(pickupGpsKm * 100) / 100;
  let billedHospitalKm = Math.round(hospitalGpsKm * 100) / 100;

  if (isFinal) {
    if (billedPickupKm < 0.12 && plannedPickupKm > 0) billedPickupKm = Math.round(plannedPickupKm * 100) / 100;
    if (billedHospitalKm < 0.12 && plannedHospKm > 0) billedHospitalKm = Math.round(plannedHospKm * 100) / 100;
  }

  const totalKmTravelled = Math.round((billedPickupKm + billedHospitalKm) * 100) / 100;
  const distanceFare = Math.round(totalKmTravelled * tariff.ratePerKm);
  const totalAmount = tariff.baseFare + distanceFare;
  const year = new Date().getFullYear();

  return {
    billNumber: req.ebill?.billNumber || `INV-RQ-${req.id}-${year}`,
    generatedAt: isFinal && req.ebill?.status === 'FINAL' ? req.ebill.generatedAt : new Date().toISOString(),
    status: isFinal ? 'FINAL' : 'ESTIMATE',
    paymentStatus: req.ebill?.paymentStatus || 'UNPAID',
    paymentMethod: req.ebill?.paymentMethod || null,
    paidAt: req.ebill?.paidAt || null,
    ambulanceType: ambType,
    tariffLabel: tariff.label,
    equipmentList: amb?.equipmentList || tariff.defaultEquipment,
    vehicleNumber: amb?.vehicleNumber || 'Dispatched Unit',
    driverName: drv?.fullName || 'Assigned Driver',
    customerName: req.customer?.fullName || req.customerName || 'Emergency Caller',
    patientName: req.patientName || req.customer?.fullName || 'Patient',
    pickupAddress: req.pickupAddress || 'Emergency Pickup',
    hospitalName: hosp?.name || 'Receiving Hospital',
    pickupLegKm: billedPickupKm,
    hospitalLegKm: billedHospitalKm,
    totalKmTravelled,
    baseFare: tariff.baseFare,
    ratePerKm: tariff.ratePerKm,
    distanceFare,
    totalAmount,
    currency: 'INR',
    formula: `₹${tariff.baseFare} Base + (${totalKmTravelled.toFixed(2)} km × ₹${tariff.ratePerKm}/km) = ₹${totalAmount.toLocaleString('en-IN')}`
  };
}

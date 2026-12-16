import React, { useEffect, useState, useCallback } from 'react';
import {
  Activity,
  Ambulance as AmbulanceIcon,
  Users,
  Hospital as HospitalIcon,
  AlertTriangle,
  BrainCircuit,
  BarChart3,
  Plus,
  Edit3,
  Save,
  IndianRupee
} from 'lucide-react';
import { api, subscribeSimSync } from '../services/api';
import { detectLiveLocation } from '../utils/locationHelper';
import {
  AMBULANCE_TARIFF,
  EQUIPMENT_CATALOG,
  getEquipmentForType,
  getTariffForAmbulance,
  normalizeTariffs
} from '../utils/billing';
import LiveMap from './LiveMap';

function toggleEquipCsv(csv, item) {
  const list = String(csv || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const exists = list.some((x) => x.toLowerCase() === item.toLowerCase());
  const next = exists
    ? list.filter((x) => x.toLowerCase() !== item.toLowerCase())
    : [...list, item];
  return next.join(',');
}

function hasEquipItem(csv, item) {
  return String(csv || '')
    .split(',')
    .some((s) => s.trim().toLowerCase() === item.toLowerCase());
}

function EquipmentPillPicker({ value, onToggle, compact = false }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: compact ? '0.25rem' : '0.3rem', marginBottom: compact ? '0.35rem' : '0.45rem' }}>
      {EQUIPMENT_CATALOG.map((item) => {
        const active = hasEquipItem(value, item);
        return (
          <button
            key={item}
            type="button"
            onClick={() => onToggle(item)}
            style={{
              border: `1px solid ${active ? '#7c3aed' : compact ? '#e2e8f0' : '#cbd5e1'}`,
              background: active ? '#f3e8ff' : '#ffffff',
              color: active ? '#5b21b6' : compact ? '#64748b' : '#475569',
              borderRadius: '999px',
              padding: compact ? '0.12rem 0.44rem' : '0.16rem 0.52rem',
              fontSize: compact ? '0.67rem' : '0.72rem',
              fontWeight: active ? 700 : 500,
              cursor: 'pointer'
            }}
          >
            {active ? '✓ ' : '+ '}{item}
          </button>
        );
      })}
    </div>
  );
}

const TABS = [
  { id: 'overview', label: 'Live Overview' },
  { id: 'ambulances', label: 'Ambulances' },
  { id: 'drivers', label: 'Drivers' },
  { id: 'customers', label: 'Customers' },
  { id: 'requests', label: 'Emergencies & XAI' },
  { id: 'accidents', label: 'Accident Details' },
  { id: 'hospitals', label: 'Hospitals' }
];

export default function AdminMode() {
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState(null);
  const [scanningHospitals, setScanningHospitals] = useState(false);
  const [scanMessage, setScanMessage] = useState('');
  const [newAmb, setNewAmb] = useState({
    vehicleNumber: '',
    ambulanceType: 'ALS',
    equipmentList: AMBULANCE_TARIFF.ALS.defaultEquipment,
    baseFare: '',
    ratePerKm: '',
    status: 'AVAILABLE',
    currentLat: 12.9716,
    currentLng: 77.5946,
    fuelLevel: 95
  });
  const [editingAmbId, setEditingAmbId] = useState(null);
  const [tariffDraft, setTariffDraft] = useState(() => normalizeTariffs({}));
  const [tariffDirty, setTariffDirty] = useState(false);
  const [applyEquipToFleet, setApplyEquipToFleet] = useState(true);
  const [tariffMessage, setTariffMessage] = useState('');
  const [savingTariffs, setSavingTariffs] = useState(false);
  const [newDrv, setNewDrv] = useState({
    fullName: '',
    phone: '',
    email: '',
    licenseNumber: '',
    experienceYears: 3
  });
  const [newHosp, setNewHosp] = useState({
    name: '',
    address: '',
    phone: '',
    lat: 12.978,
    lng: 77.61,
    traumaLevel: 'LEVEL_1',
    availableErBeds: 10,
    availableIcuBeds: 4,
    specialties: 'CARDIAC,TRAUMA,GENERAL'
  });

  const refresh = useCallback(async () => {
    const res = await api.getAdminData();
    setData(res);
    if (res?.tariffs && !tariffDirty) {
      setTariffDraft(normalizeTariffs(res.tariffs));
    }
  }, [tariffDirty]);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 4000);
    const unsub = subscribeSimSync(refresh);
    return () => {
      clearInterval(interval);
      unsub();
    };
  }, [refresh]);

  const resetAmbForm = (ambType = 'ALS') => {
    setEditingAmbId(null);
    setNewAmb({
      vehicleNumber: '',
      ambulanceType: ambType,
      equipmentList: getEquipmentForType(ambType, tariffDraft),
      baseFare: '',
      ratePerKm: '',
      status: 'AVAILABLE',
      currentLat: 12.9716,
      currentLng: 77.5946,
      fuelLevel: 95
    });
  };

  const handleSaveAmbulance = async (e) => {
    e.preventDefault();
    if (!newAmb.vehicleNumber) return;
    const payload = {
      ...newAmb,
      baseFare: newAmb.baseFare === '' ? null : Number(newAmb.baseFare),
      ratePerKm: newAmb.ratePerKm === '' ? null : Number(newAmb.ratePerKm)
    };
    if (editingAmbId) {
      await api.updateAmbulance(editingAmbId, payload);
    } else {
      await api.createAmbulance(payload);
    }
    resetAmbForm(newAmb.ambulanceType);
    refresh();
  };

  const handleStartEditAmb = (a) => {
    setEditingAmbId(a.id);
    setNewAmb({
      vehicleNumber: a.vehicleNumber || '',
      ambulanceType: a.ambulanceType || 'ALS',
      equipmentList: a.equipmentList || getEquipmentForType(a.ambulanceType || 'ALS', tariffDraft),
      baseFare: a.baseFare != null ? String(a.baseFare) : '',
      ratePerKm: a.ratePerKm != null ? String(a.ratePerKm) : '',
      status: a.status || 'AVAILABLE',
      currentLat: a.currentLat ?? 12.9716,
      currentLng: a.currentLng ?? 77.5946,
      fuelLevel: a.fuelLevel ?? 95
    });
  };

  const handleSaveTariffs = async (e) => {
    e.preventDefault();
    setSavingTariffs(true);
    setTariffMessage('');
    try {
      const res = await api.updateTariffs({
        tariffs: tariffDraft,
        applyEquipmentToExisting: applyEquipToFleet
      });
      if (res?.tariffs) setTariffDraft(normalizeTariffs(res.tariffs));
      setTariffDirty(false);
      setTariffMessage(
        applyEquipToFleet
          ? 'Saved rates & applied default equipment across fleet units.'
          : 'Saved ambulance type rates & default equipment catalog.'
      );
      await refresh();
    } finally {
      setSavingTariffs(false);
    }
  };

  const handleAddDriver = async (e) => {
    e.preventDefault();
    if (!newDrv.fullName || !newDrv.licenseNumber) return;
    const liveLoc = await detectLiveLocation({ allowIpFallback: true }).catch(() => null);
    await api.createDriver({
      ...newDrv,
      lat: liveLoc?.lat ?? null,
      lng: liveLoc?.lng ?? null
    });
    setNewDrv({ fullName: '', phone: '', email: '', licenseNumber: '', experienceYears: 3 });
    refresh();
  };

  const handleAddHospital = async (e) => {
    e.preventDefault();
    if (!newHosp.name) return;
    await api.createHospital(newHosp);
    setNewHosp((prev) => ({ ...prev, name: '', address: '', phone: '' }));
    refresh();
  };

  const handleScan5kmHospitals = async () => {
    setScanningHospitals(true);
    setScanMessage('Detecting current location & scanning hospitals within 5 km...');
    try {
      const liveLoc = await detectLiveLocation({ allowIpFallback: true }).catch(() => null);
      const refAmb = (data?.ambulances || []).find((a) => a.driver?.status === 'ONLINE') || data?.ambulances?.[0];
      const lat = liveLoc?.lat ?? refAmb?.currentLat ?? 12.9716;
      const lng = liveLoc?.lng ?? refAmb?.currentLng ?? 77.5946;
      const res = await api.discoverNearbyHospitals(lat, lng, 5, refAmb?.driverId || null);
      setScanMessage(
        `5 km Scan complete around (${lat}, ${lng}): ${res?.addedCount || 0} new hospitals added (${res?.totalHospitals ?? data?.hospitals?.length ?? 0} total in DB).`
      );
      await refresh();
    } finally {
      setScanningHospitals(false);
    }
  };

  if (!data) {
    return <div className="card">Loading Admin Command Center...</div>;
  }

  const { overview, ambulances, drivers, customers, requests, accidents, hospitals, xaiLogs } = data;
  const activeReqs = requests.filter((r) => r.status !== 'COMPLETED' && r.status !== 'CANCELLED');

  const typeCounts = requests.reduce((acc, r) => {
    acc[r.emergencyType] = (acc[r.emergencyType] || 0) + 1;
    return acc;
  }, {});

  return (
    <div>
      <div className="mode-banner banner-admin">
        <div>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.9 }}>
            Admin Mode — Operations & Fleet Command Center
          </div>
          <h1 style={{ margin: '0.2rem 0 0', fontSize: '1.55rem', fontWeight: 800 }}>
            Live Fleet, Emergencies & XAI Audit
          </h1>
        </div>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <span className="badge badge-purple" style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', fontSize: '0.82rem' }}>
            Active Emergencies: {overview.activeEmergencies}
          </span>
          <span className="badge badge-purple" style={{ background: 'rgba(255,255,255,0.2)', color: '#fff', fontSize: '0.82rem' }}>
            Available Units: {overview.availableAmbulances}/{overview.totalAmbulances}
          </span>
        </div>
      </div>

      <div className="grid-cards">
        <div className="card" style={{ borderTop: '3px solid #7c3aed' }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b' }}>AMBULANCE AVAILABILITY</div>
          <div style={{ fontSize: '1.65rem', fontWeight: 800, color: '#5b21b6' }}>
            {overview.availableAmbulances} / {overview.totalAmbulances}
          </div>
          <div style={{ fontSize: '0.78rem', color: '#475569' }}>{overview.dispatchedAmbulances} currently dispatched</div>
        </div>
        <div className="card" style={{ borderTop: '3px solid #dc2626' }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b' }}>ONGOING EMERGENCIES</div>
          <div style={{ fontSize: '1.65rem', fontWeight: 800, color: '#b91c1c' }}>{overview.activeEmergencies}</div>
          <div style={{ fontSize: '0.78rem', color: '#475569' }}>{overview.totalBookings} total bookings</div>
        </div>
        <div className="card" style={{ borderTop: '3px solid #2563eb' }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b' }}>AVG RESPONSE ETA</div>
          <div style={{ fontSize: '1.65rem', fontWeight: 800, color: '#1d4ed8' }}>{overview.averageEtaMinutes} min</div>
          <div style={{ fontSize: '0.78rem', color: '#475569' }}>XAI-optimized routing</div>
        </div>
        <div className="card" style={{ borderTop: '3px solid #059669' }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748b' }}>NETWORK COVERAGE</div>
          <div style={{ fontSize: '1.65rem', fontWeight: 800, color: '#047857' }}>{overview.totalHospitals} Hospitals</div>
          <div style={{ fontSize: '0.78rem', color: '#475569' }}>
            {overview.totalDrivers} Drivers · {overview.totalAccidents} Accidents
          </div>
        </div>
      </div>

      <div className="tabs-row">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab-btn ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid-2">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div className="card">
              <h3 className="card-title">
                <Activity size={18} color="#7c3aed" /> Ongoing Emergencies
              </h3>
              {activeReqs.length === 0 ? (
                <div style={{ color: '#64748b', fontSize: '0.88rem' }}>No active emergencies right now.</div>
              ) : (
                activeReqs.map((r) => (
                  <div key={r.id} style={{ padding: '0.65rem 0', borderBottom: '1px solid #e2e8f0', fontSize: '0.85rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
                      <strong>#{r.id} · {r.emergencyType} ({r.severity})</strong>
                      <span className="badge badge-purple">{r.status}</span>
                    </div>
                    <div style={{ color: '#475569' }}>
                      {r.pickupAddress} · Unit: {r.ambulance?.vehicleNumber || 'Pending'} · ETA {r.estimatedEtaMinutes ?? '—'}m
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="card">
              <h3 className="card-title">
                <BarChart3 size={18} color="#7c3aed" /> Booking Statistics by Type
              </h3>
              {Object.keys(typeCounts).length === 0 ? (
                <div style={{ color: '#64748b', fontSize: '0.88rem' }}>No booking history yet.</div>
              ) : (
                Object.entries(typeCounts).map(([type, count]) => (
                  <div key={type} style={{ marginBottom: '0.6rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', marginBottom: '0.2rem' }}>
                      <span style={{ fontWeight: 600 }}>{type}</span>
                      <span>{count}</span>
                    </div>
                    <div className="xai-bar-track">
                      <div
                        className="xai-bar-fill"
                        style={{ width: `${Math.min(100, (count / requests.length) * 100)}%`, background: '#7c3aed' }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.65rem' }}>
                <h3 className="card-title" style={{ margin: 0 }}>
                  <Users size={18} color="#7c3aed" /> Drivers &amp; 5 km Auto-Added Hospitals
                </h3>
                <button
                  type="button"
                  className="btn btn-admin"
                  style={{ fontSize: '0.74rem', padding: '0.35rem 0.65rem' }}
                  onClick={handleScan5kmHospitals}
                  disabled={scanningHospitals}
                >
                  {scanningHospitals ? 'Scanning 5 km...' : 'Scan 5 km Hospitals'}
                </button>
              </div>
              {scanMessage && (
                <div style={{ background: '#ede9fe', color: '#5b21b6', padding: '0.45rem 0.65rem', borderRadius: '8px', fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.6rem' }}>
                  {scanMessage}
                </div>
              )}
              <div style={{ fontSize: '0.82rem', color: '#334155', marginBottom: '0.45rem' }}>
                <strong>Online / Registered Drivers:</strong>{' '}
                {drivers.filter((d) => d.status === 'ONLINE' || d.status === 'ON_TRIP').length} Active ·{' '}
                {drivers.filter((d) => d.isNewRegistration).length} Newly Registered
              </div>
              <div style={{ fontSize: '0.82rem', color: '#334155', marginBottom: '0.5rem' }}>
                <strong>Hospitals in DB:</strong> {hospitals.length} total (
                {hospitals.filter((h) => h.source === 'AUTO_DETECTED_5KM').length} auto-detected within 5 km)
              </div>
              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                {drivers.slice(-5).reverse().map((d) => (
                  <span key={d.id} className={`badge ${d.status === 'ONLINE' ? 'badge-green' : d.status === 'ON_TRIP' ? 'badge-red' : 'badge-slate'}`} style={{ fontSize: '0.7rem' }}>
                    {d.fullName} ({d.status}){d.isNewRegistration ? ' · NEW' : ''}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="card">
            <h3 className="card-title">
              <AmbulanceIcon size={18} color="#7c3aed" /> Live City Fleet & Hospital Map
            </h3>
            <LiveMap
              pickup={activeReqs[0] ? { lat: activeReqs[0].pickupLat, lng: activeReqs[0].pickupLng, label: `Emergency #${activeReqs[0].id}` } : null}
              ambulances={ambulances}
              hospitals={hospitals}
              routeColor="#7c3aed"
              height="480px"
            />
          </div>
        </div>
      )}

      {tab === 'ambulances' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
          <div className="grid-2">
            <form className="card" onSubmit={handleSaveAmbulance}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                <h3 className="card-title" style={{ margin: 0 }}>
                  {editingAmbId ? <Edit3 size={18} color="#7c3aed" /> : <Plus size={18} color="#7c3aed" />}
                  {editingAmbId ? `Edit Unit #${editingAmbId}` : 'Register Ambulance'}
                </h3>
                {editingAmbId && (
                  <button type="button" className="btn btn-outline" style={{ padding: '0.25rem 0.6rem', fontSize: '0.75rem' }} onClick={() => resetAmbForm('ALS')}>
                    Cancel Edit
                  </button>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                <div className="form-group">
                  <label className="form-label">Vehicle Number</label>
                  <input className="form-control" placeholder="TN-30-EM-1090" value={newAmb.vehicleNumber} onChange={(e) => setNewAmb({ ...newAmb, vehicleNumber: e.target.value })} required />
                </div>
                <div className="form-group">
                  <label className="form-label">Ambulance Type</label>
                  <select
                    className="form-control"
                    value={newAmb.ambulanceType}
                    onChange={(e) => {
                      const nextType = e.target.value;
                      setNewAmb((prev) => ({
                        ...prev,
                        ambulanceType: nextType,
                        equipmentList: getEquipmentForType(nextType, tariffDraft)
                      }));
                    }}
                  >
                    {Object.entries(tariffDraft).map(([key, info]) => (
                      <option key={key} value={key}>{key} — {info.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
                <div className="form-group">
                  <label className="form-label">
                    Base Fare Override (₹) <span style={{ color: '#64748b', fontWeight: 400 }}>· Default ₹{tariffDraft[newAmb.ambulanceType]?.baseFare ?? 500}</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    className="form-control"
                    placeholder={`Default: ${tariffDraft[newAmb.ambulanceType]?.baseFare ?? 500}`}
                    value={newAmb.baseFare}
                    onChange={(e) => setNewAmb({ ...newAmb, baseFare: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">
                    Rate / km Override (₹) <span style={{ color: '#64748b', fontWeight: 400 }}>· Default ₹{tariffDraft[newAmb.ambulanceType]?.ratePerKm ?? 35}/km</span>
                  </label>
                  <input
                    type="number"
                    min="0"
                    className="form-control"
                    placeholder={`Default: ${tariffDraft[newAmb.ambulanceType]?.ratePerKm ?? 35}`}
                    value={newAmb.ratePerKm}
                    onChange={(e) => setNewAmb({ ...newAmb, ratePerKm: e.target.value })}
                  />
                </div>
              </div>

              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                  <label className="form-label" style={{ margin: 0 }}>Assign Onboard Equipment (click pills or edit CSV)</label>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ padding: '0.18rem 0.5rem', fontSize: '0.7rem' }}
                    onClick={() => setNewAmb((prev) => ({ ...prev, equipmentList: getEquipmentForType(prev.ambulanceType, tariffDraft) }))}
                  >
                    Load {newAmb.ambulanceType} Preset
                  </button>
                </div>
                <EquipmentPillPicker
                  value={newAmb.equipmentList}
                  onToggle={(item) => setNewAmb((prev) => ({ ...prev, equipmentList: toggleEquipCsv(prev.equipmentList, item) }))}
                />
                <input className="form-control" value={newAmb.equipmentList} onChange={(e) => setNewAmb({ ...newAmb, equipmentList: e.target.value })} />
              </div>

              <button type="submit" className="btn btn-admin" style={{ width: '100%' }}>
                {editingAmbId ? 'Update Ambulance Unit' : 'Add Ambulance'}
              </button>
            </form>

            <div className="card table-scroll">
              <h3 className="card-title"><AmbulanceIcon size={18} color="#7c3aed" /> Fleet Roster ({ambulances.length})</h3>
              <table className="data-table">
                <thead>
                  <tr><th>Vehicle</th><th>Type</th><th>Tariff Rate</th><th>Status</th><th>Live GPS</th><th>Fuel</th><th>Driver</th><th>Equipment</th><th>Edit</th></tr>
                </thead>
                <tbody>
                  {ambulances.map((a) => {
                    const isUnavailable = a.status === 'AVAILABLE' && (!a.driver || a.driver.status === 'OFFLINE');
                    const label = isUnavailable ? 'UNAVAILABLE' : a.status;
                    const badgeCls = a.status === 'DISPATCHED' ? 'badge-red' : isUnavailable ? 'badge-slate' : 'badge-green';
                    const tariff = getTariffForAmbulance(a, tariffDraft);
                    return (
                      <tr key={a.id}>
                        <td style={{ fontWeight: 700 }}>{a.vehicleNumber}</td>
                        <td><span className="badge badge-blue">{a.ambulanceType}</span></td>
                        <td style={{ fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                          <strong>₹{tariff.baseFare}</strong> + ₹{tariff.ratePerKm}/km
                          {tariff.isCustomRate && <div style={{ fontSize: '0.66rem', color: '#7c3aed', fontWeight: 700 }}>Custom Rate</div>}
                        </td>
                        <td><span className={`badge ${badgeCls}`}>{label}</span></td>
                        <td style={{ fontSize: '0.76rem' }}>{a.currentLat}, {a.currentLng}</td>
                        <td>{a.fuelLevel}%</td>
                        <td>{a.driver?.fullName || 'Unassigned'}</td>
                        <td style={{ fontSize: '0.75rem', maxWidth: '220px' }}>{a.equipmentList}</td>
                        <td>
                          <button type="button" className="btn btn-outline" style={{ padding: '0.22rem 0.5rem', fontSize: '0.72rem' }} onClick={() => handleStartEditAmb(a)}>
                            <Edit3 size={12} /> Edit
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <form className="card" onSubmit={handleSaveTariffs} style={{ borderTop: '4px solid #7c3aed' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.6rem', marginBottom: '0.85rem' }}>
              <h3 className="card-title" style={{ margin: 0 }}>
                <IndianRupee size={18} color="#7c3aed" /> Ambulance Type Equipment &amp; Rate Configuration
              </h3>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.8rem', fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
                <input type="checkbox" checked={applyEquipToFleet} onChange={(e) => setApplyEquipToFleet(e.target.checked)} />
                Apply updated default equipment to existing units of each type
              </label>
            </div>

            {tariffMessage && (
              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', borderRadius: '9px', padding: '0.55rem 0.75rem', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.85rem' }}>
                {tariffMessage}
              </div>
            )}

            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Description</th>
                    <th>Base Fare (₹)</th>
                    <th>Rate per km (₹)</th>
                    <th>Default Equipment Bundle</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(tariffDraft).map(([typeKey, info]) => (
                    <tr key={typeKey}>
                      <td style={{ fontWeight: 800, color: '#5b21b6' }}>{typeKey}</td>
                      <td style={{ fontSize: '0.8rem', minWidth: '170px' }}>{info.label}</td>
                      <td style={{ width: '115px' }}>
                        <input
                          type="number"
                          min="0"
                          className="form-control"
                          value={info.baseFare}
                          onChange={(e) => {
                            setTariffDirty(true);
                            const v = Number(e.target.value || 0);
                            setTariffDraft((prev) => ({ ...prev, [typeKey]: { ...prev[typeKey], baseFare: v } }));
                          }}
                        />
                      </td>
                      <td style={{ width: '115px' }}>
                        <input
                          type="number"
                          min="0"
                          className="form-control"
                          value={info.ratePerKm}
                          onChange={(e) => {
                            setTariffDirty(true);
                            const v = Number(e.target.value || 0);
                            setTariffDraft((prev) => ({ ...prev, [typeKey]: { ...prev[typeKey], ratePerKm: v } }));
                          }}
                        />
                      </td>
                      <td style={{ minWidth: '340px' }}>
                        <EquipmentPillPicker
                          compact
                          value={info.defaultEquipment}
                          onToggle={(item) => {
                            setTariffDirty(true);
                            setTariffDraft((prev) => ({
                              ...prev,
                              [typeKey]: {
                                ...prev[typeKey],
                                defaultEquipment: toggleEquipCsv(prev[typeKey].defaultEquipment, item)
                              }
                            }));
                          }}
                        />
                        <input
                          className="form-control"
                          style={{ fontSize: '0.76rem' }}
                          value={info.defaultEquipment}
                          onChange={(e) => {
                            setTariffDirty(true);
                            const v = e.target.value;
                            setTariffDraft((prev) => ({ ...prev, [typeKey]: { ...prev[typeKey], defaultEquipment: v } }));
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.85rem' }}>
              <button type="submit" className="btn btn-admin" disabled={savingTariffs}>
                <Save size={15} /> {savingTariffs ? 'Saving Rates & Equipment...' : 'Save Type Rates & Equipment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {tab === 'drivers' && (
        <div className="grid-2">
          <form className="card" onSubmit={handleAddDriver}>
            <h3 className="card-title"><Plus size={18} color="#7c3aed" /> Add Driver</h3>
            <div className="form-group">
              <label className="form-label">Full Name</label>
              <input className="form-control" value={newDrv.fullName} onChange={(e) => setNewDrv({ ...newDrv, fullName: e.target.value })} required />
            </div>
            <div className="form-group">
              <label className="form-label">Phone</label>
              <input className="form-control" value={newDrv.phone} onChange={(e) => setNewDrv({ ...newDrv, phone: e.target.value })} required />
            </div>
            <div className="form-group">
              <label className="form-label">Email</label>
              <input className="form-control" type="email" value={newDrv.email} onChange={(e) => setNewDrv({ ...newDrv, email: e.target.value })} required />
            </div>
            <div className="form-group">
              <label className="form-label">License Number</label>
              <input className="form-control" value={newDrv.licenseNumber} onChange={(e) => setNewDrv({ ...newDrv, licenseNumber: e.target.value })} required />
            </div>
            <button type="submit" className="btn btn-admin" style={{ width: '100%' }}>Add Driver</button>
          </form>

          <div className="card table-scroll">
            <h3 className="card-title"><Users size={18} color="#7c3aed" /> Registered Drivers ({drivers.length})</h3>
            <table className="data-table">
              <thead>
                <tr><th>Name</th><th>Phone</th><th>License</th><th>Base Spot</th><th>Rating</th><th>Status</th></tr>
              </thead>
              <tbody>
                {[...drivers].reverse().map((d) => (
                  <tr key={d.id}>
                    <td style={{ fontWeight: 700 }}>
                      {d.fullName}{' '}
                      {(d.isNewRegistration || d.registeredAt) && (
                        <span className="badge badge-purple" style={{ fontSize: '0.62rem' }}>NEW</span>
                      )}
                    </td>
                    <td>{d.phone || '—'}</td>
                    <td>{d.licenseNumber}</td>
                    <td style={{ fontSize: '0.76rem' }}>
                      {d.registrationLat != null && d.registrationLng != null
                        ? `${d.registrationLat}, ${d.registrationLng}`
                        : `${d.experienceYears} yrs exp`}
                    </td>
                    <td>{d.rating} ★</td>
                    <td><span className={`badge ${d.status === 'ONLINE' ? 'badge-green' : d.status === 'ON_TRIP' ? 'badge-red' : 'badge-slate'}`}>{d.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'customers' && (
        <div className="card table-scroll">
          <h3 className="card-title"><Users size={18} color="#7c3aed" /> Customer Records ({customers.length})</h3>
          <table className="data-table">
            <thead>
              <tr><th>Name</th><th>Email</th><th>Phone</th><th>Blood Group</th><th>Emergency Contact</th></tr>
            </thead>
            <tbody>
              {[...customers].reverse().map((c) => (
                <tr key={c.id}>
                  <td style={{ fontWeight: 700 }}>{c.fullName}</td>
                  <td>{c.email}</td>
                  <td>{c.phone}</td>
                  <td>{c.bloodGroup || '—'}</td>
                  <td>{c.emergencyContactName ? `${c.emergencyContactName} (${c.emergencyContactPhone})` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'requests' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div className="card table-scroll">
            <h3 className="card-title"><Activity size={18} color="#7c3aed" /> Emergency Requests</h3>
            <table className="data-table">
              <thead>
                <tr><th>ID</th><th>Type</th><th>Severity</th><th>Customer</th><th>Patient</th><th>Ambulance</th><th>Hospital</th><th>Km / E-Bill</th><th>Status</th></tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id}>
                    <td>#{r.id}</td>
                    <td>{r.emergencyType}</td>
                    <td><span className={`badge ${r.severity === 'CRITICAL' ? 'badge-red' : 'badge-amber'}`}>{r.severity}</span></td>
                    <td>{r.customer?.fullName}</td>
                    <td>{r.patientName || r.customer?.fullName}</td>
                    <td>{r.ambulance?.vehicleNumber || '—'}</td>
                    <td>{r.hospital?.name || '—'}</td>
                    <td>
                      {r.ebill
                        ? `${Number(r.ebill.totalKmTravelled).toFixed(2)} km · ₹${r.ebill.totalAmount} (${r.ebill.paymentStatus})`
                        : r.estimatedDistanceKm != null
                        ? `${r.estimatedDistanceKm} km`
                        : '—'}
                    </td>
                    <td>
                      <span className="badge badge-purple">{r.status}</span>
                      {r.autoLoggedIn && (
                        <div style={{ marginTop: '3px' }}>
                          <span className="badge badge-blue" style={{ fontSize: '0.64rem' }}>AUTO-LOGIN</span>
                        </div>
                      )}
                      {r.status === 'REQUESTED' && r.standbyTargetDriverName && (
                        <div style={{ fontSize: '0.68rem', color: '#b45309', fontWeight: 600, marginTop: '2px' }}>
                          Standby: {r.standbyTargetDriverName}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card table-scroll">
            <h3 className="card-title"><BrainCircuit size={18} color="#7c3aed" /> XAI Dispatch Audit Logs</h3>
            <table className="data-table">
              <thead>
                <tr><th>Req #</th><th>Unit</th><th>Total Score</th><th>Avail / ETA / Equip</th><th>Explanation</th></tr>
              </thead>
              <tbody>
                {xaiLogs.map((l) => (
                  <tr key={l.id}>
                    <td>#{l.emergencyRequestId || l.emergencyRequest?.id}</td>
                    <td style={{ fontWeight: 700 }}>{l.selectedAmbulance?.vehicleNumber || l.selectedAmbulanceId}</td>
                    <td><span className="badge badge-purple">{Number(l.totalScore).toFixed(1)}</span></td>
                    <td style={{ fontSize: '0.78rem' }}>
                      {Number(l.availabilityScore).toFixed(0)} / {Number(l.etaScore).toFixed(0)} / {Number(l.equipmentScore).toFixed(0)}
                    </td>
                    <td style={{ fontSize: '0.82rem', maxWidth: '480px' }}>{l.explanationSummary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'accidents' && (
        <div className="card table-scroll">
          <h3 className="card-title"><AlertTriangle size={18} color="#7c3aed" /> Accident Incident Records</h3>
          <table className="data-table">
            <thead>
              <tr><th>ID</th><th>Location</th><th>Type</th><th>Casualties</th><th>Vehicles</th><th>Severity</th><th>Responder Notes</th></tr>
            </thead>
            <tbody>
              {accidents.map((acc) => (
                <tr key={acc.id}>
                  <td>#{acc.id}</td>
                  <td style={{ fontWeight: 600 }}>{acc.locationDescription}</td>
                  <td>{acc.accidentType}</td>
                  <td>{acc.casualtiesCount}</td>
                  <td>{acc.vehiclesInvolved}</td>
                  <td><span className="badge badge-red">{acc.severity}</span></td>
                  <td style={{ fontSize: '0.82rem' }}>{acc.responderNotes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'hospitals' && (
        <div className="grid-2">
          <form className="card" onSubmit={handleAddHospital}>
            <h3 className="card-title"><Plus size={18} color="#7c3aed" /> Add Hospital</h3>
            <div className="form-group">
              <label className="form-label">Hospital Name</label>
              <input className="form-control" value={newHosp.name} onChange={(e) => setNewHosp({ ...newHosp, name: e.target.value })} required />
            </div>
            <div className="form-group">
              <label className="form-label">Address</label>
              <input className="form-control" value={newHosp.address} onChange={(e) => setNewHosp({ ...newHosp, address: e.target.value })} required />
            </div>
            <div className="form-group">
              <label className="form-label">Phone</label>
              <input className="form-control" value={newHosp.phone} onChange={(e) => setNewHosp({ ...newHosp, phone: e.target.value })} required />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group">
                <label className="form-label">ER Beds</label>
                <input type="number" className="form-control" value={newHosp.availableErBeds} onChange={(e) => setNewHosp({ ...newHosp, availableErBeds: Number(e.target.value) })} />
              </div>
              <div className="form-group">
                <label className="form-label">ICU Beds</label>
                <input type="number" className="form-control" value={newHosp.availableIcuBeds} onChange={(e) => setNewHosp({ ...newHosp, availableIcuBeds: Number(e.target.value) })} />
              </div>
            </div>
            <button type="submit" className="btn btn-admin" style={{ width: '100%' }}>Add Hospital</button>
          </form>

          <div className="card table-scroll">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              <h3 className="card-title" style={{ margin: 0 }}>
                <HospitalIcon size={18} color="#7c3aed" /> Partner &amp; 5 km Auto-Detected Hospitals ({hospitals.length})
              </h3>
              <button
                type="button"
                className="btn btn-admin"
                style={{ fontSize: '0.76rem', padding: '0.38rem 0.75rem' }}
                onClick={handleScan5kmHospitals}
                disabled={scanningHospitals}
              >
                {scanningHospitals ? 'Scanning 5 km...' : 'Scan 5 km Hospitals Around Fleet'}
              </button>
            </div>
            {scanMessage && (
              <div style={{ background: '#ede9fe', color: '#5b21b6', padding: '0.5rem 0.7rem', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 700, marginBottom: '0.65rem' }}>
                {scanMessage}
              </div>
            )}
            <table className="data-table">
              <thead>
                <tr><th>Name</th><th>Address / Coords</th><th>Source</th><th>Trauma</th><th>ER / ICU Beds</th></tr>
              </thead>
              <tbody>
                {[...hospitals].reverse().map((h) => (
                  <tr key={h.id}>
                    <td style={{ fontWeight: 700 }}>{h.name}</td>
                    <td style={{ fontSize: '0.76rem' }}>
                      <div>{h.address}</div>
                      <div style={{ color: '#64748b' }}>{h.lat}, {h.lng}</div>
                    </td>
                    <td>
                      <span className={`badge ${h.source === 'AUTO_DETECTED_5KM' ? 'badge-green' : 'badge-slate'}`} style={{ fontSize: '0.66rem' }}>
                        {h.source === 'AUTO_DETECTED_5KM' ? '5 km Auto-Detected' : 'Seeded / Manual'}
                      </span>
                    </td>
                    <td><span className="badge badge-purple">{h.traumaLevel}</span></td>
                    <td>{h.availableErBeds} ER / {h.availableIcuBeds} ICU</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  User,
  HeartPulse,
  Ambulance,
  Shield,
  ArrowLeft,
  Save,
  CheckCircle2,
  Lock,
  Phone,
  Mail,
  Activity
} from 'lucide-react';
import { api } from '../services/api';

const PROFILE_STORE_KEY = 'resqroute_profiles_v1';

function loadStoredProfile(email) {
  try {
    const all = JSON.parse(localStorage.getItem(PROFILE_STORE_KEY) || '{}');
    return all[email || 'default'] || {};
  } catch (_) {
    return {};
  }
}

function saveStoredProfile(email, data) {
  try {
    const all = JSON.parse(localStorage.getItem(PROFILE_STORE_KEY) || '{}');
    all[email || 'default'] = data;
    localStorage.setItem(PROFILE_STORE_KEY, JSON.stringify(all));
  } catch (_) {}
}

export default function ProfilePage({ session, activeMode, onUpdateSession }) {
  const navigate = useNavigate();
  const mode = activeMode || session.role || 'CUSTOMER';

  const [profile, setProfile] = useState(() => {
    const saved = loadStoredProfile(session.email);
    return {
      fullName: session.name || '',
      email: session.email || '',
      phone: session.phone || '',
      // Customer specifications
      bloodGroup: saved.bloodGroup || 'O+',
      allergies: saved.allergies || '',
      emergencyContactName: saved.emergencyContactName || '',
      emergencyContactPhone: saved.emergencyContactPhone || '',
      // Driver specifications
      licenseNumber: saved.licenseNumber || '',
      experienceYears: saved.experienceYears ?? 2,
      // Admin specifications
      commandCenter: saved.commandCenter || 'Central Emergency Dispatch Command',
      clearanceLevel: saved.clearanceLevel || 'LEVEL_1_OPERATIONS_ADMIN'
    };
  });

  const [driverDash, setDriverDash] = useState(null);
  const [adminData, setAdminData] = useState(null);
  const [savedBanner, setSavedBanner] = useState(false);

  useEffect(() => {
    if (mode === 'DRIVER' && session.driverId) {
      api.getDriverDashboard(session.driverId).then((res) => {
        setDriverDash(res);
        if (res?.driver) {
          setProfile((prev) => ({
            ...prev,
            licenseNumber: prev.licenseNumber || res.driver.licenseNumber || '',
            experienceYears: res.driver.experienceYears ?? prev.experienceYears
          }));
        }
      });
    } else if (mode === 'ADMIN') {
      api.getAdminData().then(setAdminData);
    }
  }, [mode, session.driverId]);

  const handleSave = async (e) => {
    e.preventDefault();
    saveStoredProfile(profile.email, profile);
    const updatedRemote = await api.updateUserProfile(mode, session, profile).catch(() => null);
    if (onUpdateSession) {
      onUpdateSession({
        ...session,
        name: profile.fullName,
        phone: profile.phone,
        email: profile.email,
        customerId: mode === 'CUSTOMER' && updatedRemote?.id ? updatedRemote.id : session.customerId
      });
    }
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 3000);
  };

  const bannerClass =
    mode === 'CUSTOMER' ? 'banner-customer' : mode === 'DRIVER' ? 'banner-driver' : 'banner-admin';
  const btnClass =
    mode === 'CUSTOMER' ? 'btn-customer' : mode === 'DRIVER' ? 'btn-driver' : 'btn-admin';
  const accentColor =
    mode === 'CUSTOMER' ? '#2563eb' : mode === 'DRIVER' ? '#dc2626' : '#7c3aed';
  const backPath =
    mode === 'CUSTOMER' ? '/customer' : mode === 'DRIVER' ? '/driver' : '/admin';

  return (
    <div>
      <div className={`mode-banner ${bannerClass}`}>
        <div>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.9 }}>
            {mode} Mode — Account &amp; Mode Specifications
          </div>
          <h1 style={{ margin: '0.2rem 0 0', fontSize: '1.55rem', fontWeight: 800 }}>
            {profile.fullName || 'User'}&apos;s Profile
          </h1>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => navigate(backPath)}>
          <ArrowLeft size={16} /> Back to {mode.charAt(0) + mode.slice(1).toLowerCase()} Mode
        </button>
      </div>

      <div className="grid-2">
        <form className="card" onSubmit={handleSave} style={{ borderTop: `4px solid ${accentColor}` }}>
          <h2 className="card-title">
            <User size={18} color={accentColor} /> Account Information
          </h2>

          <div className="form-group">
            <label className="form-label">Full Name</label>
            <input
              className="form-control"
              value={profile.fullName}
              onChange={(e) => setProfile({ ...profile, fullName: e.target.value })}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">Email Address</label>
            <input
              type="email"
              className="form-control"
              value={profile.email}
              onChange={(e) => setProfile({ ...profile, email: e.target.value })}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">Phone Number</label>
            <input
              className="form-control"
              value={profile.phone}
              onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
              required
            />
          </div>

          {mode === 'CUSTOMER' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="form-group">
                  <label className="form-label">Blood Group</label>
                  <select
                    className="form-control"
                    value={profile.bloodGroup}
                    onChange={(e) => setProfile({ ...profile, bloodGroup: e.target.value })}
                  >
                    {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((bg) => (
                      <option key={bg} value={bg}>{bg}</option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Allergies / Conditions</label>
                  <input
                    className="form-control"
                    placeholder="None / specify"
                    value={profile.allergies}
                    onChange={(e) => setProfile({ ...profile, allergies: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div className="form-group">
                  <label className="form-label">Emergency Contact Name</label>
                  <input
                    className="form-control"
                    placeholder="Family / guardian name"
                    value={profile.emergencyContactName}
                    onChange={(e) => setProfile({ ...profile, emergencyContactName: e.target.value })}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Emergency Contact Phone</label>
                  <input
                    className="form-control"
                    placeholder="Emergency contact number"
                    value={profile.emergencyContactPhone}
                    onChange={(e) => setProfile({ ...profile, emergencyContactPhone: e.target.value })}
                  />
                </div>
              </div>
            </>
          )}

          {mode === 'DRIVER' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group">
                <label className="form-label">Driver License Number</label>
                <input
                  className="form-control"
                  value={profile.licenseNumber}
                  onChange={(e) => setProfile({ ...profile, licenseNumber: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Experience (Years)</label>
                <input
                  type="number"
                  min="0"
                  className="form-control"
                  value={profile.experienceYears}
                  onChange={(e) => setProfile({ ...profile, experienceYears: Number(e.target.value) })}
                />
              </div>
            </div>
          )}

          {mode === 'ADMIN' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group">
                <label className="form-label">Command Center</label>
                <input
                  className="form-control"
                  value={profile.commandCenter}
                  onChange={(e) => setProfile({ ...profile, commandCenter: e.target.value })}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Clearance Level</label>
                <input
                  className="form-control"
                  value={profile.clearanceLevel}
                  onChange={(e) => setProfile({ ...profile, clearanceLevel: e.target.value })}
                />
              </div>
            </div>
          )}

          {savedBanner && (
            <div style={{ background: '#dcfce7', color: '#166534', padding: '0.6rem 0.85rem', borderRadius: '8px', fontSize: '0.84rem', fontWeight: 700, marginBottom: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <CheckCircle2 size={16} /> Profile details saved.
            </div>
          )}

          <button type="submit" className={`btn ${btnClass}`} style={{ width: '100%' }}>
            <Save size={16} /> Save Profile Settings
          </button>
        </form>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div className="card">
            <h2 className="card-title">
              {mode === 'CUSTOMER' && <HeartPulse size={18} color="#2563eb" />}
              {mode === 'DRIVER' && <Ambulance size={18} color="#dc2626" />}
              {mode === 'ADMIN' && <Shield size={18} color="#7c3aed" />}
              {mode.charAt(0) + mode.slice(1).toLowerCase()} Mode Specifications
            </h2>

            <div style={{ fontSize: '0.88rem', lineHeight: 1.7 }}>
              <div><strong>Signed-In Role:</strong> <span className={`badge ${mode === 'CUSTOMER' ? 'badge-blue' : mode === 'DRIVER' ? 'badge-red' : 'badge-purple'}`}>{session.role}</span></div>
              <div><strong>Theme Identity:</strong> {mode === 'CUSTOMER' ? 'Blue (#2563EB)' : mode === 'DRIVER' ? 'Red (#DC2626)' : 'Purple (#7C3AED)'}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <Mail size={14} color="#64748b" /> {profile.email || 'Not set'}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <Phone size={14} color="#64748b" /> {profile.phone || 'Not set'}
              </div>
            </div>

            {mode === 'CUSTOMER' && (
              <div style={{ marginTop: '0.9rem', paddingTop: '0.9rem', borderTop: '1px solid #e2e8f0', fontSize: '0.86rem', lineHeight: 1.65 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#1d4ed8', fontWeight: 700, marginBottom: '0.4rem' }}>
                  <Lock size={14} /> Mode Access: Customer Only (Switch Disabled)
                </div>
                <div>• Can book an ambulance for self or another patient</div>
                <div>• Can share live GPS coordinates &amp; track ambulance + ETA on map after booking</div>
                <div>• <strong>Blood Group:</strong> {profile.bloodGroup} | <strong>Emergency Contact:</strong> {profile.emergencyContactName || 'Not set'}</div>
              </div>
            )}

            {mode === 'DRIVER' && (
              <div style={{ marginTop: '0.9rem', paddingTop: '0.9rem', borderTop: '1px solid #e2e8f0', fontSize: '0.86rem', lineHeight: 1.65 }}>
                <div style={{ color: '#b91c1c', fontWeight: 700, marginBottom: '0.4rem' }}>
                  Mode Access: Driver Mode ↔ Customer Mode (via Circular Push Button)
                </div>
                <div>• <strong>Status:</strong> {driverDash?.driver?.status || 'ONLINE'} · <strong>Rating:</strong> {driverDash?.driver?.rating || '4.9'} ★</div>
                {driverDash?.ambulance ? (
                  <>
                    <div>• <strong>Assigned Unit:</strong> {driverDash.ambulance.vehicleNumber} ({driverDash.ambulance.ambulanceType})</div>
                    <div>• <strong>Fuel Level:</strong> {driverDash.ambulance.fuelLevel}%</div>
                    <div>• <strong>Equipment:</strong> {driverDash.ambulance.equipmentList}</div>
                  </>
                ) : (
                  <div>• No ambulance unit currently linked</div>
                )}
              </div>
            )}

            {mode === 'ADMIN' && (
              <div style={{ marginTop: '0.9rem', paddingTop: '0.9rem', borderTop: '1px solid #e2e8f0', fontSize: '0.86rem', lineHeight: 1.65 }}>
                <div style={{ color: '#6d28d9', fontWeight: 700, marginBottom: '0.4rem' }}>
                  Mode Access: Full Multi-Mode Control (Admin ↔ Driver ↔ Customer)
                </div>
                <div>• <strong>Command Center:</strong> {profile.commandCenter}</div>
                <div>• <strong>XAI Engine Weights:</strong> ETA 40% · Availability 30% · Equipment 30%</div>
                {adminData?.overview && (
                  <div style={{ marginTop: '0.4rem', display: 'flex', alignItems: 'center', gap: '0.4rem', fontWeight: 600 }}>
                    <Activity size={15} color="#7c3aed" />
                    Fleet: {adminData.overview.availableAmbulances}/{adminData.overview.totalAmbulances} Available ·
                    Bookings: {adminData.overview.totalBookings} · Active: {adminData.overview.activeEmergencies}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

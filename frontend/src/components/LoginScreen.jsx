import React, { useState, useEffect, useCallback, useRef } from 'react';
import { HeartPulse, Ambulance, Shield, LogIn, Lock, Clock, Pause, Play, MapPin } from 'lucide-react';
import { api } from '../services/api';
import { detectLiveLocation } from '../utils/locationHelper';

const LAST_DRIVER_KEY = 'resqroute_last_driver_v1';
const DRIVER_AUTO_LOGIN_SECONDS = 90; // 1.5 minutes (1-2 min window)

function loadPastLocalDriver() {
  try {
    const raw = localStorage.getItem(LAST_DRIVER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function savePastLocalDriver(data) {
  try {
    localStorage.setItem(LAST_DRIVER_KEY, JSON.stringify({ ...data, savedAt: new Date().toISOString() }));
  } catch (_) {}
}

function getInitialRoleFromPath() {
  if (typeof window === 'undefined') return 'CUSTOMER';
  const p = window.location.pathname.toLowerCase();
  if (p.startsWith('/driver')) return 'DRIVER';
  if (p.startsWith('/admin')) return 'ADMIN';
  return 'CUSTOMER';
}

export default function LoginScreen({ onLogin }) {
  const [role, setRole] = useState(getInitialRoleFromPath);
  const [authMode, setAuthMode] = useState('SIGNIN');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [licenseNumber, setLicenseNumber] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [driverLat, setDriverLat] = useState(null);
  const [driverLng, setDriverLng] = useState(null);
  const [driverLocLabel, setDriverLocLabel] = useState('');
  const [detectingLoc, setDetectingLoc] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [pastDrivers, setPastDrivers] = useState([]);
  const [selectedPastEmail, setSelectedPastEmail] = useState('');
  const [countdownSec, setCountdownSec] = useState(DRIVER_AUTO_LOGIN_SECONDS);
  const [autoLoginPaused, setAutoLoginPaused] = useState(false);
  const autoTriggeredRef = useRef(false);

  const detectDriverLocation = useCallback(async () => {
    setDetectingLoc(true);
    try {
      const loc = await detectLiveLocation({ allowIpFallback: true });
      if (loc) {
        setDriverLat(loc.lat);
        setDriverLng(loc.lng);
        setDriverLocLabel(loc.fallbackLabel || loc.sourceLabel);
        return;
      }
      setDriverLat((v) => v ?? 12.9716);
      setDriverLng((v) => v ?? 77.5946);
      setDriverLocLabel((l) => l || 'Default City Coordinates');
    } catch (_) {
      setDriverLat((v) => v ?? 12.9716);
      setDriverLng((v) => v ?? 77.5946);
      setDriverLocLabel((l) => l || 'Default City Coordinates');
    } finally {
      setDetectingLoc(false);
    }
  }, []);

  useEffect(() => {
    if (role === 'DRIVER' && driverLat == null) {
      detectDriverLocation();
    }
  }, [role, driverLat, detectDriverLocation]);

  useEffect(() => {
    let cancelled = false;
    api.getDrivers().then((serverDrivers) => {
      if (cancelled) return;
      const localPast = loadPastLocalDriver();
      const merged = [];
      const seen = new Set();

      if (localPast && localPast.email) {
        seen.add(localPast.email.toLowerCase());
        merged.push({
          id: localPast.driverId || null,
          fullName: localPast.name,
          phone: localPast.phone || '',
          email: localPast.email,
          licenseNumber: localPast.licenseNumber || '',
          fromLocalHistory: true
        });
      }

      (serverDrivers || []).forEach((d) => {
        const em = String(d.email || '').toLowerCase();
        if (em && !seen.has(em)) {
          seen.add(em);
          merged.push(d);
        }
      });

      setPastDrivers(merged);
      if (merged.length > 0 && !selectedPastEmail) {
        setSelectedPastEmail(merged[0].email);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const targetPastDriver =
    pastDrivers.find((d) => String(d.email).toLowerCase() === String(selectedPastEmail).toLowerCase()) ||
    pastDrivers[0] ||
    null;

  const performAutoLoginWithPastDriver = useCallback(async () => {
    if (!targetPastDriver || autoTriggeredRef.current) return;
    autoTriggeredRef.current = true;
    setSubmitting(true);
    try {
      const drv = await api.resolveDriverLogin({
        name: targetPastDriver.fullName || targetPastDriver.email.split('@')[0],
        phone: targetPastDriver.phone || '',
        email: targetPastDriver.email,
        licenseNumber: targetPastDriver.licenseNumber || '',
        lat: driverLat,
        lng: driverLng
      });
      const resolvedName = drv.fullName || targetPastDriver.fullName;
      const resolvedPhone = drv.phone || targetPastDriver.phone || '';
      savePastLocalDriver({
        driverId: drv.id,
        name: resolvedName,
        phone: resolvedPhone,
        email: drv.email || targetPastDriver.email,
        licenseNumber: drv.licenseNumber || targetPastDriver.licenseNumber || ''
      });
      onLogin({
        role: 'DRIVER',
        name: resolvedName,
        phone: resolvedPhone,
        email: drv.email || targetPastDriver.email,
        driverId: drv.id,
        autoLoggedInFromHistory: true
      });
    } catch (_) {
      autoTriggeredRef.current = false;
      setSubmitting(false);
    }
  }, [targetPastDriver, driverLat, driverLng, onLogin]);

  useEffect(() => {
    if (role !== 'DRIVER') {
      setCountdownSec(DRIVER_AUTO_LOGIN_SECONDS);
      autoTriggeredRef.current = false;
      return undefined;
    }
    if (!targetPastDriver || autoLoginPaused || submitting) return undefined;

    const timer = setInterval(() => {
      setCountdownSec((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          performAutoLoginWithPastDriver();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [role, targetPastDriver, autoLoginPaused, submitting, performAutoLoginWithPastDriver]);

  const handleSelectRole = (nextRole) => {
    setRole(nextRole);
    if (nextRole === 'DRIVER') {
      setCountdownSec(DRIVER_AUTO_LOGIN_SECONDS);
      setAutoLoginPaused(false);
      autoTriggeredRef.current = false;
    }
  };

  const pauseCountdownOnManualInput = () => {
    if (role === 'DRIVER' && !autoLoginPaused) {
      setAutoLoginPaused(true);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      let driverId = null;
      let customerId = null;
      let resolvedName = name.trim();
      let resolvedPhone = phone.trim();
      const emailClean = email.trim();

      if (role === 'CUSTOMER') {
        const cust = await api.resolveCustomerLogin({
          name: resolvedName,
          phone: resolvedPhone,
          email: emailClean
        }).catch(() => null);
        if (cust?.id) {
          customerId = cust.id;
          resolvedName = cust.fullName || resolvedName;
          resolvedPhone = cust.phone || resolvedPhone;
        }
      } else if (role === 'DRIVER') {
        const drv = await api.resolveDriverLogin({
          name: resolvedName || emailClean.split('@')[0],
          phone: resolvedPhone,
          email: emailClean,
          licenseNumber: licenseNumber.trim(),
          lat: driverLat,
          lng: driverLng
        });
        driverId = drv.id;
        resolvedName = drv.fullName || resolvedName;
        resolvedPhone = drv.phone || resolvedPhone;
        savePastLocalDriver({
          driverId,
          name: resolvedName,
          phone: resolvedPhone,
          email: emailClean,
          licenseNumber: drv.licenseNumber || licenseNumber.trim()
        });
      }

      onLogin({
        role,
        name: resolvedName || emailClean.split('@')[0],
        phone: resolvedPhone,
        email: emailClean,
        driverId,
        customerId
      });
    } finally {
      setSubmitting(false);
    }
  };

  const btnClass =
    role === 'CUSTOMER' ? 'btn-customer' : role === 'DRIVER' ? 'btn-driver' : 'btn-admin';

  const modeColor =
    role === 'CUSTOMER' ? '#1d4ed8' : role === 'DRIVER' ? '#b91c1c' : '#6d28d9';

  return (
    <div className={`login-page login-${role}`}>
      <div className="login-shell">
        <div className="login-hero">
          <div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
                background: 'rgba(255,255,255,0.16)',
                padding: '0.4rem 0.85rem',
                borderRadius: '999px',
                fontSize: '0.78rem',
                fontWeight: 700,
                marginBottom: '1.25rem'
              }}
            >
              <Ambulance size={16} /> ResQRoute · {role.charAt(0) + role.slice(1).toLowerCase()} Portal
            </div>
            <h1 style={{ fontSize: '2.1rem', fontWeight: 900, margin: '0 0 0.65rem', lineHeight: 1.15 }}>
              Every Second Matters.
              <br />
              Every Life Counts.
            </h1>
            <p style={{ color: 'rgba(255,255,255,0.9)', fontSize: '0.92rem', lineHeight: 1.6 }}>
              AI-powered ambulance dispatch, live GPS map tracking, and Explainable AI (XAI) routing across three specialized interfaces.
            </p>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', fontSize: '0.82rem', color: 'rgba(255,255,255,0.92)', marginTop: '1.5rem' }}>
            <div>• <strong>Customer Mode (Blue):</strong> Book ambulance, live map &amp; ETA (locked to Customer Mode).</div>
            <div>• <strong>Driver Mode (Red):</strong> View spot, distance &amp; predicted route; push-switch to Customer Mode if needed.</div>
            <div>• <strong>Admin Mode (Purple):</strong> Full fleet, driver, customer, accident &amp; booking management.</div>
          </div>
        </div>

        <form className="login-form-pane" onSubmit={handleSubmit}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
            <h2 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800, color: modeColor }}>
              {authMode === 'SIGNUP' ? 'Create Account' : 'Login to ResQRoute'}
            </h2>
            <div style={{ display: 'inline-flex', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '999px', padding: '2px' }}>
              <button
                type="button"
                onClick={() => setAuthMode('SIGNIN')}
                style={{
                  border: 'none',
                  borderRadius: '999px',
                  padding: '0.3rem 0.7rem',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: authMode === 'SIGNIN' ? modeColor : 'transparent',
                  color: authMode === 'SIGNIN' ? '#fff' : '#475569'
                }}
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('SIGNUP')}
                style={{
                  border: 'none',
                  borderRadius: '999px',
                  padding: '0.3rem 0.7rem',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: authMode === 'SIGNUP' ? modeColor : 'transparent',
                  color: authMode === 'SIGNUP' ? '#fff' : '#475569'
                }}
              >
                Sign Up
              </button>
            </div>
          </div>
          <p style={{ margin: '0 0 1.15rem', fontSize: '0.84rem', color: '#475569' }}>
            Select your mode and enter your credentials
          </p>

          <div className="role-selector-grid">
            <button
              type="button"
              className={`role-tile ${role === 'CUSTOMER' ? 'selected-CUSTOMER' : ''}`}
              onClick={() => handleSelectRole('CUSTOMER')}
            >
              <HeartPulse size={20} />
              Customer
            </button>
            <button
              type="button"
              className={`role-tile ${role === 'DRIVER' ? 'selected-DRIVER' : ''}`}
              onClick={() => handleSelectRole('DRIVER')}
            >
              <Ambulance size={20} />
              Driver
            </button>
            <button
              type="button"
              className={`role-tile ${role === 'ADMIN' ? 'selected-ADMIN' : ''}`}
              onClick={() => handleSelectRole('ADMIN')}
            >
              <Shield size={20} />
              Admin
            </button>
          </div>

          {(authMode === 'SIGNUP' || role === 'CUSTOMER' || role === 'DRIVER') && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div className="form-group">
                <label className="form-label">Full Name</label>
                <input
                  className="form-control"
                  placeholder={authMode === 'SIGNIN' ? 'Optional (auto-loads saved name)' : 'Enter your full name'}
                  value={name}
                  onChange={(e) => {
                    pauseCountdownOnManualInput();
                    setName(e.target.value);
                  }}
                  required={authMode === 'SIGNUP'}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Phone Number</label>
                <input
                  className="form-control"
                  placeholder={authMode === 'SIGNIN' ? 'Optional (auto-loads saved phone)' : 'Enter phone number'}
                  value={phone}
                  onChange={(e) => {
                    pauseCountdownOnManualInput();
                    setPhone(e.target.value);
                  }}
                  required={authMode === 'SIGNUP'}
                />
              </div>
            </div>
          )}

          {role === 'DRIVER' && authMode === 'SIGNUP' && (
            <div className="form-group">
              <label className="form-label">Driver License Number</label>
              <input
                className="form-control"
                placeholder="Enter license number"
                value={licenseNumber}
                onChange={(e) => {
                  pauseCountdownOnManualInput();
                  setLicenseNumber(e.target.value);
                }}
                required
              />
            </div>
          )}

          {role === 'DRIVER' && (
            <div style={{ background: '#ffffff', border: '1px solid #fecaca', borderRadius: '10px', padding: '0.65rem 0.75rem', marginBottom: '0.85rem', fontSize: '0.78rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.4rem' }}>
                <span style={{ fontWeight: 700, color: '#991b1b', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                  <MapPin size={14} /> Driver Base Location (5 km Hospital Auto-Scan)
                </span>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ fontSize: '0.72rem', padding: '0.25rem 0.55rem' }}
                  onClick={detectDriverLocation}
                  disabled={detectingLoc}
                >
                  {detectingLoc ? 'Detecting...' : 'Detect Location'}
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <input
                  type="number"
                  step="0.00001"
                  className="form-control"
                  style={{ fontSize: '0.78rem', padding: '0.35rem 0.5rem' }}
                  placeholder="Latitude"
                  value={driverLat ?? ''}
                  onChange={(e) => setDriverLat(Number(e.target.value))}
                />
                <input
                  type="number"
                  step="0.00001"
                  className="form-control"
                  style={{ fontSize: '0.78rem', padding: '0.35rem 0.5rem' }}
                  placeholder="Longitude"
                  value={driverLng ?? ''}
                  onChange={(e) => setDriverLng(Number(e.target.value))}
                />
              </div>
              {driverLocLabel && (
                <div style={{ color: '#475569', marginTop: '0.3rem', fontSize: '0.72rem' }}>
                  {driverLocLabel} — registering automatically adds hospitals within 5 km to Admin &amp; Database.
                </div>
              )}
            </div>
          )}

          <div className="form-group">
            <label className="form-label">Email Address</label>
            <input
              type="email"
              className="form-control"
              placeholder="Enter email address"
              value={email}
              onChange={(e) => {
                pauseCountdownOnManualInput();
                setEmail(e.target.value);
              }}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">Password</label>
            <input
              type="password"
              className="form-control"
              placeholder="Enter password"
              value={password}
              onChange={(e) => {
                pauseCountdownOnManualInput();
                setPassword(e.target.value);
              }}
              required
            />
          </div>

          {role === 'CUSTOMER' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: '0.78rem', color: '#1d4ed8', background: '#dbeafe', padding: '0.55rem 0.75rem', borderRadius: '8px', marginBottom: '1rem' }}>
              <Lock size={14} /> Customer accounts stay strictly in Customer Mode and cannot switch to Driver or Admin modes.
            </div>
          )}

          {role === 'DRIVER' && targetPastDriver && (() => {
            const mm = String(Math.floor(countdownSec / 60)).padStart(2, '0');
            const ss = String(countdownSec % 60).padStart(2, '0');
            return (
              <div style={{ background: '#fff1f2', border: '1.5px solid #f43f5e', color: '#881337', padding: '0.75rem 0.85rem', borderRadius: '11px', marginBottom: '0.9rem', fontSize: '0.8rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.35rem' }}>
                  <span style={{ fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '0.35rem', color: '#9f1239' }}>
                    <Clock size={15} /> Missed-Login Auto-Login Countdown
                  </span>
                  <span className="badge badge-red" style={{ fontSize: '0.8rem', fontWeight: 800 }}>
                    {autoLoginPaused ? `PAUSED (${mm}:${ss})` : `${mm}:${ss}`}
                  </span>
                </div>
                <div style={{ marginBottom: '0.45rem', lineHeight: 1.45 }}>
                  If you do not log in manually, ResQRoute will automatically sign in using past driver data for{' '}
                  <strong>{targetPastDriver.fullName}</strong> ({targetPastDriver.email}).
                </div>

                {pastDrivers.length > 1 && (
                  <div style={{ marginBottom: '0.5rem' }}>
                    <select
                      className="form-control"
                      style={{ fontSize: '0.78rem', padding: '0.38rem 0.55rem' }}
                      value={targetPastDriver.email}
                      onChange={(e) => {
                        setSelectedPastEmail(e.target.value);
                        setCountdownSec(DRIVER_AUTO_LOGIN_SECONDS);
                        setAutoLoginPaused(false);
                      }}
                    >
                      {pastDrivers.map((d) => (
                        <option key={d.email} value={d.email}>
                          {d.fullName} ({d.email}){d.fromLocalHistory ? ' · Last Login' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: '0.74rem', padding: '0.3rem 0.6rem' }}
                    onClick={() => setAutoLoginPaused((p) => !p)}
                  >
                    {autoLoginPaused ? <><Play size={12} /> Resume Countdown</> : <><Pause size={12} /> Pause</>}
                  </button>
                  <button
                    type="button"
                    className="btn btn-driver"
                    style={{ fontSize: '0.74rem', padding: '0.3rem 0.65rem' }}
                    onClick={performAutoLoginWithPastDriver}
                    disabled={submitting}
                  >
                    Auto-Login Now as {targetPastDriver.fullName.split(' ')[0]}
                  </button>
                </div>
              </div>
            );
          })()}

          {role === 'DRIVER' && (
            <div style={{ fontSize: '0.78rem', color: '#b91c1c', background: '#fee2e2', padding: '0.55rem 0.75rem', borderRadius: '8px', marginBottom: '1rem' }}>
              Driver accounts can view emergency spots, distance &amp; predicted routes, and use the circular push button to switch to Customer Mode if needed.
            </div>
          )}

          {role === 'ADMIN' && (
            <div style={{ fontSize: '0.78rem', color: '#6d28d9', background: '#ede9fe', padding: '0.55rem 0.75rem', borderRadius: '8px', marginBottom: '1rem' }}>
              Admin accounts manage ambulances, drivers, customers, accidents, hospitals, and can switch across all modes.
            </div>
          )}

          <button type="submit" className={`btn ${btnClass}`} style={{ width: '100%', padding: '0.75rem' }} disabled={submitting}>
            <LogIn size={17} /> {submitting ? 'Signing in...' : `${authMode === 'SIGNUP' ? 'Sign Up' : 'Login'} to ${role.charAt(0) + role.slice(1).toLowerCase()} Mode`}
          </button>
        </form>
      </div>
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { Shield, Ambulance, HeartPulse, Cpu, LogOut, RefreshCw, Lock, User } from 'lucide-react';
import LoadingSplash from './components/LoadingSplash';
import LoginScreen from './components/LoginScreen';
import CustomerMode from './components/CustomerMode';
import DriverMode from './components/DriverMode';
import AdminMode from './components/AdminMode';
import ProfilePage from './components/ProfilePage';
import { api, getBackendKind, getSimulationMode, setSimulationMode, subscribeModeChange } from './services/api';

const SESSION_KEY = 'resqroute_session_v1';
const TAB_ID_KEY = 'resqroute_tab_id_v1';

function getTabId() {
  let id = sessionStorage.getItem(TAB_ID_KEY);
  if (!id) {
    id = `tab-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem(TAB_ID_KEY, id);
  }
  return id;
}

const MODE_META = {
  CUSTOMER: {
    path: '/customer',
    label: 'Customer Mode',
    themeClass: 'theme-customer',
    barClass: 'bar-customer',
    pushClass: 'push-customer',
    Icon: HeartPulse
  },
  DRIVER: {
    path: '/driver',
    label: 'Driver Mode',
    themeClass: 'theme-driver',
    barClass: 'bar-driver',
    pushClass: 'push-driver',
    Icon: Ambulance
  },
  ADMIN: {
    path: '/admin',
    label: 'Admin Mode',
    themeClass: 'theme-admin',
    barClass: 'bar-admin',
    pushClass: 'push-admin',
    Icon: Shield
  }
};

function getAllowedModes(role) {
  if (role === 'ADMIN') return ['ADMIN', 'DRIVER', 'CUSTOMER'];
  if (role === 'DRIVER') return ['DRIVER', 'CUSTOMER'];
  return ['CUSTOMER'];
}

function AuthenticatedShell({ session, onLogout, onUpdateSession }) {
  const [simMode, setSimMode] = useState(getSimulationMode());
  const [backendMode, setBackendMode] = useState(getBackendKind());
  const [lastMode, setLastMode] = useState(session.role || 'CUSTOMER');
  const navigate = useNavigate();
  const location = useLocation();

  const allowedModes = getAllowedModes(session.role);

  const currentMode = location.pathname.startsWith('/profile')
    ? lastMode
    : location.pathname.startsWith('/admin') && allowedModes.includes('ADMIN')
    ? 'ADMIN'
    : location.pathname.startsWith('/driver') && allowedModes.includes('DRIVER')
    ? 'DRIVER'
    : 'CUSTOMER';

  useEffect(() => {
    if (!location.pathname.startsWith('/profile')) {
      setLastMode(currentMode);
    }
  }, [location.pathname, currentMode]);

  const meta = MODE_META[currentMode];
  const canSwitchModes = allowedModes.length > 1;
  const nextMode = canSwitchModes
    ? allowedModes[(allowedModes.indexOf(currentMode) + 1) % allowedModes.length]
    : null;
  const nextMeta = nextMode ? MODE_META[nextMode] : null;

  useEffect(() => {
    api.checkBackend();
    return subscribeModeChange((sim, kind) => {
      setSimMode(sim);
      if (kind) setBackendMode(kind);
    });
  }, []);

  // Idea C: Active Driver Heartbeat across browser tabs/sessions
  useEffect(() => {
    if (session?.role !== 'DRIVER' || !session?.driverId) return undefined;
    const tabId = getTabId();
    api.registerDriverSession(session.driverId, tabId);
    const timer = setInterval(() => {
      api.heartbeatDriver(session.driverId, tabId);
    }, 3500);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        api.heartbeatDriver(session.driverId, tabId);
      }
    };
    const handleUnload = () => {
      api.unregisterDriverHeartbeat(session.driverId, tabId);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [session?.role, session?.driverId]);

  const handlePushSwitch = () => {
    if (!nextMeta) return;
    navigate(nextMeta.path);
  };

  return (
    <div className={`app-shell ${meta.themeClass}`}>
      <header className={`top-bar ${meta.barClass}`}>
        <div className="brand-group">
          <div className="brand-logo">R</div>
          <div>
            <div className="brand-title">ResQRoute · {meta.label}</div>
            <div className="brand-tagline">
              Signed in as {session.name} ({session.role}) · Every Second Matters.
            </div>
          </div>
        </div>

        <div className="header-actions">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <button
              type="button"
              disabled={!canSwitchModes}
              className={`push-circle-btn ${canSwitchModes && nextMeta ? nextMeta.pushClass : 'push-disabled'}`}
              onClick={handlePushSwitch}
              title={
                canSwitchModes && nextMeta
                  ? `Push to switch to ${nextMeta.label}`
                  : 'Mode switching is disabled for Customer accounts'
              }
              aria-label={
                canSwitchModes && nextMeta ? `Switch to ${nextMeta.label}` : 'Mode switching disabled'
              }
            >
              {canSwitchModes && nextMeta ? <nextMeta.Icon size={20} /> : <Lock size={18} />}
            </button>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, opacity: canSwitchModes ? 1 : 0.8 }}>
              {canSwitchModes && nextMeta ? `Push → ${nextMeta.label}` : 'Switch Locked'}
            </span>
          </div>

          <button
            type="button"
            className="status-chip"
            title="Click to re-check Spring Boot / Cross-Browser Live Server or toggle Local Simulation Mode"
            onClick={() => {
              if (simMode) {
                setSimulationMode(false);
                api.checkBackend(true);
              } else {
                setSimulationMode(true);
              }
            }}
          >
            <Cpu size={14} color={simMode ? '#fde047' : '#86efac'} />
            {simMode
              ? 'Local Simulation Mode'
              : backendMode === 'SHARED_LIVE'
              ? 'Cross-Browser Live Sync'
              : 'Spring Boot Live API'}
          </button>

          <button
            type="button"
            className="status-chip"
            onClick={() => navigate('/profile')}
            title="View and edit your mode profile"
          >
            <User size={14} /> Profile
          </button>

          <button type="button" className="status-chip" onClick={onLogout}>
            <LogOut size={14} /> Logout
          </button>
        </div>
      </header>

      <main className="page-container">
        <Routes>
          <Route path="/customer" element={<CustomerMode session={session} />} />
          <Route
            path="/driver"
            element={
              allowedModes.includes('DRIVER') ? (
                <DriverMode session={session} />
              ) : (
                <Navigate to="/customer" replace />
              )
            }
          />
          <Route
            path="/admin"
            element={
              allowedModes.includes('ADMIN') ? (
                <AdminMode />
              ) : (
                <Navigate to={MODE_META[session.role]?.path || '/customer'} replace />
              )
            }
          />
          <Route
            path="/profile"
            element={
              <ProfilePage
                session={session}
                activeMode={currentMode}
                onUpdateSession={onUpdateSession}
              />
            }
          />
          <Route path="*" element={<Navigate to={MODE_META[session.role]?.path || '/customer'} replace />} />
        </Routes>
      </main>

      <div className="floating-push-dock">
        <button
          type="button"
          disabled={!canSwitchModes}
          className={`floating-push-circle ${canSwitchModes && nextMeta ? nextMeta.pushClass : 'push-disabled'}`}
          onClick={handlePushSwitch}
          title={
            canSwitchModes && nextMeta
              ? `Push to switch to ${nextMeta.label}`
              : 'Mode switching is disabled for Customer accounts'
          }
          aria-label={
            canSwitchModes && nextMeta ? `Push to switch to ${nextMeta.label}` : 'Mode switching disabled'
          }
        >
          {canSwitchModes && nextMeta ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
              <nextMeta.Icon size={24} />
              <RefreshCw size={11} />
            </div>
          ) : (
            <Lock size={22} />
          )}
        </button>
        <span className="floating-push-label">
          {canSwitchModes && nextMeta ? `Switch to ${nextMeta.label}` : 'Mode Switch Disabled'}
        </span>
      </div>
    </div>
  );
}

function AppInner() {
  const params = new URLSearchParams(window.location.search);
  const isQuickCustomer = params.get('quickCustomer') === '1';

  const [showSplash, setShowSplash] = useState(!isQuickCustomer);
  const navigate = useNavigate();
  const [session, setSession] = useState(() => {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (raw) return JSON.parse(raw);
      if (isQuickCustomer) {
        const quickSession = {
          role: 'CUSTOMER',
          name: params.get('by') || 'Customer',
          phone: params.get('phone') || '',
          email: ''
        };
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(quickSession));
        return quickSession;
      }
      return null;
    } catch (_) {
      return null;
    }
  });

  const handleLogin = (newSession) => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(newSession));
    setSession(newSession);
    navigate(MODE_META[newSession.role]?.path || '/customer', { replace: true });
  };

  const handleLogout = async () => {
    if (session?.role === 'DRIVER' && session?.driverId) {
      await api.unregisterDriverHeartbeat(session.driverId, getTabId());
    }
    sessionStorage.removeItem(SESSION_KEY);
    setSession(null);
    navigate('/', { replace: true });
  };

  const handleUpdateSession = (updated) => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(updated));
    setSession(updated);
  };

  if (showSplash) {
    return <LoadingSplash onDone={() => setShowSplash(false)} />;
  }

  if (!session) {
    return <LoginScreen onLogin={handleLogin} />;
  }

  return (
    <AuthenticatedShell
      session={session}
      onLogout={handleLogout}
      onUpdateSession={handleUpdateSession}
    />
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppInner />
    </BrowserRouter>
  );
}

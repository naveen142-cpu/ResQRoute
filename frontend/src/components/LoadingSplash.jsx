import React, { useEffect } from 'react';
import { Ambulance, HeartPulse } from 'lucide-react';

export default function LoadingSplash({ onDone }) {
  useEffect(() => {
    const timer = setTimeout(() => {
      onDone();
    }, 2000);
    return () => clearTimeout(timer);
  }, [onDone]);

  return (
    <div className="splash-screen" onClick={onDone} title="Tap to continue">
      <div className="splash-pulse-wrap">
        <div className="splash-ring" />
        <div className="splash-ring delay" />
        <div className="splash-emblem">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
            <Ambulance size={36} strokeWidth={2.3} />
            <HeartPulse size={16} color="#dc2626" />
          </div>
        </div>
      </div>

      <h1 className="splash-brand">ResQRoute</h1>
      <p className="splash-tagline">Every Second Matters. Every Life Counts.</p>

      <div className="splash-loader-track">
        <div className="splash-loader-bar" />
      </div>

      <div style={{ marginTop: '1.1rem', fontSize: '0.78rem', color: 'rgba(255,255,255,0.8)', fontWeight: 500 }}>
        Connecting AI Dispatch, Live Maps & Emergency Fleet...
      </div>
    </div>
  );
}

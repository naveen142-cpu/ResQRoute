import React from 'react';
import { BrainCircuit, CheckCircle2, AlertTriangle } from 'lucide-react';

function ScoreBar({ label, weight, score, color }) {
  return (
    <div style={{ marginBottom: '0.65rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', marginBottom: '0.25rem' }}>
        <span style={{ fontWeight: 600 }}>
          {label} <span style={{ color: '#64748b', fontWeight: 500 }}>({weight})</span>
        </span>
        <span style={{ fontWeight: 700 }}>{Number(score).toFixed(1)} / 100</span>
      </div>
      <div className="xai-bar-track">
        <div className="xai-bar-fill" style={{ width: `${Math.min(100, Math.max(0, score))}%`, background: color }} />
      </div>
    </div>
  );
}

export default function XaiPanel({ xaiLog, candidates = [], accentColor = '#2563eb' }) {
  if (!xaiLog) return null;

  const matched = String(xaiLog.matchedEquipment || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const missing = String(xaiLog.missingEquipment || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <div className="card" style={{ borderLeft: `4px solid ${accentColor}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <h3 className="card-title" style={{ margin: 0 }}>
          <BrainCircuit size={18} color={accentColor} />
          Explainable AI (XAI) Dispatch Rationale
        </h3>
        <span className="badge badge-purple" style={{ fontSize: '0.8rem' }}>
          Confidence: {Number(xaiLog.totalScore).toFixed(1)} / 100
        </span>
      </div>

      {xaiLog.mlModel && (
        <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#475569', marginBottom: '0.55rem' }}>
          Model: <span className="badge badge-blue">{xaiLog.mlModel}</span>
        </div>
      )}

      <p style={{ fontSize: '0.88rem', lineHeight: 1.5, color: '#1e293b', background: '#f8fafc', padding: '0.75rem', borderRadius: '10px', marginTop: 0 }}>
        {xaiLog.explanationSummary}
      </p>

      <ScoreBar label="Estimated Travel Time (ETA)" weight="40% weight" score={xaiLog.etaScore} color="#2563eb" />
      <ScoreBar label="Equipment Suitability" weight="30% weight" score={xaiLog.equipmentScore} color="#7c3aed" />
      <ScoreBar label="Availability & Readiness" weight="30% weight" score={xaiLog.availabilityScore} color="#059669" />

      {xaiLog.shapContributions && (
        <div style={{ marginTop: '0.75rem', padding: '0.65rem', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#475569', marginBottom: '0.45rem', textTransform: 'uppercase' }}>
            SHAP Feature Impact (TreeExplainer)
          </div>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            {Object.entries(xaiLog.shapContributions).map(([feat, val]) => (
              <span key={feat} className={`badge ${val >= 0 ? 'badge-green' : 'badge-amber'}`} style={{ fontSize: '0.72rem' }}>
                {feat.replaceAll('_', ' ')}: {val >= 0 ? `+${val}` : val}
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
        {matched.map((item) => (
          <span key={item} className="badge badge-green">
            <CheckCircle2 size={12} /> {item}
          </span>
        ))}
        {missing.map((item) => (
          <span key={item} className="badge badge-amber">
            <AlertTriangle size={12} /> Missing: {item}
          </span>
        ))}
      </div>

      {candidates && candidates.length > 1 && (
        <div style={{ marginTop: '1rem' }}>
          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569', marginBottom: '0.4rem', textTransform: 'uppercase' }}>
            Candidate Comparison
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ambulance</th>
                  <th>Type</th>
                  <th>ETA</th>
                  <th>Equip.</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((c, idx) => (
                  <tr key={c.ambulanceId} style={{ background: idx === 0 ? '#f0fdf4' : 'transparent' }}>
                    <td style={{ fontWeight: idx === 0 ? 700 : 500 }}>
                      {idx === 0 ? '★ ' : ''}
                      {c.vehicleNumber}
                    </td>
                    <td>{c.ambulanceType}</td>
                    <td>{c.etaMinutes}m ({c.distanceKm} km)</td>
                    <td>{c.equipmentScore}</td>
                    <td style={{ fontWeight: 700 }}>{c.totalScore}</td>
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

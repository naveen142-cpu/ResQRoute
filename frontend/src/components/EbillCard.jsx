import React, { useState } from 'react';
import { Receipt, Download, CheckCircle2, CreditCard, Navigation } from 'lucide-react';
import { buildAmbulanceEbill } from '../utils/billing';

function downloadEbillHtml(bill) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>ResQRoute E-Bill ${bill.billNumber}</title>
<style>
  body { font-family: Arial, sans-serif; max-width: 640px; margin: 28px auto; padding: 24px; color: #0f172a; border: 2px solid #cbd5e1; border-radius: 12px; }
  h1 { margin: 0 0 4px; color: #1d4ed8; font-size: 22px; }
  .meta { color: #475569; font-size: 13px; margin-bottom: 18px; }
  table { width: 100%; border-collapse: collapse; margin: 16px 0; }
  th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid #e2e8f0; font-size: 14px; }
  th { background: #f8fafc; color: #334155; }
  .total { font-size: 18px; font-weight: 800; color: #166534; background: #f0fdf4; }
  .formula { background: #eff6ff; padding: 10px 12px; border-radius: 8px; font-size: 13px; color: #1e3a8a; font-weight: 700; }
</style>
</head>
<body>
  <h1>ResQRoute Emergency Ambulance E-Bill</h1>
  <div class="meta">Bill No: <strong>${bill.billNumber}</strong> · Generated: ${new Date(bill.generatedAt).toLocaleString()} · Status: <strong>${bill.status} (${bill.paymentStatus})</strong></div>
  <table>
    <tr><th>Patient Name</th><td>${bill.patientName}</td></tr>
    <tr><th>Booked By (Customer)</th><td>${bill.customerName}</td></tr>
    <tr><th>Ambulance Unit</th><td>${bill.vehicleNumber} (${bill.tariffLabel})</td></tr>
    <tr><th>Driver Name</th><td>${bill.driverName}</td></tr>
    <tr><th>Pickup Location</th><td>${bill.pickupAddress}</td></tr>
    <tr><th>Hospital Destination</th><td>${bill.hospitalName}</td></tr>
  </table>
  <table>
    <tr><th>Fare Component</th><th>Detail</th><th>Amount</th></tr>
    <tr><td>Base Dispatch Charge</td><td>${bill.ambulanceType} Readiness &amp; Paramedic Support</td><td>&#8377;${bill.baseFare}</td></tr>
    <tr><td>Pickup Approach Leg</td><td>Unit to Emergency Scene</td><td>${bill.pickupLegKm.toFixed(2)} km</td></tr>
    <tr><td>Hospital Transit Leg</td><td>Emergency Scene to Hospital</td><td>${bill.hospitalLegKm.toFixed(2)} km</td></tr>
    <tr><td>Distance Charge</td><td>${bill.totalKmTravelled.toFixed(2)} km total &times; &#8377;${bill.ratePerKm}/km</td><td>&#8377;${bill.distanceFare}</td></tr>
    <tr class="total"><td colspan="2">Total Ambulance Service E-Bill</td><td>&#8377;${bill.totalAmount.toLocaleString('en-IN')}</td></tr>
  </table>
  <div class="formula">Calculation: ${bill.formula}</div>
</body>
</html>`;
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ResQRoute-EBill-${bill.billNumber}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function EbillCard({
  request,
  accentColor = '#2563eb',
  onMarkPaid = null,
  onDismiss = null
}) {
  const [paying, setPaying] = useState(false);
  const [payMethod, setPayMethod] = useState('UPI / QR');

  if (!request) return null;

  const isFinal = request.status === 'COMPLETED';
  if (!isFinal && !request.ambulanceTypeSelected) {
    return null;
  }
  const bill =
    request.ebill ||
    buildAmbulanceEbill(request, request.ambulance, request.driver, request.hospital, isFinal);

  const handlePay = async () => {
    if (!onMarkPaid) return;
    setPaying(true);
    try {
      await onMarkPaid(request.id, payMethod);
    } finally {
      setPaying(false);
    }
  };

  return (
    <div
      className="card"
      style={{
        borderTop: `4px solid ${isFinal ? '#16a34a' : accentColor}`,
        background: isFinal ? '#f8fffb' : '#ffffff'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.65rem' }}>
        <h3 className="card-title" style={{ margin: 0 }}>
          <Receipt size={18} color={isFinal ? '#16a34a' : accentColor} />
          {isFinal ? 'Official Ambulance Service E-Bill' : 'Live Km Meter & Estimated E-Bill'}
        </h3>
        <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
          <span className={`badge ${isFinal ? 'badge-green' : 'badge-blue'}`} style={{ fontSize: '0.7rem' }}>
            {isFinal ? 'FINAL E-BILL' : 'LIVE METER'}
          </span>
          <span className={`badge ${bill.paymentStatus === 'PAID' ? 'badge-green' : 'badge-amber'}`} style={{ fontSize: '0.7rem' }}>
            {bill.paymentStatus === 'PAID' ? `PAID (${bill.paymentMethod || 'Settled'}) ✓` : 'PAYMENT PENDING'}
          </span>
        </div>
      </div>

      <div style={{ fontSize: '0.78rem', color: '#475569', marginBottom: '0.75rem', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
        <span><strong>Bill No:</strong> {bill.billNumber}</span>
        <span><strong>Unit:</strong> {bill.vehicleNumber} ({bill.ambulanceType}) · Driver: {bill.driverName}</span>
      </div>

      {/* Clear Km Breakdown Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.55rem', marginBottom: '0.8rem' }}>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '9px', padding: '0.55rem' }}>
          <div style={{ fontSize: '0.65rem', fontWeight: 700, color: '#64748b' }}>PICKUP LEG</div>
          <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>{Number(bill.pickupLegKm).toFixed(2)} km</div>
        </div>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '9px', padding: '0.55rem' }}>
          <div style={{ fontSize: '0.65rem', fontWeight: 700, color: '#64748b' }}>HOSPITAL LEG</div>
          <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>{Number(bill.hospitalLegKm).toFixed(2)} km</div>
        </div>
        <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '9px', padding: '0.55rem' }}>
          <div style={{ fontSize: '0.65rem', fontWeight: 700, color: '#1d4ed8' }}>TOTAL TRAVELLED</div>
          <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#1e3a8a' }}>{Number(bill.totalKmTravelled).toFixed(2)} km</div>
        </div>
      </div>

      {/* Itemized Fare Table */}
      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.75rem', fontSize: '0.83rem', marginBottom: '0.75rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
          <span>Base Dispatch Charge ({bill.tariffLabel})</span>
          <strong>₹{bill.baseFare}</strong>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
          <span>
            <Navigation size={12} style={{ verticalAlign: 'middle', marginRight: '3px' }} />
            Distance Charge ({Number(bill.totalKmTravelled).toFixed(2)} km × ₹{bill.ratePerKm}/km)
          </span>
          <strong>₹{bill.distanceFare}</strong>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748b', fontSize: '0.76rem', marginBottom: '0.45rem', gap: '0.5rem' }}>
          <span>
            Emergency Medical Equipment ({bill.ambulanceType})
            {bill.equipmentList ? `: ${bill.equipmentList}` : ''}
          </span>
          <span style={{ whiteSpace: 'nowrap' }}>Included (₹0)</span>
        </div>
        <div style={{ borderTop: '1px dashed #cbd5e1', paddingTop: '0.45rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '1rem', fontWeight: 900, color: '#0f172a' }}>
          <span>{isFinal ? 'Total E-Bill Payable' : 'Estimated Fare So Far'}</span>
          <span style={{ color: isFinal ? '#15803d' : accentColor, fontSize: '1.18rem' }}>
            ₹{Number(bill.totalAmount).toLocaleString('en-IN')}
          </span>
        </div>
      </div>

      <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', padding: '0.5rem 0.7rem', borderRadius: '8px', fontSize: '0.76rem', fontWeight: 700, marginBottom: '0.8rem' }}>
        Transparent Rate Formula: {bill.formula}
      </div>

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          type="button"
          className="btn btn-outline"
          style={{ fontSize: '0.78rem', padding: '0.42rem 0.75rem' }}
          onClick={() => downloadEbillHtml(bill)}
        >
          <Download size={14} /> Download E-Bill Receipt
        </button>

        {isFinal && bill.paymentStatus !== 'PAID' && onMarkPaid && (
          <>
            <select
              className="form-control"
              style={{ width: 'auto', fontSize: '0.78rem', padding: '0.38rem 0.55rem' }}
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
            >
              <option value="UPI / QR">UPI / QR</option>
              <option value="Cash">Cash</option>
              <option value="Card / Insurance">Card / Insurance</option>
            </select>
            <button
              type="button"
              className="btn btn-customer"
              style={{ fontSize: '0.78rem', padding: '0.42rem 0.8rem', background: '#16a34a' }}
              onClick={handlePay}
              disabled={paying}
            >
              <CreditCard size={14} /> {paying ? 'Settling...' : 'Mark E-Bill Paid'}
            </button>
          </>
        )}

        {bill.paymentStatus === 'PAID' && (
          <span className="badge badge-green" style={{ padding: '0.35rem 0.65rem' }}>
            <CheckCircle2 size={13} /> Settled via {bill.paymentMethod || 'UPI / Cash'}
          </span>
        )}

        {onDismiss && (
          <button
            type="button"
            className="btn btn-outline"
            style={{ fontSize: '0.78rem', padding: '0.42rem 0.75rem', marginLeft: 'auto' }}
            onClick={onDismiss}
          >
            Close &amp; Ready for Next Trip
          </button>
        )}
      </div>
    </div>
  );
}

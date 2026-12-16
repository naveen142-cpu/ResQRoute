"""
Shared Cross-Browser Live Backend Blueprint for ResQRoute (/api/*)
Enables Edge, Chrome, Firefox, and multi-tab sessions on the same host
to share driver logins/heartbeats, ambulance fleet state, bookings,
XAI + SHAP dispatch scoring, ML route selection & reallocation, and GPS tracking.
"""
import json
import math
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from flask import Blueprint, jsonify, request

BASE_DIR = Path(__file__).resolve().parent
STATE_FILE = BASE_DIR / "state_store.json"
HEARTBEAT_TTL_SEC = 300  # 5 minutes (survives background browser throttling)
AUTO_LOGIN_DELAY_SEC = 90  # 1.5 minutes (1-2 min missed-login auto-login rescue)

shared_bp = Blueprint("shared_api", __name__, url_prefix="/api")
_state_lock = threading.RLock()
_dispatch_scorer = None
_shap_explainer = None
_monitor_started = False

REQUIRED_EQUIPMENT = {
    "CARDIAC": ["Defibrillator", "ECG", "Oxygen", "Stretcher"],
    "TRAUMA": ["TraumaKit", "Oxygen", "Stretcher", "Splints", "SuctionUnit"],
    "RESPIRATORY": ["Ventilator", "Oxygen", "SuctionUnit", "Stretcher"],
    "OBSTETRIC": ["Oxygen", "Stretcher", "NeonatalIncubator"],
    "GENERAL": ["Oxygen", "FirstAid", "Stretcher"],
}

IDEAL_TIER = {
    "CARDIAC": {"CRITICAL": "CARDIAC", "HIGH": "CARDIAC", "MODERATE": "ALS"},
    "TRAUMA": {"CRITICAL": "ICU", "HIGH": "ALS", "MODERATE": "BLS"},
    "RESPIRATORY": {"CRITICAL": "ICU", "HIGH": "ALS", "MODERATE": "ALS"},
    "OBSTETRIC": {"CRITICAL": "NEONATAL", "HIGH": "ALS", "MODERATE": "ALS"},
    "GENERAL": {"CRITICAL": "ALS", "HIGH": "BLS", "MODERATE": "BLS"},
}

AMBULANCE_TARIFF = {
    "BLS": {
        "baseFare": 350,
        "ratePerKm": 25,
        "label": "Basic Life Support (BLS)",
        "defaultEquipment": "Oxygen,FirstAid,Stretcher,Splints,PulseOximeter,BPMonitor",
    },
    "ALS": {
        "baseFare": 500,
        "ratePerKm": 35,
        "label": "Advanced Life Support (ALS)",
        "defaultEquipment": "Defibrillator,ECG,Oxygen,TraumaKit,Stretcher,IVInfusionPump,Glucometer",
    },
    "CARDIAC": {
        "baseFare": 680,
        "ratePerKm": 44,
        "label": "Cardiac Critical Care (CCU)",
        "defaultEquipment": "Defibrillator,12LeadECG,ECG,PacemakerMonitor,Ventilator,Oxygen,SyringePump,Stretcher",
    },
    "NEONATAL": {
        "baseFare": 750,
        "ratePerKm": 48,
        "label": "Neonatal Critical Care (NICU)",
        "defaultEquipment": "NeonatalIncubator,InfantVentilator,PhototherapyUnit,Oxygen,ECG,Stretcher,ThermalWarmer",
    },
    "ICU": {
        "baseFare": 900,
        "ratePerKm": 55,
        "label": "Mobile ICU Unit",
        "defaultEquipment": "Ventilator,Defibrillator,ECG,MultiparaMonitor,SuctionUnit,SyringePump,TraumaKit,Oxygen,Stretcher",
    },
}


def _resolve_tariff(state: dict, amb: dict | None) -> dict:
    amb_type = (amb or {}).get("ambulanceType") or "ALS"
    tariffs = state.get("tariffs") or {}
    base_def = AMBULANCE_TARIFF.get(amb_type, AMBULANCE_TARIFF["ALS"])
    tier = {**base_def, **(tariffs.get(amb_type) or {})}
    if amb and amb.get("baseFare") not in (None, "", "null"):
        tier["baseFare"] = int(float(amb["baseFare"]))
    if amb and amb.get("ratePerKm") not in (None, "", "null"):
        tier["ratePerKm"] = int(float(amb["ratePerKm"]))
    return tier


def _build_ebill(state: dict, req: dict, is_final: bool = False) -> dict:
    amb = next((a for a in state["ambulances"] if req.get("ambulanceId") is not None and int(a["id"]) == int(req["ambulanceId"])), None)
    drv = next((d for d in state["drivers"] if req.get("driverId") is not None and int(d["id"]) == int(req["driverId"])), None)
    hosp = next((h for h in state["hospitals"] if req.get("hospitalId") is not None and int(h["id"]) == int(req["hospitalId"])), None)
    cust = next((c for c in state["customers"] if int(c["id"]) == int(req.get("customerId", -1))), None)

    amb_type = (amb or {}).get("ambulanceType") or "ALS"
    tariff = _resolve_tariff(state, amb)

    pickup_gps_km = float(req.get("pickupLegKm") or 0.0)
    hospital_gps_km = float(req.get("hospitalLegKm") or 0.0)
    planned_pickup_km = float(req.get("pickupRouteDistanceKm") or req.get("initialPickupKm") or 0.0)
    planned_hosp_km = float(req.get("hospitalRouteDistanceKm") or 0.0)
    if planned_hosp_km <= 0 and hosp and req.get("pickupLat") is not None and req.get("pickupLng") is not None:
        planned_hosp_km = _haversine_km(float(req["pickupLat"]), float(req["pickupLng"]), float(hosp["lat"]), float(hosp["lng"]))

    billed_pickup = round(pickup_gps_km, 2)
    billed_hosp = round(hospital_gps_km, 2)
    if is_final:
        if billed_pickup < 0.12 and planned_pickup_km > 0:
            billed_pickup = round(planned_pickup_km, 2)
        if billed_hosp < 0.12 and planned_hosp_km > 0:
            billed_hosp = round(planned_hosp_km, 2)

    total_km = round(billed_pickup + billed_hosp, 2)
    base_fare = int(tariff["baseFare"])
    rate_per_km = int(tariff["ratePerKm"])
    distance_fare = int(round(total_km * rate_per_km))
    total_amount = base_fare + distance_fare

    existing = req.get("ebill") or {}
    year = datetime.now(timezone.utc).year
    return {
        "billNumber": existing.get("billNumber") or f"INV-RQ-{req['id']}-{year}",
        "generatedAt": existing.get("generatedAt") if (is_final and existing.get("status") == "FINAL") else _now_iso(),
        "status": "FINAL" if is_final else "ESTIMATE",
        "paymentStatus": existing.get("paymentStatus") or "UNPAID",
        "paymentMethod": existing.get("paymentMethod"),
        "paidAt": existing.get("paidAt"),
        "ambulanceType": amb_type,
        "tariffLabel": tariff["label"],
        "equipmentList": (amb or {}).get("equipmentList") or tariff.get("defaultEquipment", ""),
        "vehicleNumber": (amb or {}).get("vehicleNumber") or "Dispatched Unit",
        "driverName": (drv or {}).get("fullName") or "Assigned Driver",
        "customerName": (cust or {}).get("fullName") or req.get("customerName") or "Emergency Caller",
        "patientName": req.get("patientName") or (cust or {}).get("fullName") or "Patient",
        "pickupAddress": req.get("pickupAddress") or "Emergency Pickup",
        "hospitalName": (hosp or {}).get("name") or "Receiving Hospital",
        "pickupLegKm": billed_pickup,
        "hospitalLegKm": billed_hosp,
        "totalKmTravelled": total_km,
        "baseFare": base_fare,
        "ratePerKm": rate_per_km,
        "distanceFare": distance_fare,
        "totalAmount": total_amount,
        "currency": "INR",
        "formula": f"₹{base_fare} Base + ({total_km:.2f} km × ₹{rate_per_km}/km) = ₹{total_amount:,}",
    }


def _sync_ebill(state: dict, req: dict, is_final: bool = False) -> None:
    if is_final or req.get("ambulanceTypeSelected"):
        req["ebill"] = _build_ebill(state, req, is_final=is_final)
    else:
        req["ebill"] = None


def _auto_login_monitor_loop():
    while True:
        time.sleep(5)
        try:
            with _state_lock:
                state = _load_state()
                _prune_stale_drivers(state)
                _process_pending_auto_logins(state)
        except Exception:
            pass


def init_ml_models(dispatch_scorer, shap_explainer):
    global _dispatch_scorer, _shap_explainer, _monitor_started
    _dispatch_scorer = dispatch_scorer
    _shap_explainer = shap_explainer
    if not _monitor_started:
        _monitor_started = True
        t = threading.Thread(target=_auto_login_monitor_loop, daemon=True)
        t.start()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    R = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lng / 2) ** 2
    )
    return round(R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)), 2)


def _estimate_eta_minutes(dist_km: float) -> int:
    return max(2, int(math.ceil((dist_km / 38.0) * 60.0 + 1)))


def _initial_state() -> dict:
    past_iso = datetime.fromtimestamp(time.time() - 3600, tz=timezone.utc).isoformat()
    return {
        "nextId": 100,
        "heartbeats": {},
        "tariffs": {k: dict(v) for k, v in AMBULANCE_TARIFF.items()},
        "customers": [
            {
                "id": 1,
                "fullName": "Aarav Sharma",
                "email": "aarav@resqroute.io",
                "phone": "+91-9876543210",
                "bloodGroup": "O+",
                "emergencyContactName": "Priya Sharma",
                "emergencyContactPhone": "+91-9876543211",
                "role": "CUSTOMER",
            },
            {
                "id": 2,
                "fullName": "Meera Nair",
                "email": "meera@resqroute.io",
                "phone": "+91-9811122233",
                "bloodGroup": "A+",
                "emergencyContactName": "Rohan Nair",
                "emergencyContactPhone": "+91-9811122234",
                "role": "CUSTOMER",
            },
        ],
        "drivers": [
            {"id": 1, "fullName": "Rajesh Kumar", "phone": "+91-9001100111", "email": "rajesh.driver@resqroute.io", "licenseNumber": "DL-AMB-2021-001", "experienceYears": 7, "rating": 4.92, "status": "OFFLINE"},
            {"id": 2, "fullName": "Suresh Patel", "phone": "+91-9001100222", "email": "suresh.driver@resqroute.io", "licenseNumber": "DL-AMB-2020-014", "experienceYears": 5, "rating": 4.84, "status": "OFFLINE"},
            {"id": 3, "fullName": "Ananya Verma", "phone": "+91-9001100333", "email": "ananya.driver@resqroute.io", "licenseNumber": "DL-AMB-2022-039", "experienceYears": 4, "rating": 4.95, "status": "OFFLINE"},
            {"id": 4, "fullName": "Karthik Reddy", "phone": "+91-9001100444", "email": "karthik.driver@resqroute.io", "licenseNumber": "DL-AMB-2019-008", "experienceYears": 9, "rating": 4.78, "status": "OFFLINE"},
        ],
        "ambulances": [
            {"id": 1, "vehicleNumber": "TN-30-EM-1081", "ambulanceType": "ICU", "equipmentList": AMBULANCE_TARIFF["ICU"]["defaultEquipment"], "status": "AVAILABLE", "currentLat": 12.9765, "currentLng": 77.5993, "fuelLevel": 92, "driverId": 1},
            {"id": 2, "vehicleNumber": "TN-30-EM-1082", "ambulanceType": "ALS", "equipmentList": AMBULANCE_TARIFF["ALS"]["defaultEquipment"], "status": "AVAILABLE", "currentLat": 12.9612, "currentLng": 77.6387, "fuelLevel": 86, "driverId": 2},
            {"id": 3, "vehicleNumber": "TN-30-EM-1083", "ambulanceType": "NEONATAL", "equipmentList": AMBULANCE_TARIFF["NEONATAL"]["defaultEquipment"], "status": "AVAILABLE", "currentLat": 12.9918, "currentLng": 77.5698, "fuelLevel": 95, "driverId": 3},
            {"id": 4, "vehicleNumber": "TN-30-EM-1084", "ambulanceType": "BLS", "equipmentList": AMBULANCE_TARIFF["BLS"]["defaultEquipment"], "status": "AVAILABLE", "currentLat": 12.9352, "currentLng": 77.6245, "fuelLevel": 78, "driverId": 4},
        ],
        "hospitals": [
            {"id": 1, "name": "St. Jude Apex Trauma & Heart Institute", "address": "14 MG Road, Central Medical District", "phone": "+91-80-40001100", "lat": 12.9752, "lng": 77.6062, "traumaLevel": "LEVEL_1", "availableErBeds": 14, "availableIcuBeds": 7, "specialties": "CARDIAC,TRAUMA,RESPIRATORY,NEURO"},
            {"id": 2, "name": "Metro Lifecare Emergency Hospital", "address": "88 Indiranagar 100ft Road", "phone": "+91-80-40002200", "lat": 12.9718, "lng": 77.6412, "traumaLevel": "LEVEL_1", "availableErBeds": 11, "availableIcuBeds": 5, "specialties": "CARDIAC,TRAUMA,OBSTETRIC,GENERAL"},
            {"id": 3, "name": "Hope Maternal & Critical Care Center", "address": "22 Malleswaram West", "phone": "+91-80-40003300", "lat": 13.0031, "lng": 77.5643, "traumaLevel": "LEVEL_2", "availableErBeds": 9, "availableIcuBeds": 4, "specialties": "OBSTETRIC,RESPIRATORY,GENERAL"},
        ],
        "requests": [
            {
                "id": 1,
                "customerId": 2,
                "ambulanceId": 2,
                "driverId": 2,
                "hospitalId": 2,
                "emergencyType": "TRAUMA",
                "severity": "HIGH",
                "pickupLat": 12.9562,
                "pickupLng": 77.641,
                "pickupAddress": "Domlur Flyover Junction",
                "patientNotes": "Two-wheeler collision, conscious patient with leg fracture",
                "status": "COMPLETED",
                "estimatedDistanceKm": 0.61,
                "estimatedEtaMinutes": 2,
                "createdAt": past_iso,
            }
        ],
        "accidents": [
            {
                "id": 1,
                "emergencyRequestId": 1,
                "locationDescription": "Domlur Flyover Junction Eastbound",
                "lat": 12.9562,
                "lng": 77.641,
                "accidentType": "Road Traffic Collision",
                "casualtiesCount": 1,
                "vehiclesInvolved": 2,
                "severity": "HIGH",
                "responderNotes": "Trauma stabilization applied on scene; transported to Metro Lifecare.",
                "reportedAt": past_iso,
            }
        ],
        "xaiLogs": [
            {
                "id": 1,
                "emergencyRequestId": 1,
                "selectedAmbulanceId": 2,
                "totalScore": 92.4,
                "availabilityScore": 96,
                "etaScore": 94,
                "equipmentScore": 86.67,
                "estimatedEtaMinutes": 2,
                "estimatedDistanceKm": 0.61,
                "matchedEquipment": "TraumaKit,Stretcher,Oxygen",
                "missingEquipment": "",
                "explanationSummary": "Selected TN-30-EM-1082 (ALS) with 92.4/100 overall confidence: fastest arrival (2 min, 0.61 km) and full trauma stabilization equipment match.",
                "candidateBreakdownJson": "[]",
                "createdAt": past_iso,
            }
        ],
    }


def _upsert_customer(
    state: dict,
    customer_id=None,
    name=None,
    phone=None,
    email=None,
    blood_group=None,
    ec_name=None,
    ec_phone=None,
) -> dict:
    clean_name = str(name or "").strip()
    clean_phone = str(phone or "").strip()
    clean_email = str(email or "").strip().lower()
    customers = state.setdefault("customers", [])

    matched = None
    if clean_email:
        matched = next((c for c in customers if str(c.get("email", "")).strip().lower() == clean_email), None)
    if not matched and clean_phone:
        matched = next((c for c in customers if str(c.get("phone", "")).strip() == clean_phone), None)
    if not matched and customer_id is not None:
        by_id = next((c for c in customers if int(c["id"]) == int(customer_id)), None)
        if by_id and (not clean_name or str(by_id.get("fullName", "")).strip().lower() == clean_name.lower()):
            matched = by_id

    if matched:
        if clean_name:
            matched["fullName"] = clean_name
        if clean_phone:
            matched["phone"] = clean_phone
        if clean_email:
            matched["email"] = clean_email
        if blood_group:
            matched["bloodGroup"] = blood_group
        if ec_name:
            matched["emergencyContactName"] = ec_name
        if ec_phone:
            matched["emergencyContactPhone"] = ec_phone
        return matched

    state["nextId"] += 1
    new_id = state["nextId"]
    new_cust = {
        "id": new_id,
        "fullName": clean_name or "Emergency Caller",
        "phone": clean_phone or "+91-9000000000",
        "email": clean_email or f"caller.{new_id}@resqroute.io",
        "bloodGroup": blood_group or "O+",
        "emergencyContactName": ec_name or "",
        "emergencyContactPhone": ec_phone or "",
        "role": "CUSTOMER",
    }
    customers.append(new_cust)
    return new_cust


def _load_state() -> dict:
    if STATE_FILE.exists():
        try:
            with open(STATE_FILE, "r", encoding="utf-8") as f:
                raw = f.read()
                migrated = raw.replace("KA-01-EM-", "TN-30-EM-")
                data = json.loads(migrated)
                if isinstance(data, dict) and "drivers" in data and "ambulances" in data:
                    data.setdefault("heartbeats", {})
                    tariffs = data.setdefault("tariffs", {})
                    backfilled = False
                    for t_key, t_def in AMBULANCE_TARIFF.items():
                        cur_t = tariffs.get(t_key)
                        if not isinstance(cur_t, dict):
                            tariffs[t_key] = dict(t_def)
                            backfilled = True
                        else:
                            for fk, fv in t_def.items():
                                if fk not in cur_t or cur_t[fk] in (None, ""):
                                    cur_t[fk] = fv
                                    backfilled = True
                    for r in data.get("requests", []):
                        cname = str(r.get("customerName") or "").strip()
                        cid = r.get("customerId")
                        if cname:
                            cur = next((c for c in data.get("customers", []) if cid is not None and int(c["id"]) == int(cid)), None)
                            if not cur or str(cur.get("fullName", "")).strip().lower() != cname.lower():
                                synced = _upsert_customer(data, name=cname, phone=r.get("customerPhone"))
                                r["customerId"] = synced["id"]
                                backfilled = True
                    if migrated != raw or backfilled:
                        _save_state(data)
                    return data
        except Exception:
            pass
    state = _initial_state()
    _save_state(state)
    return state


def _save_state(state: dict) -> None:
    tmp = STATE_FILE.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f)
    tmp.replace(STATE_FILE)


def _prune_stale_drivers(state: dict) -> None:
    now = time.time()
    hb = state.get("heartbeats", {})
    stale_keys = [k for k, v in hb.items() if not v or (now - float(v.get("lastSeen", 0))) > HEARTBEAT_TTL_SEC]
    for k in stale_keys:
        del hb[k]
    live_ids = {int(v["driverId"]) for v in hb.values() if v and v.get("driverId") is not None}
    changed = bool(stale_keys)
    for d in state["drivers"]:
        if d.get("status") == "ONLINE" and int(d["id"]) not in live_ids:
            d["status"] = "OFFLINE"
            changed = True
    if changed:
        _save_state(state)


def _hydrate_fleet(state: dict) -> list:
    drivers_by_id = {int(d["id"]): d for d in state["drivers"]}
    return [
        {**a, "driver": drivers_by_id.get(int(a["driverId"])) if a.get("driverId") is not None else None}
        for a in state["ambulances"]
    ]


def _hydrate_request(state: dict, r: dict) -> dict:
    cust = next((c for c in state["customers"] if int(c["id"]) == int(r.get("customerId", -1))), None)
    if not cust:
        cust = {"fullName": r.get("customerName") or "Emergency Caller", "phone": r.get("customerPhone") or ""}
    amb = next((a for a in state["ambulances"] if r.get("ambulanceId") is not None and int(a["id"]) == int(r["ambulanceId"])), None)
    drv = next((d for d in state["drivers"] if r.get("driverId") is not None and int(d["id"]) == int(r["driverId"])), None)
    hosp = next((h for h in state["hospitals"] if r.get("hospitalId") is not None and int(h["id"]) == int(r["hospitalId"])), None)
    return {**r, "customer": cust, "ambulance": amb, "driver": drv, "hospital": hosp}


def _evaluate_candidates(fleet: list, emergency_type: str, severity: str, pickup_lat: float, pickup_lng: float, excluded_ids=None, include_offline: bool = False, preferred_amb_type: str | None = None) -> list:
    excluded = set(excluded_ids or [])
    req_equip = REQUIRED_EQUIPMENT.get(emergency_type, REQUIRED_EQUIPMENT["GENERAL"])
    ideal_tier = preferred_amb_type or IDEAL_TIER.get(emergency_type, {}).get(severity, "ALS")

    candidates = []
    for a in fleet:
        if int(a["id"]) in excluded:
            continue
        if a.get("status") != "AVAILABLE":
            continue
        drv = a.get("driver")
        if not drv:
            continue
        if not include_offline and drv.get("status") != "ONLINE":
            continue
        if include_offline and drv.get("status") == "ON_TRIP":
            continue

        dist = _haversine_km(float(a["currentLat"]), float(a["currentLng"]), float(pickup_lat), float(pickup_lng))
        eta = _estimate_eta_minutes(dist)
        equip_items = [x.strip() for x in str(a.get("equipmentList", "")).split(",") if x.strip()]
        equip_lower = {x.lower() for x in equip_items}

        matched = [req for req in req_equip if req.lower() in equip_lower]
        missing = [req for req in req_equip if req.lower() not in equip_lower]
        match_ratio = len(matched) / len(req_equip) if req_equip else 1.0
        tier_match = 1 if a.get("ambulanceType") == ideal_tier else 0
        fuel_level = float(a.get("fuelLevel", 90))
        driver_rating = float(drv.get("rating", 4.8))

        eta_score = max(10.0, min(100.0, 100.0 - eta * 4.0))
        equip_score = round((match_ratio * 80.0 + (20.0 if tier_match else 10.0)), 2)
        avail_score = round(min(100.0, fuel_level * 0.4 + driver_rating * 12.0), 2)
        total_score = round(eta_score * 0.40 + equip_score * 0.30 + avail_score * 0.30, 2)

        if preferred_amb_type and a.get("ambulanceType") == preferred_amb_type:
            total_score = round(min(100.0, total_score + 12.0), 2)

        candidates.append({
            "ambulanceId": a["id"],
            "driverId": drv["id"],
            "vehicleNumber": a["vehicleNumber"],
            "ambulanceType": a["ambulanceType"],
            "driverName": drv["fullName"],
            "driverRating": driver_rating,
            "fuelLevel": fuel_level,
            "equipMatchRatio": match_ratio,
            "tierMatch": tier_match,
            "distanceKm": dist,
            "etaMinutes": eta,
            "availabilityScore": avail_score,
            "etaScore": round(eta_score, 2),
            "equipmentScore": equip_score,
            "totalScore": total_score,
            "matchedEquipment": matched,
            "missingEquipment": missing,
        })

    if candidates and _dispatch_scorer is not None and _shap_explainer is not None:
        X = pd.DataFrame([
            {
                "eta_minutes": float(c["etaMinutes"]),
                "distance_km": float(c["distanceKm"]),
                "equipment_match_ratio": float(c["equipMatchRatio"]),
                "fuel_level": float(c["fuelLevel"]),
                "tier_match": int(c["tierMatch"]),
                "driver_rating": float(c["driverRating"]),
            }
            for c in candidates
        ])
        scores = _dispatch_scorer.predict(X)
        shap_vals = _shap_explainer.shap_values(X)
        cols = list(X.columns)
        for idx, c in enumerate(candidates):
            c["totalScore"] = round(float(np.clip(scores[idx], 0.0, 100.0)), 2)
            c["shapContributions"] = {cols[j]: round(float(shap_vals[idx][j]), 2) for j in range(len(cols))}
            c["mlModel"] = "GradientBoostingRegressor + SHAP TreeExplainer"

    candidates.sort(
        key=lambda item: (
            1 if (preferred_amb_type and item.get("ambulanceType") == preferred_amb_type) else 0,
            item["totalScore"],
        ),
        reverse=True,
    )
    return candidates


def _select_best_hospital(hospitals: list, emergency_type: str, pickup_lat: float, pickup_lng: float, preferred_hospital_id=None):
    if not hospitals:
        return None
    if preferred_hospital_id not in (None, "", "null"):
        preferred = next((h for h in hospitals if int(h["id"]) == int(preferred_hospital_id)), None)
        if preferred:
            return preferred
    best = None
    best_score = -1.0
    for h in hospitals:
        dist = _haversine_km(float(pickup_lat), float(pickup_lng), float(h["lat"]), float(h["lng"]))
        spec_bonus = 30 if emergency_type in str(h.get("specialties", "")) else 5
        trauma_bonus = 20 if h.get("traumaLevel") == "LEVEL_1" else 10
        bed_bonus = min(20, int(h.get("availableErBeds", 5)))
        score = max(0.0, 50.0 - dist * 4.0) + spec_bonus + trauma_bonus + bed_bonus
        if score > best_score:
            best_score = score
            best = h
    return best


def _fetch_osm_hospitals_around(lat: float, lng: float, radius_km: float = 5.0) -> list:
    found = []
    # 1. Primary: OpenStreetMap Nominatim bounded search within ~5 km
    try:
        deg = max(0.055, radius_km / 90.0)
        queries = ["hospital"]
        seen_osm = set()
        for q_term in queries:
            url = (
                "https://nominatim.openstreetmap.org/search?"
                + urllib.parse.urlencode(
                    {
                        "q": q_term,
                        "format": "jsonv2",
                        "bounded": 1,
                        "viewbox": f"{lng - deg},{lat + deg},{lng + deg},{lat - deg}",
                        "limit": 40,
                        "extratags": 1,
                        "addressdetails": 1,
                    }
                )
            )
            req = urllib.request.Request(url, headers={"User-Agent": "ResQRoute-Emergency-Dispatch/1.0"})
            with urllib.request.urlopen(req, timeout=5) as resp:
                items = json.loads(resp.read().decode("utf-8"))
            for item in items:
                h_lat = float(item.get("lat"))
                h_lng = float(item.get("lon"))
                dist = _haversine_km(lat, lng, h_lat, h_lng)
                if dist > radius_km:
                    continue
                ext = item.get("extratags") or {}
                addr_dict = item.get("address") or {}
                raw_name = (
                    item.get("name")
                    or addr_dict.get("hospital")
                    or str(item.get("display_name", "")).split(",")[0]
                ).strip()
                if not raw_name or raw_name.lower() == "hospital":
                    continue
                dedupe_key = f"{raw_name.lower()}_{round(h_lat, 4)}_{round(h_lng, 4)}"
                if dedupe_key in seen_osm:
                    continue
                seen_osm.add(dedupe_key)
                addr_parts = [
                    addr_dict.get("road") or addr_dict.get("suburb") or addr_dict.get("neighbourhood"),
                    addr_dict.get("city") or addr_dict.get("town") or addr_dict.get("state_district"),
                ]
                address = ", ".join([p for p in addr_parts if p]) or ", ".join(str(item.get("display_name", "")).split(",")[1:4]).strip() or f"Within {dist} km ({round(h_lat, 4)}, {round(h_lng, 4)})"
                found.append({
                    "name": raw_name[:155],
                    "address": address[:250],
                    "phone": (ext.get("phone") or ext.get("contact:phone") or "+91-80-40009108")[:28],
                    "lat": round(h_lat, 5),
                    "lng": round(h_lng, 5),
                    "distanceKm": dist,
                    "emergencyTag": str(ext.get("emergency", "")).lower(),
                })
    except Exception:
        pass

    # 2. Secondary fallback: Overpass API if Nominatim returned nothing
    if not found:
        for endpoint in ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"):
            try:
                radius_m = int(radius_km * 1000)
                q = f"[out:json][timeout:5];(node[amenity=hospital](around:{radius_m},{lat},{lng});way[amenity=hospital](around:{radius_m},{lat},{lng}););out center 20;"
                req = urllib.request.Request(
                    endpoint,
                    data=urllib.parse.urlencode({"data": q}).encode("utf-8"),
                    headers={"User-Agent": "ResQRoute-Emergency-Dispatch/1.0"},
                )
                with urllib.request.urlopen(req, timeout=6) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                for el in data.get("elements", []):
                    tags = el.get("tags") or {}
                    raw_name = str(tags.get("name", "")).strip()
                    if not raw_name:
                        continue
                    h_lat = float(el.get("lat") or (el.get("center") or {}).get("lat") or 0)
                    h_lng = float(el.get("lon") or (el.get("center") or {}).get("lon") or 0)
                    if not h_lat or not h_lng:
                        continue
                    dist = _haversine_km(lat, lng, h_lat, h_lng)
                    if dist > radius_km:
                        continue
                    addr = ", ".join([p for p in [tags.get("addr:street"), tags.get("addr:city")] if p]) or f"Within {dist} km ({round(h_lat, 4)}, {round(h_lng, 4)})"
                    found.append({
                        "name": raw_name[:155],
                        "address": addr[:250],
                        "phone": str(tags.get("phone") or tags.get("contact:phone") or "+91-80-40009108")[:28],
                        "lat": round(h_lat, 5),
                        "lng": round(h_lng, 5),
                        "distanceKm": dist,
                        "emergencyTag": str(tags.get("emergency", "")).lower(),
                    })
                if found:
                    break
            except Exception:
                continue

    found.sort(key=lambda x: x["distanceKm"])
    return found[:25]


def _discover_and_add_hospitals_5km(state: dict, lat: float, lng: float, driver_id=None, radius_km: float = 5.0) -> list:
    osm_hospitals = _fetch_osm_hospitals_around(lat, lng, radius_km=radius_km)
    added = []
    for h in osm_hospitals:
        norm_name = h["name"].lower().strip()
        duplicate = False
        for existing in state["hospitals"]:
            ex_name = str(existing.get("name", "")).lower().strip()
            ex_dist = _haversine_km(float(existing["lat"]), float(existing["lng"]), h["lat"], h["lng"])
            if ex_name == norm_name or ex_dist < 0.12:
                duplicate = True
                break
        if duplicate:
            continue

        lower = norm_name
        is_maternal = any(k in lower for k in ("maternity", "mother", "women", "child", "obstetric", "baby"))
        is_cardiac_trauma = any(k in lower for k in ("apex", "apollo", "fortis", "manipal", "multi", "specialty", "speciality", "medical", "institute", "heart", "trauma", "government", "general"))
        trauma_level = "LEVEL_1" if (h.get("emergencyTag") == "yes" or is_cardiac_trauma) else "LEVEL_2"
        specialties = "OBSTETRIC,CARDIAC,GENERAL" if is_maternal else "CARDIAC,TRAUMA,RESPIRATORY,GENERAL"

        state["nextId"] += 1
        new_h = {
            "id": state["nextId"],
            "name": h["name"],
            "address": h["address"],
            "phone": h["phone"],
            "lat": h["lat"],
            "lng": h["lng"],
            "traumaLevel": trauma_level,
            "availableErBeds": 10 + (state["nextId"] % 7),
            "availableIcuBeds": 4 + (state["nextId"] % 5),
            "specialties": specialties,
            "source": "AUTO_DETECTED_5KM",
            "discoveredForDriverId": driver_id,
            "discoveredAt": _now_iso(),
        }
        state["hospitals"].append(new_h)
        added.append(new_h)
    return added


STATION_OFFSETS = [(0.014, 0.016), (-0.017, 0.011), (0.019, -0.014), (-0.013, -0.018)]
STATION_LABELS = [
    "North Dispatch Base · EMS Zone A",
    "East Dispatch Hub · EMS Zone B",
    "West Dispatch Station · EMS Zone C",
    "South Standby Depot · EMS Zone D",
]


def _station_offset_coords(anchor_lat: float, anchor_lng: float, unit_index: int = 0) -> tuple[float, float]:
    d_lat, d_lng = STATION_OFFSETS[int(unit_index) % len(STATION_OFFSETS)]
    return round(float(anchor_lat) + d_lat, 5), round(float(anchor_lng) + d_lng, 5)


def _station_label(unit_index: int = 0) -> str:
    return STATION_LABELS[int(unit_index) % len(STATION_LABELS)]


def _ensure_dispatch_station_origin(state: dict, pickup_lat: float, pickup_lng: float) -> float:
    avail_dists = [
        _haversine_km(float(a.get("currentLat") or 12.9716), float(a.get("currentLng") or 77.5946), pickup_lat, pickup_lng)
        for a in state["ambulances"]
        if a.get("status") == "AVAILABLE"
    ]
    nearest_dist = min(avail_dists) if avail_dists else float("inf")
    for idx, a in enumerate(state["ambulances"]):
        if a.get("status") != "AVAILABLE":
            continue
        amb_dist = _haversine_km(float(a.get("currentLat") or 12.9716), float(a.get("currentLng") or 77.5946), pickup_lat, pickup_lng)
        has_custom = bool(a.get("customBaseSpot"))
        if nearest_dist > 25 or (amb_dist < 0.8) or (amb_dist < 1.2 and not has_custom):
            s_lat, s_lng = _station_offset_coords(pickup_lat, pickup_lng, idx)
            a["currentLat"] = s_lat
            a["currentLng"] = s_lng
            a["customBaseSpot"] = False
            a["baseLocationName"] = _station_label(idx)
        elif not a.get("baseLocationName"):
            a["baseLocationName"] = _station_label(idx)
    return nearest_dist


def _ensure_driver_linked_ambulance(state: dict, driver_id: int, lat=None, lng=None):
    existing = next((a for a in state["ambulances"] if a.get("driverId") == driver_id and a.get("status") == "AVAILABLE"), None)
    if existing:
        return existing
    linked = next((a for a in state["ambulances"] if a.get("driverId") == driver_id), None)
    if linked:
        return linked
    free = next((a for a in state["ambulances"] if not a.get("driverId") and a.get("status") == "AVAILABLE"), None)
    if not free:
        free = next((a for a in state["ambulances"] if a.get("status") == "AVAILABLE"), None)
    if free:
        free["driverId"] = driver_id
        if lat is not None and lng is not None and free.get("status") == "AVAILABLE" and not free.get("customBaseSpot"):
            s_lat, s_lng = _station_offset_coords(lat, lng, max(0, int(free["id"]) - 1))
            free["currentLat"] = s_lat
            free["currentLng"] = s_lng
        return free
    state["nextId"] += 1
    amb_idx = len(state["ambulances"])
    if lat is not None and lng is not None:
        init_lat, init_lng = _station_offset_coords(lat, lng, amb_idx)
    else:
        init_lat, init_lng = 12.9716, 77.5946
    new_amb = {
        "id": state["nextId"],
        "vehicleNumber": f"TN-30-EM-{1080 + amb_idx + 1}",
        "ambulanceType": "ALS",
        "equipmentList": "Defibrillator,ECG,Oxygen,TraumaKit,Stretcher",
        "status": "AVAILABLE",
        "currentLat": init_lat,
        "currentLng": init_lng,
        "fuelLevel": 95,
        "driverId": driver_id,
    }
    state["ambulances"].append(new_amb)
    return new_amb


def _book_single(state: dict, payload: dict) -> dict:
    _prune_stale_drivers(state)
    pickup_lat = float(payload.get("pickupLat", 12.9716))
    pickup_lng = float(payload.get("pickupLng", 77.6105))
    nearest_dist = _ensure_dispatch_station_origin(state, pickup_lat, pickup_lng)
    if nearest_dist > 25:
        nearby_hosps = [h for h in state["hospitals"] if _haversine_km(float(h["lat"]), float(h["lng"]), pickup_lat, pickup_lng) <= 15.0]
        if len(nearby_hosps) < 3:
            _discover_and_add_hospitals_5km(state, pickup_lat, pickup_lng, radius_km=5.0)
            nearby_hosps = [h for h in state["hospitals"] if _haversine_km(float(h["lat"]), float(h["lng"]), pickup_lat, pickup_lng) <= 15.0]
        if not nearby_hosps:
            for idx, h in enumerate(state["hospitals"]):
                if not h.get("source"):
                    d_lat, d_lng = STATION_OFFSETS[(idx + 1) % len(STATION_OFFSETS)]
                    h["lat"] = round(pickup_lat - d_lat * 1.1, 5)
                    h["lng"] = round(pickup_lng - d_lng * 1.1, 5)

    hospital = _select_best_hospital(
        state["hospitals"],
        payload.get("emergencyType", "CARDIAC"),
        pickup_lat,
        pickup_lng,
        payload.get("preferredHospitalId"),
    )
    preferred_amb_type = str(payload.get("preferredAmbulanceType") or "").strip().upper() or None
    amb_type_selected = bool(preferred_amb_type)
    fleet = _hydrate_fleet(state)
    ranked = _evaluate_candidates(
        fleet,
        payload.get("emergencyType", "CARDIAC"),
        payload.get("severity", "CRITICAL"),
        pickup_lat,
        pickup_lng,
        preferred_amb_type=preferred_amb_type,
    )

    state["nextId"] += 1
    req_id = state["nextId"]

    cust_name = payload.get("customerName")
    cust_obj = _upsert_customer(
        state,
        customer_id=payload.get("customerId"),
        name=cust_name,
        phone=payload.get("customerPhone"),
        email=payload.get("customerEmail"),
    )
    customer_id = cust_obj["id"]

    now_iso = _now_iso()
    patient_name = cust_name if payload.get("bookingForSelf") else (payload.get("patientName") or cust_name)

    if not ranked:
        offline_ranked = _evaluate_candidates(
            fleet,
            payload.get("emergencyType", "CARDIAC"),
            payload.get("severity", "CRITICAL"),
            pickup_lat,
            pickup_lng,
            include_offline=True,
        )
        pref_driver_id = payload.get("preferredDriverId")
        target_cand = None
        if pref_driver_id not in (None, "", "null"):
            target_cand = next((c for c in offline_ranked if int(c["driverId"]) == int(pref_driver_id)), None)
        if not target_cand and offline_ranked:
            target_cand = offline_ranked[0]

        if not target_cand:
            state["nextId"] -= 1
            busy_count = sum(1 for d in state["drivers"] if d.get("status") == "ON_TRIP")
            return {
                "noDriversFound": True,
                "message": (
                    "All drivers are currently busy on active trips. Complete a trip in Driver Mode or add another driver."
                    if busy_count > 0
                    else "No standby drivers or available ambulances found."
                ),
            }

        auto_epoch = time.time() + AUTO_LOGIN_DELAY_SEC
        req = {
            "id": req_id,
            "customerId": customer_id,
            "customerName": cust_name,
            "customerPhone": payload.get("customerPhone"),
            "patientName": patient_name,
            "ambulanceId": None,
            "driverId": None,
            "hospitalId": hospital["id"] if hospital else None,
            "emergencyType": payload.get("emergencyType", "CARDIAC"),
            "severity": payload.get("severity", "CRITICAL"),
            "pickupLat": pickup_lat,
            "pickupLng": pickup_lng,
            "pickupAddress": payload.get("pickupAddress") or "Live GPS Coordinates",
            "patientNotes": payload.get("patientNotes") or "",
            "status": "REQUESTED",
            "estimatedDistanceKm": target_cand["distanceKm"],
            "estimatedEtaMinutes": target_cand["etaMinutes"],
            "standbyTargetDriverId": target_cand["driverId"],
            "standbyTargetDriverName": target_cand["driverName"],
            "standbyTargetVehicle": target_cand["vehicleNumber"],
            "standbyTargetAmbType": target_cand["ambulanceType"],
            "autoLoginSeconds": AUTO_LOGIN_DELAY_SEC,
            "autoLoginEpoch": auto_epoch,
            "autoLoginAt": datetime.fromtimestamp(auto_epoch, tz=timezone.utc).isoformat(),
            "autoLoggedIn": False,
            "ambulanceTypeSelected": amb_type_selected,
            "selectedAmbulanceType": preferred_amb_type,
            "routeConfirmedByDriver": False,
            "routeChangeCount": 0,
            "tripStartedAt": now_iso,
            "createdAt": now_iso,
        }
        state["requests"].insert(0, req)
        _save_state(state)
        return {
            "request": _hydrate_request(state, req),
            "xaiLog": None,
            "candidates": [],
            "queuedForAutoLogin": True,
        }

    winner = ranked[0]
    amb = next(a for a in state["ambulances"] if int(a["id"]) == int(winner["ambulanceId"]))
    amb["status"] = "DISPATCHED"
    drv_id = amb.get("driverId")
    if drv_id is not None:
        drv = next((d for d in state["drivers"] if int(d["id"]) == int(drv_id)), None)
        if drv:
            drv["status"] = "ON_TRIP"

    req = {
        "id": req_id,
        "customerId": customer_id,
        "customerName": cust_name,
        "customerPhone": payload.get("customerPhone"),
        "patientName": patient_name,
        "ambulanceId": amb["id"],
        "driverId": drv_id,
        "hospitalId": hospital["id"] if hospital else None,
        "emergencyType": payload.get("emergencyType", "CARDIAC"),
        "severity": payload.get("severity", "CRITICAL"),
        "pickupLat": pickup_lat,
        "pickupLng": pickup_lng,
        "pickupAddress": payload.get("pickupAddress") or "Live GPS Coordinates",
        "patientNotes": payload.get("patientNotes") or "",
        "status": "ASSIGNED",
        "estimatedDistanceKm": winner["distanceKm"],
        "estimatedEtaMinutes": winner["etaMinutes"],
        "initialPickupKm": winner["distanceKm"],
        "pickupLegKm": 0.0,
        "hospitalLegKm": 0.0,
        "distanceTravelledKm": 0.0,
        "lastAmbLat": amb["currentLat"],
        "lastAmbLng": amb["currentLng"],
        "dispatchOriginLat": amb["currentLat"],
        "dispatchOriginLng": amb["currentLng"],
        "dispatchOriginName": amb.get("baseLocationName") or "Specific Dispatch Base",
        "ambulanceTypeSelected": amb_type_selected,
        "selectedAmbulanceType": preferred_amb_type or amb.get("ambulanceType"),
        "routeConfirmedByDriver": False,
        "routeChangeCount": 0,
        "tripStartedAt": now_iso,
        "createdAt": now_iso,
    }
    _sync_ebill(state, req, is_final=False)
    amb["currentSpeedKmh"] = 0
    state["requests"].insert(0, req)

    if payload.get("isAccident"):
        state["nextId"] += 1
        state["accidents"].insert(0, {
            "id": state["nextId"],
            "emergencyRequestId": req_id,
            "locationDescription": req["pickupAddress"],
            "lat": pickup_lat,
            "lng": pickup_lng,
            "accidentType": f"{req['emergencyType']} Incident",
            "casualtiesCount": int(payload.get("casualtiesCount") or 1),
            "vehiclesInvolved": int(payload.get("vehiclesInvolved") or 1),
            "severity": req["severity"],
            "responderNotes": req["patientNotes"] or "Awaiting responder notes",
            "reportedAt": _now_iso(),
        })

    runner_up = (
        f" Outranked {ranked[1]['vehicleNumber']} ({ranked[1]['totalScore']}/100) on combined ETA & readiness."
        if len(ranked) > 1
        else ""
    )
    ml_label = winner.get("mlModel") or "Weighted XAI Heuristic"
    state["nextId"] += 1
    xai_log = {
        "id": state["nextId"],
        "emergencyRequestId": req_id,
        "selectedAmbulanceId": amb["id"],
        "totalScore": winner["totalScore"],
        "availabilityScore": winner["availabilityScore"],
        "etaScore": winner["etaScore"],
        "equipmentScore": winner["equipmentScore"],
        "estimatedEtaMinutes": winner["etaMinutes"],
        "estimatedDistanceKm": winner["distanceKm"],
        "matchedEquipment": ",".join(winner["matchedEquipment"]),
        "missingEquipment": ",".join(winner["missingEquipment"]),
        "shapContributions": winner.get("shapContributions"),
        "mlModel": ml_label,
        "explanationSummary": f"[{ml_label}] Selected {winner['vehicleNumber']} ({winner['ambulanceType']}) with {winner['totalScore']}/100 XAI confidence for {req['emergencyType']} ({req['severity']}). Availability {winner['availabilityScore']}/100, ETA {winner['etaMinutes']} min ({winner['distanceKm']} km, score {winner['etaScore']}/100), Equipment {winner['equipmentScore']}/100 ({len(winner['matchedEquipment'])}/{len(winner['matchedEquipment']) + len(winner['missingEquipment'])} required items matched).{runner_up}",
        "candidateBreakdownJson": json.dumps(ranked),
        "createdAt": _now_iso(),
    }
    state["xaiLogs"].insert(0, xai_log)
    _save_state(state)
    return {"request": _hydrate_request(state, req), "xaiLog": xai_log, "candidates": ranked}


def _process_pending_auto_logins(state: dict) -> bool:
    now = time.time()
    changed = False
    for req in state["requests"]:
        if req.get("status") != "REQUESTED":
            continue
        auto_epoch = req.get("autoLoginEpoch")
        if auto_epoch is None or now < float(auto_epoch):
            continue

        fleet = _hydrate_fleet(state)
        pickup_lat = float(req.get("pickupLat", 12.9716))
        pickup_lng = float(req.get("pickupLng", 77.6105))
        e_type = req.get("emergencyType", "CARDIAC")
        severity = req.get("severity", "CRITICAL")

        ranked_online = _evaluate_candidates(fleet, e_type, severity, pickup_lat, pickup_lng, include_offline=False)
        was_auto_logged = False
        if not ranked_online:
            target_drv_id = req.get("standbyTargetDriverId")
            target_drv = next(
                (d for d in state["drivers"] if target_drv_id is not None and int(d["id"]) == int(target_drv_id) and d.get("status") != "ON_TRIP"),
                None,
            )
            if target_drv is None:
                offline_ranked = _evaluate_candidates(fleet, e_type, severity, pickup_lat, pickup_lng, include_offline=True)
                if offline_ranked:
                    target_drv = next((d for d in state["drivers"] if int(d["id"]) == int(offline_ranked[0]["driverId"])), None)

            if target_drv is not None:
                target_drv["status"] = "ONLINE"
                _ensure_driver_linked_ambulance(state, int(target_drv["id"]))
                state.setdefault("heartbeats", {})[f"{target_drv['id']}_autologin"] = {
                    "driverId": int(target_drv["id"]),
                    "tabId": "autologin",
                    "lastSeen": now,
                    "autoLogin": True,
                }
                was_auto_logged = True
                fleet = _hydrate_fleet(state)
                ranked_online = _evaluate_candidates(fleet, e_type, severity, pickup_lat, pickup_lng, include_offline=False)

        if not ranked_online:
            continue

        target_drv_id = req.get("standbyTargetDriverId")
        winner = next(
            (c for c in ranked_online if target_drv_id is not None and int(c["driverId"]) == int(target_drv_id)),
            ranked_online[0],
        )
        amb = next(a for a in state["ambulances"] if int(a["id"]) == int(winner["ambulanceId"]))
        amb["status"] = "DISPATCHED"
        amb["currentSpeedKmh"] = 0
        drv_id = amb.get("driverId")
        drv = next((d for d in state["drivers"] if drv_id is not None and int(d["id"]) == int(drv_id)), None)
        if drv:
            drv["status"] = "ON_TRIP"

        req["ambulanceId"] = amb["id"]
        req["driverId"] = drv_id
        req["status"] = "ASSIGNED"
        req["estimatedDistanceKm"] = winner["distanceKm"]
        req["estimatedEtaMinutes"] = winner["etaMinutes"]
        req["initialPickupKm"] = winner["distanceKm"]
        req["pickupLegKm"] = 0.0
        req["hospitalLegKm"] = 0.0
        req["distanceTravelledKm"] = 0.0
        req["lastAmbLat"] = amb["currentLat"]
        req["lastAmbLng"] = amb["currentLng"]
        req["dispatchOriginLat"] = amb["currentLat"]
        req["dispatchOriginLng"] = amb["currentLng"]
        req["dispatchOriginName"] = amb.get("baseLocationName") or "Specific Dispatch Base"
        req["tripStartedAt"] = _now_iso()
        req["autoLoggedIn"] = was_auto_logged
        req["autoLoggedInAt"] = _now_iso() if was_auto_logged else None
        if was_auto_logged and drv:
            req["autoLoginNote"] = (
                f"Driver {drv['fullName']} missed manual login and was auto-logged in after {int(req.get('autoLoginSeconds') or AUTO_LOGIN_DELAY_SEC)}s standby timeout."
            )
        req.pop("autoLoginEpoch", None)
        _sync_ebill(state, req, is_final=False)

        ml_label = winner.get("mlModel") or "Weighted XAI Heuristic"
        prefix = "[AUTO-LOGIN STANDBY RESCUE] " if was_auto_logged else ""
        state["nextId"] += 1
        state["xaiLogs"].insert(0, {
            "id": state["nextId"],
            "emergencyRequestId": req["id"],
            "selectedAmbulanceId": amb["id"],
            "totalScore": winner["totalScore"],
            "availabilityScore": winner["availabilityScore"],
            "etaScore": winner["etaScore"],
            "equipmentScore": winner["equipmentScore"],
            "estimatedEtaMinutes": winner["etaMinutes"],
            "estimatedDistanceKm": winner["distanceKm"],
            "matchedEquipment": ",".join(winner["matchedEquipment"]),
            "missingEquipment": ",".join(winner["missingEquipment"]),
            "shapContributions": winner.get("shapContributions"),
            "mlModel": ml_label,
            "explanationSummary": f"{prefix}[{ml_label}] Dispatched {winner['vehicleNumber']} ({winner['ambulanceType']}) with {winner['totalScore']}/100 confidence (ETA {winner['etaMinutes']} min, {winner['distanceKm']} km).",
            "candidateBreakdownJson": json.dumps(ranked_online),
            "createdAt": _now_iso(),
        })
        changed = True

    if changed:
        _save_state(state)
    return changed


@shared_bp.get("/driver/list")
def get_drivers():
    with _state_lock:
        state = _load_state()
        _prune_stale_drivers(state)
        _process_pending_auto_logins(state)
        return jsonify(state["drivers"])


@shared_bp.post("/driver/login-session")
def driver_login_session():
    body = request.get_json(force=True) or {}
    email = str(body.get("email", "")).strip().lower()
    name = str(body.get("name", "")).strip()
    phone = str(body.get("phone", "")).strip()
    lic = str(body.get("licenseNumber", "")).strip()
    tab_id = str(body.get("tabId") or f"tab-{int(time.time() * 1000)}")
    raw_lat = body.get("lat")
    raw_lng = body.get("lng")
    reg_lat = float(raw_lat) if raw_lat not in (None, "", "null") else None
    reg_lng = float(raw_lng) if raw_lng not in (None, "", "null") else None

    with _state_lock:
        state = _load_state()
        _prune_stale_drivers(state)
        matched = next((d for d in state["drivers"] if str(d.get("email", "")).strip().lower() == email), None)
        if matched:
            if matched.get("status") != "ON_TRIP":
                matched["status"] = "ONLINE"
            linked_amb = _ensure_driver_linked_ambulance(state, int(matched["id"]), reg_lat, reg_lng)
            scan_lat = reg_lat if reg_lat is not None else float(linked_amb["currentLat"])
            scan_lng = reg_lng if reg_lng is not None else float(linked_amb["currentLng"])
            if reg_lat is not None and reg_lng is not None:
                matched["registrationLat"] = round(reg_lat, 5)
                matched["registrationLng"] = round(reg_lng, 5)
                if linked_amb.get("status") == "AVAILABLE" and not linked_amb.get("customBaseSpot"):
                    s_lat, s_lng = _station_offset_coords(reg_lat, reg_lng, max(0, int(linked_amb["id"]) - 1))
                    linked_amb["currentLat"] = s_lat
                    linked_amb["currentLng"] = s_lng
            added_hospitals = _discover_and_add_hospitals_5km(state, scan_lat, scan_lng, driver_id=int(matched["id"]), radius_km=5.0)
            state["heartbeats"][f"{matched['id']}_{tab_id}"] = {
                "driverId": int(matched["id"]),
                "tabId": tab_id,
                "lastSeen": time.time(),
            }
            _save_state(state)
            return jsonify({**matched, "addedHospitalsCount": len(added_hospitals), "discoveredHospitals": added_hospitals})

        state["nextId"] += 1
        drv_id = state["nextId"]
        scan_lat = reg_lat if reg_lat is not None else 12.9716
        scan_lng = reg_lng if reg_lng is not None else 77.5946
        new_drv = {
            "id": drv_id,
            "fullName": name or (email.split("@")[0] if email else f"Driver {drv_id}"),
            "phone": phone,
            "email": email,
            "licenseNumber": lic or f"DL-{drv_id}",
            "experienceYears": 2,
            "rating": 4.9,
            "status": "ONLINE",
            "registeredAt": _now_iso(),
            "isNewRegistration": True,
            "registrationLat": round(scan_lat, 5),
            "registrationLng": round(scan_lng, 5),
        }
        state["drivers"].append(new_drv)
        _ensure_driver_linked_ambulance(state, drv_id, scan_lat, scan_lng)
        added_hospitals = _discover_and_add_hospitals_5km(state, scan_lat, scan_lng, driver_id=drv_id, radius_km=5.0)
        state["heartbeats"][f"{drv_id}_{tab_id}"] = {
            "driverId": drv_id,
            "tabId": tab_id,
            "lastSeen": time.time(),
        }
        _save_state(state)
        return jsonify({**new_drv, "addedHospitalsCount": len(added_hospitals), "discoveredHospitals": added_hospitals})


@shared_bp.post("/driver/<int:driver_id>/heartbeat")
def driver_heartbeat(driver_id: int):
    body = request.get_json(force=True, silent=True) or {}
    tab_id = str(body.get("tabId") or "default")
    action = str(body.get("action") or "ping")

    with _state_lock:
        state = _load_state()
        hb = state.setdefault("heartbeats", {})
        drv = next((d for d in state["drivers"] if int(d["id"]) == driver_id), None)

        if action == "unregister":
            for k in list(hb.keys()):
                entry = hb[k]
                if int(entry.get("driverId", -1)) == driver_id and (not tab_id or entry.get("tabId") == tab_id):
                    del hb[k]
            still_active = any(int(e.get("driverId", -1)) == driver_id for e in hb.values())
            if not still_active and drv and drv.get("status") == "ONLINE":
                drv["status"] = "OFFLINE"
            _save_state(state)
            return jsonify({"ok": True, "status": drv.get("status") if drv else "OFFLINE"})

        if action == "register":
            if drv and drv.get("status") != "ON_TRIP":
                drv["status"] = "ONLINE"
            _ensure_driver_linked_ambulance(state, driver_id)
            hb[f"{driver_id}_{tab_id}"] = {"driverId": driver_id, "tabId": tab_id, "lastSeen": time.time()}
            _save_state(state)
            return jsonify({"ok": True, "status": drv.get("status") if drv else "ONLINE"})

        # Normal heartbeat ping: keep ONLINE unless driver explicitly clicked Go Offline
        if drv and drv.get("status") == "OFFLINE":
            return jsonify({"ok": True, "status": "OFFLINE"})
        hb[f"{driver_id}_{tab_id}"] = {"driverId": driver_id, "tabId": tab_id, "lastSeen": time.time()}
        _save_state(state)
        return jsonify({"ok": True, "status": drv.get("status") if drv else "ONLINE"})


@shared_bp.patch("/driver/<int:driver_id>/status")
def update_driver_status(driver_id: int):
    body = request.get_json(force=True) or {}
    status = str(body.get("status", "ONLINE"))
    tab_id = body.get("tabId")
    raw_lat = body.get("lat")
    raw_lng = body.get("lng")
    live_lat = float(raw_lat) if raw_lat not in (None, "", "null") else None
    live_lng = float(raw_lng) if raw_lng not in (None, "", "null") else None

    with _state_lock:
        state = _load_state()
        hb = state.setdefault("heartbeats", {})
        drv = next((d for d in state["drivers"] if int(d["id"]) == driver_id), None)
        if drv:
            drv["status"] = status
        if status == "OFFLINE":
            for k in list(hb.keys()):
                entry = hb[k]
                if int(entry.get("driverId", -1)) == driver_id and (not tab_id or entry.get("tabId") == tab_id):
                    del hb[k]
        elif status == "ONLINE":
            linked_amb = _ensure_driver_linked_ambulance(state, driver_id, live_lat, live_lng)
            if live_lat is not None and live_lng is not None and linked_amb and linked_amb.get("status") == "AVAILABLE" and not linked_amb.get("customBaseSpot"):
                s_lat, s_lng = _station_offset_coords(live_lat, live_lng, max(0, int(linked_amb["id"]) - 1))
                linked_amb["currentLat"] = s_lat
                linked_amb["currentLng"] = s_lng
            scan_lat = live_lat if live_lat is not None else float(linked_amb["currentLat"])
            scan_lng = live_lng if live_lng is not None else float(linked_amb["currentLng"])
            _discover_and_add_hospitals_5km(state, scan_lat, scan_lng, driver_id=driver_id, radius_km=5.0)
            key = f"{driver_id}_{tab_id or 'default'}"
            hb[key] = {"driverId": driver_id, "tabId": tab_id or "default", "lastSeen": time.time()}
        _save_state(state)
        return jsonify(drv or {"id": driver_id, "status": status})


@shared_bp.get("/driver/<int:driver_id>/dashboard")
def get_driver_dashboard(driver_id: int):
    with _state_lock:
        state = _load_state()
        _prune_stale_drivers(state)
        _process_pending_auto_logins(state)
        driver = next((d for d in state["drivers"] if int(d["id"]) == driver_id), None)
        ambulance = next((a for a in state["ambulances"] if a.get("driverId") == driver_id), None)
        if ambulance and driver:
            ambulance = {**ambulance, "driver": driver}
        assignments = [_hydrate_request(state, r) for r in state["requests"] if r.get("driverId") == driver_id]
        pending = []
        for r in state["requests"]:
            if r.get("status") == "REQUESTED":
                hyd = _hydrate_request(state, r)
                if ambulance:
                    dist = _haversine_km(float(ambulance["currentLat"]), float(ambulance["currentLng"]), float(r["pickupLat"]), float(r["pickupLng"]))
                    hyd["estimatedDistanceKm"] = dist
                    hyd["estimatedEtaMinutes"] = _estimate_eta_minutes(dist)
                pending.append(hyd)
        return jsonify({"driver": driver, "ambulance": ambulance, "assignments": assignments, "pendingRequests": pending})


@shared_bp.post("/driver/requests/<int:request_id>/accept")
def accept_request(request_id: int):
    driver_id = int(request.args.get("driverId", 0))
    with _state_lock:
        state = _load_state()
        req = next((r for r in state["requests"] if int(r["id"]) == request_id), None)
        drv = next((d for d in state["drivers"] if int(d["id"]) == driver_id), None)
        amb = next((a for a in state["ambulances"] if a.get("driverId") == driver_id), None)
        if req:
            if not req.get("driverId") and drv:
                req["driverId"] = drv["id"]
            if not req.get("ambulanceId") and amb:
                req["ambulanceId"] = amb["id"]
                amb["status"] = "DISPATCHED"
                dist = _haversine_km(float(amb["currentLat"]), float(amb["currentLng"]), float(req["pickupLat"]), float(req["pickupLng"]))
                req["estimatedDistanceKm"] = dist
                req["estimatedEtaMinutes"] = _estimate_eta_minutes(dist)
            if drv:
                drv["status"] = "ON_TRIP"
            req["status"] = "EN_ROUTE"
            req["tripStartedAt"] = _now_iso()
            req.pop("autoLoginEpoch", None)
            if amb:
                amb["currentSpeedKmh"] = amb.get("currentSpeedKmh") or 36
                req["lastAmbLat"] = amb["currentLat"]
                req["lastAmbLng"] = amb["currentLng"]
                req.setdefault("dispatchOriginLat", amb["currentLat"])
                req.setdefault("dispatchOriginLng", amb["currentLng"])
                req.setdefault("dispatchOriginName", amb.get("baseLocationName") or "Specific Dispatch Base")
                req["initialPickupKm"] = req.get("estimatedDistanceKm") or _haversine_km(float(amb["currentLat"]), float(amb["currentLng"]), float(req["pickupLat"]), float(req["pickupLng"]))
            _sync_ebill(state, req, is_final=False)
            _save_state(state)
            return jsonify(_hydrate_request(state, req))
        return jsonify({"error": "Request not found"}), 404


@shared_bp.post("/driver/requests/<int:request_id>/decline")
def decline_request(request_id: int):
    with _state_lock:
        state = _load_state()
        _prune_stale_drivers(state)
        req = next((r for r in state["requests"] if int(r["id"]) == request_id), None)
        if not req:
            return jsonify({"error": "Request not found"}), 404
        excluded = []
        if req.get("ambulanceId"):
            excluded.append(int(req["ambulanceId"]))
            old_amb = next((a for a in state["ambulances"] if int(a["id"]) == int(req["ambulanceId"])), None)
            if old_amb:
                old_amb["status"] = "AVAILABLE"
        if req.get("driverId"):
            old_drv = next((d for d in state["drivers"] if int(d["id"]) == int(req["driverId"])), None)
            if old_drv:
                old_drv["status"] = "ONLINE"

        ranked = _evaluate_candidates(_hydrate_fleet(state), req["emergencyType"], req["severity"], float(req["pickupLat"]), float(req["pickupLng"]), excluded)
        if ranked:
            nxt = ranked[0]
            amb = next(a for a in state["ambulances"] if int(a["id"]) == int(nxt["ambulanceId"]))
            amb["status"] = "DISPATCHED"
            req["ambulanceId"] = amb["id"]
            req["driverId"] = amb.get("driverId")
            if req["driverId"]:
                d = next((drv for drv in state["drivers"] if int(drv["id"]) == int(req["driverId"])), None)
                if d:
                    d["status"] = "ON_TRIP"
            req["status"] = "ASSIGNED"
            req["estimatedDistanceKm"] = nxt["distanceKm"]
            req["estimatedEtaMinutes"] = nxt["etaMinutes"]
            state["nextId"] += 1
            state["xaiLogs"].insert(0, {
                "id": state["nextId"],
                "emergencyRequestId": req["id"],
                "selectedAmbulanceId": amb["id"],
                "totalScore": nxt["totalScore"],
                "availabilityScore": nxt["availabilityScore"],
                "etaScore": nxt["etaScore"],
                "equipmentScore": nxt["equipmentScore"],
                "estimatedEtaMinutes": nxt["etaMinutes"],
                "estimatedDistanceKm": nxt["distanceKm"],
                "matchedEquipment": ",".join(nxt["matchedEquipment"]),
                "missingEquipment": ",".join(nxt["missingEquipment"]),
                "explanationSummary": f"Re-dispatched to {nxt['vehicleNumber']} ({nxt['ambulanceType']}) after decline — XAI confidence {nxt['totalScore']}/100, ETA {nxt['etaMinutes']} min.",
                "candidateBreakdownJson": json.dumps(ranked),
                "createdAt": _now_iso(),
            })
        else:
            req["ambulanceId"] = None
            req["driverId"] = None
            req["status"] = "REQUESTED"

        req["routeConfirmedByDriver"] = False
        req["selectedRouteIndex"] = None
        req["selectedRouteLabel"] = None
        req["selectedRouteData"] = None
        req["predictedRoutes"] = None
        req["previousRouteLabel"] = None
        req["routeChangeCount"] = 0
        _save_state(state)
        return jsonify({"request": _hydrate_request(state, req), "candidates": ranked})


@shared_bp.patch("/driver/requests/<int:request_id>/route")
def select_route(request_id: int):
    body = request.get_json(force=True) or {}
    with _state_lock:
        state = _load_state()
        req = next((r for r in state["requests"] if int(r["id"]) == request_id), None)
        if not req:
            return jsonify({"error": "Request not found"}), 404

        route_idx = body.get("routeIndex")
        route_label = body.get("routeLabel")
        prev_label = req.get("selectedRouteLabel") or (f"Route {req['selectedRouteIndex'] + 1}" if req.get("selectedRouteIndex") is not None else None)
        is_reallocation = bool(
            req.get("routeConfirmedByDriver")
            and (req.get("selectedRouteIndex") != route_idx or prev_label != route_label)
        )

        req["selectedRouteIndex"] = route_idx
        req["selectedRouteLabel"] = route_label
        req["selectedRouteData"] = body.get("selectedRoute")
        if isinstance(body.get("allRoutes"), list):
            req["predictedRoutes"] = body.get("allRoutes")
        req["routeLeg"] = body.get("routeLeg") or "TO_PICKUP"
        req["routeConfirmedByDriver"] = True
        req["routeUpdatedAt"] = _now_iso()
        if is_reallocation:
            req["routeChangeCount"] = int(req.get("routeChangeCount") or 0) + 1
            req["previousRouteLabel"] = prev_label
        elif not req.get("routeChangeCount"):
            req["routeChangeCount"] = 0
            req["previousRouteLabel"] = None

        selected_route = body.get("selectedRoute") or {}
        if selected_route.get("roadDistanceKm") is not None:
            req["estimatedDistanceKm"] = selected_route["roadDistanceKm"]
            if req["routeLeg"] == "TO_HOSPITAL":
                req["hospitalRouteDistanceKm"] = selected_route["roadDistanceKm"]
            else:
                req["pickupRouteDistanceKm"] = selected_route["roadDistanceKm"]
        elif body.get("estimatedDistanceKm") is not None:
            req["estimatedDistanceKm"] = body["estimatedDistanceKm"]

        if selected_route.get("predictedEtaMinutes") is not None:
            req["estimatedEtaMinutes"] = selected_route["predictedEtaMinutes"]
        elif body.get("estimatedEtaMinutes") is not None:
            req["estimatedEtaMinutes"] = body["estimatedEtaMinutes"]

        _sync_ebill(state, req, is_final=False)
        _save_state(state)
        return jsonify(_hydrate_request(state, req))


@shared_bp.patch("/driver/requests/<int:request_id>/bill/pay")
def pay_ebill(request_id: int):
    body = request.get_json(force=True, silent=True) or {}
    method = str(body.get("paymentMethod") or "UPI / Cash")
    with _state_lock:
        state = _load_state()
        req = next((r for r in state["requests"] if int(r["id"]) == request_id), None)
        if not req:
            return jsonify({"error": "Request not found"}), 404
        ebill = req.get("ebill") or _build_ebill(state, req, is_final=(req.get("status") == "COMPLETED"))
        ebill["paymentStatus"] = "PAID"
        ebill["paymentMethod"] = method
        ebill["paidAt"] = _now_iso()
        req["ebill"] = ebill
        _save_state(state)
        return jsonify(_hydrate_request(state, req))


@shared_bp.patch("/driver/requests/<int:request_id>/status")
def update_trip_status(request_id: int):
    body = request.get_json(force=True) or {}
    status = body.get("status")
    with _state_lock:
        state = _load_state()
        req = next((r for r in state["requests"] if int(r["id"]) == request_id), None)
        if not req:
            return jsonify({"error": "Request not found"}), 404
        req["status"] = status
        if status == "IN_TRANSIT_TO_HOSPITAL":
            req["routeConfirmedByDriver"] = False
            req["selectedRouteIndex"] = None
            req["selectedRouteLabel"] = None
            req["selectedRouteData"] = None
            req["predictedRoutes"] = None
            req["previousRouteLabel"] = None
            req["routeChangeCount"] = 0
            req["routeLeg"] = "TO_HOSPITAL"
        if status in ("ARRIVED", "COMPLETED", "CANCELLED"):
            amb = next((a for a in state["ambulances"] if a.get("id") == req.get("ambulanceId")), None)
            if amb:
                amb["currentSpeedKmh"] = 0
                if status in ("COMPLETED", "CANCELLED"):
                    amb["status"] = "AVAILABLE"
                    if amb.get("customBaseLat") is not None and amb.get("customBaseLng") is not None:
                        amb["currentLat"] = amb["customBaseLat"]
                        amb["currentLng"] = amb["customBaseLng"]
        if status in ("COMPLETED", "CANCELLED"):
            drv = next((d for d in state["drivers"] if d.get("id") == req.get("driverId")), None)
            if drv:
                drv["status"] = "ONLINE"
        if status == "COMPLETED":
            req["completedAt"] = _now_iso()
            req["ambulanceTypeSelected"] = True
            _sync_ebill(state, req, is_final=True)
            req["distanceTravelledKm"] = req["ebill"]["totalKmTravelled"]
        else:
            _sync_ebill(state, req, is_final=False)
        _save_state(state)
        return jsonify(_hydrate_request(state, req))


@shared_bp.post("/driver/gps")
def push_gps():
    body = request.get_json(force=True) or {}
    with _state_lock:
        state = _load_state()
        amb_id = int(body.get("ambulanceId", 0))
        lat = float(body.get("lat", 0))
        lng = float(body.get("lng", 0))
        amb = next((a for a in state["ambulances"] if int(a["id"]) == amb_id), None)
        if amb:
            amb["currentLat"] = lat
            amb["currentLng"] = lng
            if body.get("isCustomBase"):
                amb["customBaseSpot"] = True
                amb["customBaseLat"] = lat
                amb["customBaseLng"] = lng
                if body.get("baseLabel"):
                    amb["baseLocationName"] = str(body["baseLabel"]).strip()
            if body.get("speedKmh") is not None:
                amb["currentSpeedKmh"] = round(float(body.get("speedKmh", 0)), 1)

        active_req = None
        if body.get("emergencyRequestId"):
            req_id = int(body["emergencyRequestId"])
            active_req = next((r for r in state["requests"] if int(r["id"]) == req_id), None)
            if active_req:
                prev_lat = active_req.get("lastAmbLat")
                prev_lng = active_req.get("lastAmbLng")
                if prev_lat is not None and prev_lng is not None:
                    step_km = _haversine_km(float(prev_lat), float(prev_lng), lat, lng)
                    if 0 < step_km < 25:
                        if active_req.get("status") == "IN_TRANSIT_TO_HOSPITAL":
                            active_req["hospitalLegKm"] = round(float(active_req.get("hospitalLegKm") or 0.0) + step_km, 2)
                        else:
                            active_req["pickupLegKm"] = round(float(active_req.get("pickupLegKm") or 0.0) + step_km, 2)
                        active_req["distanceTravelledKm"] = round(
                            float(active_req.get("pickupLegKm") or 0.0) + float(active_req.get("hospitalLegKm") or 0.0), 2
                        )
                active_req["lastAmbLat"] = lat
                active_req["lastAmbLng"] = lng

                hosp = next((h for h in state["hospitals"] if h.get("id") == active_req.get("hospitalId")), None)
                if active_req.get("status") in ("ASSIGNED", "EN_ROUTE"):
                    dist_pickup = _haversine_km(lat, lng, float(active_req["pickupLat"]), float(active_req["pickupLng"]))
                    if dist_pickup < 0.15 and hosp is not None:
                        active_req["status"] = "IN_TRANSIT_TO_HOSPITAL"
                        active_req["arrivedAtPickupAt"] = _now_iso()
                        active_req["tripStartedAt"] = _now_iso()
                        active_req["routeConfirmedByDriver"] = False
                        active_req["selectedRouteIndex"] = None
                        active_req["selectedRouteLabel"] = None
                        active_req["selectedRouteData"] = None
                        active_req["predictedRoutes"] = None
                        active_req["previousRouteLabel"] = None
                        active_req["routeChangeCount"] = 0
                        active_req["routeLeg"] = "TO_HOSPITAL"
                        if amb:
                            amb["currentSpeedKmh"] = 0

                to_hosp = active_req.get("status") == "IN_TRANSIT_TO_HOSPITAL" and hosp is not None
                target_lat = float(hosp["lat"]) if to_hosp else float(active_req["pickupLat"])
                target_lng = float(hosp["lng"]) if to_hosp else float(active_req["pickupLng"])
                dist = _haversine_km(lat, lng, target_lat, target_lng)
                active_req["estimatedDistanceKm"] = dist
                sel = active_req.get("selectedRouteData") or {}
                if sel.get("roadDistanceKm") and sel.get("predictedEtaMinutes"):
                    ratio = min(1.0, max(0.08, dist / float(sel["roadDistanceKm"])))
                    active_req["estimatedEtaMinutes"] = max(1, int(round(float(sel["predictedEtaMinutes"]) * ratio)))
                else:
                    active_req["estimatedEtaMinutes"] = _estimate_eta_minutes(dist)
                _sync_ebill(state, active_req, is_final=False)
        _save_state(state)
        return jsonify({"ok": True, "activeRequest": _hydrate_request(state, active_req) if active_req else None})


@shared_bp.patch("/customer/bookings/<int:request_id>/ambulance-type")
def select_booking_ambulance_type(request_id: int):
    body = request.get_json(force=True) or {}
    amb_type = str(body.get("ambulanceType") or "").strip().upper()
    if amb_type not in AMBULANCE_TARIFF:
        return jsonify({"error": "Invalid ambulance type"}), 400
    with _state_lock:
        state = _load_state()
        req = next((r for r in state["requests"] if int(r["id"]) == int(request_id)), None)
        if not req:
            return jsonify({"error": "Request not found"}), 404

        req["ambulanceTypeSelected"] = True
        req["selectedAmbulanceType"] = amb_type
        tariffs = state.get("tariffs") or AMBULANCE_TARIFF
        tier_equip = (tariffs.get(amb_type) or AMBULANCE_TARIFF[amb_type]).get("defaultEquipment", "")

        cur_amb = next((a for a in state["ambulances"] if req.get("ambulanceId") is not None and int(a["id"]) == int(req["ambulanceId"])), None)
        if req.get("status") == "ASSIGNED" and (not cur_amb or cur_amb.get("ambulanceType") != amb_type):
            drivers_by_id = {int(d["id"]): d for d in state["drivers"]}
            matching_avail = next(
                (
                    a
                    for a in state["ambulances"]
                    if a.get("ambulanceType") == amb_type
                    and a.get("status") == "AVAILABLE"
                    and a.get("driverId") is not None
                    and drivers_by_id.get(int(a["driverId"]), {}).get("status") == "ONLINE"
                ),
                None,
            )
            if matching_avail:
                if cur_amb:
                    cur_amb["status"] = "AVAILABLE"
                    if cur_amb.get("driverId") in drivers_by_id:
                        drivers_by_id[int(cur_amb["driverId"])]["status"] = "ONLINE"
                matching_avail["status"] = "DISPATCHED"
                new_drv_id = int(matching_avail["driverId"])
                drivers_by_id[new_drv_id]["status"] = "ON_TRIP"
                req["ambulanceId"] = matching_avail["id"]
                req["driverId"] = new_drv_id
                req["lastAmbLat"] = matching_avail["currentLat"]
                req["lastAmbLng"] = matching_avail["currentLng"]
                req["dispatchOriginLat"] = matching_avail["currentLat"]
                req["dispatchOriginLng"] = matching_avail["currentLng"]
                req["dispatchOriginName"] = matching_avail.get("baseLocationName") or "Specific Dispatch Base"
                dist = _haversine_km(float(matching_avail["currentLat"]), float(matching_avail["currentLng"]), float(req["pickupLat"]), float(req["pickupLng"]))
                req["estimatedDistanceKm"] = dist
                req["estimatedEtaMinutes"] = _estimate_eta_minutes(dist)
                cur_amb = matching_avail

        if cur_amb and cur_amb.get("ambulanceType") != amb_type:
            cur_amb["ambulanceType"] = amb_type
            if tier_equip:
                cur_amb["equipmentList"] = tier_equip

        _sync_ebill(state, req, is_final=(req.get("status") == "COMPLETED"))
        _save_state(state)
        return jsonify({"request": _hydrate_request(state, req)})


@shared_bp.post("/customer/bookings")
def book_single():
    payload = request.get_json(force=True) or {}
    with _state_lock:
        state = _load_state()
        return jsonify(_book_single(state, payload))


@shared_bp.post("/customer/bookings/bulk")
def book_bulk():
    payload = request.get_json(force=True) or {}
    requested_count = max(1, int(payload.get("ambulanceCount") or 1))
    with _state_lock:
        state = _load_state()
        if requested_count == 1:
            single = _book_single(state, payload)
            if single.get("noDriversFound"):
                return jsonify(single)
            return jsonify({
                "requestedCount": 1,
                "dispatchedCount": 1 if single.get("request", {}).get("ambulance") else 0,
                "unfulfilledCount": 0 if single.get("request", {}).get("ambulance") else 1,
                "bookings": [single] if single.get("request") else [],
                "escalatedToAdmin": False,
            })

        bookings = []
        for idx in range(requested_count):
            unit_payload = {
                **payload,
                "patientName": payload.get("customerName") if payload.get("bookingForSelf") else f"{payload.get('patientName') or 'Mass Casualty Patient'} #{idx + 1}",
                "isAccident": idx == 0,
                "casualtiesCount": payload.get("casualtiesCount") or requested_count,
            }
            res = _book_single(state, unit_payload)
            if res.get("noDriversFound"):
                break
            if res.get("request"):
                bookings.append(res)

        if not bookings:
            return jsonify({
                "noDriversFound": True,
                "requestedCount": requested_count,
                "dispatchedCount": 0,
                "unfulfilledCount": requested_count,
                "message": f"No drivers found. {requested_count} ambulances were requested, but 0 ambulance drivers are currently logged in.",
            })

        unfulfilled = max(0, requested_count - len(bookings))
        if len(state["hospitals"]) > 1:
            for idx, b in enumerate(bookings):
                stored = next((r for r in state["requests"] if r["id"] == b["request"]["id"]), None)
                hosp = state["hospitals"][idx % len(state["hospitals"])]
                if stored and hosp:
                    stored["hospitalId"] = hosp["id"]
                    b["request"]["hospital"] = hosp

        if unfulfilled > 0:
            state["nextId"] += 1
            state["accidents"].insert(0, {
                "id": state["nextId"],
                "emergencyRequestId": bookings[0]["request"]["id"],
                "locationDescription": payload.get("pickupAddress") or f"Mass Casualty ({payload.get('pickupLat')}, {payload.get('pickupLng')})",
                "lat": float(payload.get("pickupLat", 12.9716)),
                "lng": float(payload.get("pickupLng", 77.6105)),
                "accidentType": f"Mass-Casualty Bulk Request ({requested_count} Ambulances)",
                "casualtiesCount": int(payload.get("casualtiesCount") or requested_count),
                "vehiclesInvolved": int(payload.get("vehiclesInvolved") or 1),
                "severity": "CRITICAL",
                "responderNotes": f"Dispatched {len(bookings)}/{requested_count} online units; {unfulfilled} additional ambulances escalated to Admin & Mutual-Aid.",
                "reportedAt": _now_iso(),
            })
        _save_state(state)
        return jsonify({
            "requestedCount": requested_count,
            "dispatchedCount": len(bookings),
            "unfulfilledCount": unfulfilled,
            "bookings": bookings,
            "escalatedToAdmin": unfulfilled > 0,
        })


@shared_bp.post("/customer/escalate")
def escalate_mass_casualty():
    payload = request.get_json(force=True) or {}
    requested_count = max(2, int(payload.get("ambulanceCount") or 10))
    with _state_lock:
        state = _load_state()
        state["nextId"] += 1
        req_id = state["nextId"]
        cust_obj = _upsert_customer(
            state,
            customer_id=payload.get("customerId"),
            name=payload.get("customerName"),
            phone=payload.get("customerPhone"),
            email=payload.get("customerEmail"),
        )
        req = {
            "id": req_id,
            "customerId": cust_obj["id"],
            "customerName": payload.get("customerName"),
            "customerPhone": payload.get("customerPhone"),
            "patientName": payload.get("patientName") or f"Mass Casualty ({requested_count} Units Needed)",
            "ambulanceId": None,
            "driverId": None,
            "hospitalId": state["hospitals"][0]["id"] if state["hospitals"] else None,
            "emergencyType": payload.get("emergencyType") or "TRAUMA",
            "severity": "CRITICAL",
            "pickupLat": float(payload.get("pickupLat", 12.9716)),
            "pickupLng": float(payload.get("pickupLng", 77.6105)),
            "pickupAddress": payload.get("pickupAddress") or "Live GPS Coordinates",
            "patientNotes": f"MASS-CASUALTY ADMIN ESCALATION ({requested_count} ambulances requested, 0 drivers online): {payload.get('patientNotes') or ''}",
            "status": "REQUESTED",
            "estimatedDistanceKm": None,
            "estimatedEtaMinutes": None,
            "createdAt": _now_iso(),
        }
        state["requests"].insert(0, req)
        state["nextId"] += 1
        state["accidents"].insert(0, {
            "id": state["nextId"],
            "emergencyRequestId": req_id,
            "locationDescription": req["pickupAddress"],
            "lat": req["pickupLat"],
            "lng": req["pickupLng"],
            "accidentType": f"Mass-Casualty Alert ({requested_count} Ambulances Needed)",
            "casualtiesCount": int(payload.get("casualtiesCount") or requested_count),
            "vehiclesInvolved": int(payload.get("vehiclesInvolved") or 2),
            "severity": "CRITICAL",
            "responderNotes": "Escalated to Admin Command Center — awaiting online drivers / mutual-aid fleet.",
            "reportedAt": _now_iso(),
        })
        _save_state(state)
        return jsonify({"escalated": True, "request": _hydrate_request(state, req)})


@shared_bp.get("/customer/bookings/<int:request_id>")
def get_booking(request_id: int):
    with _state_lock:
        state = _load_state()
        _process_pending_auto_logins(state)
        req = next((r for r in state["requests"] if int(r["id"]) == request_id), None)
        if not req:
            return jsonify({"error": "Not found"}), 404
        xai_log = next((l for l in state["xaiLogs"] if int(l.get("emergencyRequestId", -1)) == request_id), None)
        candidates = []
        if xai_log and xai_log.get("candidateBreakdownJson"):
            try:
                candidates = json.loads(xai_log["candidateBreakdownJson"])
            except Exception:
                candidates = []
        return jsonify({"request": _hydrate_request(state, req), "xaiLog": xai_log, "candidates": candidates})


@shared_bp.post("/customer/login-session")
def customer_login_session():
    body = request.get_json(force=True) or {}
    with _state_lock:
        state = _load_state()
        cust = _upsert_customer(
            state,
            customer_id=body.get("customerId"),
            name=body.get("name") or body.get("fullName"),
            phone=body.get("phone"),
            email=body.get("email"),
        )
        _save_state(state)
        return jsonify(cust)


@shared_bp.patch("/customer/<int:customer_id>")
def update_customer_profile(customer_id: int):
    body = request.get_json(force=True) or {}
    with _state_lock:
        state = _load_state()
        cust = next((c for c in state["customers"] if int(c["id"]) == customer_id), None)
        if not cust:
            cust = _upsert_customer(
                state,
                name=body.get("fullName"),
                phone=body.get("phone"),
                email=body.get("email"),
                blood_group=body.get("bloodGroup"),
                ec_name=body.get("emergencyContactName"),
                ec_phone=body.get("emergencyContactPhone"),
            )
        else:
            for k in ("fullName", "phone", "email", "bloodGroup", "emergencyContactName", "emergencyContactPhone"):
                if body.get(k) not in (None, ""):
                    cust[k] = body[k]
        _save_state(state)
        return jsonify(cust)


@shared_bp.patch("/driver/<int:driver_id>")
def update_driver_profile(driver_id: int):
    body = request.get_json(force=True) or {}
    with _state_lock:
        state = _load_state()
        drv = next((d for d in state["drivers"] if int(d["id"]) == driver_id), None)
        if not drv:
            return jsonify({"error": "Driver not found"}), 404
        for k in ("fullName", "phone", "email", "licenseNumber"):
            if body.get(k) not in (None, ""):
                drv[k] = body[k]
        if body.get("experienceYears") is not None:
            drv["experienceYears"] = int(body["experienceYears"])
        _save_state(state)
        return jsonify(drv)


@shared_bp.get("/customer/hospitals")
@shared_bp.get("/admin/hospitals")
def get_hospitals():
    with _state_lock:
        return jsonify(_load_state()["hospitals"])


@shared_bp.get("/admin/overview")
def get_admin_overview():
    with _state_lock:
        state = _load_state()
        _prune_stale_drivers(state)
        _process_pending_auto_logins(state)
        reqs = state["requests"]
        drivers_by_id = {int(d["id"]): d for d in state["drivers"]}
        avail = sum(
            1 for a in state["ambulances"]
            if a.get("status") == "AVAILABLE"
            and a.get("driverId") is not None
            and drivers_by_id.get(int(a["driverId"]), {}).get("status") == "ONLINE"
        )
        disp = sum(1 for a in state["ambulances"] if a.get("status") == "DISPATCHED")
        active = sum(1 for r in reqs if r.get("status") not in ("COMPLETED", "CANCELLED"))
        etas = [r["estimatedEtaMinutes"] for r in reqs if isinstance(r.get("estimatedEtaMinutes"), (int, float))]
        avg_eta = round(sum(etas) / len(etas), 1) if etas else 0
        return jsonify({
            "totalAmbulances": len(state["ambulances"]),
            "availableAmbulances": avail,
            "dispatchedAmbulances": disp,
            "activeEmergencies": active,
            "totalBookings": len(reqs),
            "averageEtaMinutes": avg_eta,
            "totalDrivers": len(state["drivers"]),
            "totalHospitals": len(state["hospitals"]),
            "totalAccidents": len(state["accidents"]),
        })


@shared_bp.get("/tariffs")
@shared_bp.get("/admin/tariffs")
def get_tariffs():
    with _state_lock:
        state = _load_state()
        return jsonify(state.get("tariffs") or AMBULANCE_TARIFF)


@shared_bp.put("/admin/tariffs")
def update_tariffs():
    payload = request.get_json(force=True) or {}
    incoming = payload.get("tariffs") if isinstance(payload.get("tariffs"), dict) else payload
    apply_equipment = bool(payload.get("applyEquipmentToExisting", False))
    with _state_lock:
        state = _load_state()
        tariffs = state.setdefault("tariffs", {k: dict(v) for k, v in AMBULANCE_TARIFF.items()})
        for amb_type, vals in incoming.items():
            if amb_type not in AMBULANCE_TARIFF or not isinstance(vals, dict):
                continue
            cur = tariffs.setdefault(amb_type, dict(AMBULANCE_TARIFF[amb_type]))
            if vals.get("baseFare") not in (None, ""):
                cur["baseFare"] = max(0, int(float(vals["baseFare"])))
            if vals.get("ratePerKm") not in (None, ""):
                cur["ratePerKm"] = max(0, int(float(vals["ratePerKm"])))
            if vals.get("defaultEquipment") is not None:
                cur["defaultEquipment"] = str(vals["defaultEquipment"]).strip()
            if vals.get("label"):
                cur["label"] = str(vals["label"]).strip()
        if apply_equipment:
            for amb in state["ambulances"]:
                t_key = amb.get("ambulanceType")
                if t_key in tariffs and tariffs[t_key].get("defaultEquipment"):
                    amb["equipmentList"] = tariffs[t_key]["defaultEquipment"]
        # Refresh estimated E-Bills on open trips to reflect updated rates
        for req in state["requests"]:
            if req.get("status") not in ("COMPLETED", "CANCELLED"):
                req["ebill"] = _build_ebill(state, req, is_final=False)
        _save_state(state)
        return jsonify({"tariffs": tariffs, "appliedEquipmentToExisting": apply_equipment})


@shared_bp.get("/admin/ambulances")
def get_admin_ambulances():
    with _state_lock:
        return jsonify(_hydrate_fleet(_load_state()))


@shared_bp.post("/admin/ambulances")
def create_ambulance():
    payload = request.get_json(force=True) or {}
    with _state_lock:
        state = _load_state()
        state["nextId"] += 1
        amb_type = payload.get("ambulanceType") or "ALS"
        tier = (state.get("tariffs") or {}).get(amb_type) or AMBULANCE_TARIFF.get(amb_type, AMBULANCE_TARIFF["ALS"])
        equip = str(payload.get("equipmentList") or "").strip() or tier.get("defaultEquipment", "")
        item = {
            "id": state["nextId"],
            "status": payload.get("status") or "AVAILABLE",
            "currentLat": float(payload["currentLat"]) if payload.get("currentLat") not in (None, "") else 12.9716,
            "currentLng": float(payload["currentLng"]) if payload.get("currentLng") not in (None, "") else 77.5946,
            "fuelLevel": int(payload["fuelLevel"]) if payload.get("fuelLevel") not in (None, "") else 95,
            **{k: v for k, v in payload.items() if k not in ("currentLat", "currentLng", "fuelLevel")},
            "ambulanceType": amb_type,
            "equipmentList": equip,
        }
        if payload.get("baseFare") not in (None, "", "null"):
            item["baseFare"] = int(float(payload["baseFare"]))
        else:
            item.pop("baseFare", None)
        if payload.get("ratePerKm") not in (None, "", "null"):
            item["ratePerKm"] = int(float(payload["ratePerKm"]))
        else:
            item.pop("ratePerKm", None)
        state["ambulances"].append(item)
        _save_state(state)
        return jsonify(item)


@shared_bp.put("/admin/ambulances/<int:amb_id>")
def update_ambulance(amb_id: int):
    payload = request.get_json(force=True) or {}
    with _state_lock:
        state = _load_state()
        amb = next((a for a in state["ambulances"] if int(a["id"]) == int(amb_id)), None)
        if not amb:
            return jsonify({"error": "Ambulance not found"}), 404
        if payload.get("vehicleNumber"):
            amb["vehicleNumber"] = str(payload["vehicleNumber"]).strip()
        if payload.get("ambulanceType"):
            amb["ambulanceType"] = str(payload["ambulanceType"]).strip()
        if payload.get("equipmentList") is not None:
            amb["equipmentList"] = str(payload["equipmentList"]).strip()
        if payload.get("status"):
            amb["status"] = str(payload["status"]).strip()
        if payload.get("fuelLevel") not in (None, ""):
            amb["fuelLevel"] = int(float(payload["fuelLevel"]))
        if "baseFare" in payload:
            if payload["baseFare"] in (None, "", "null"):
                amb.pop("baseFare", None)
            else:
                amb["baseFare"] = max(0, int(float(payload["baseFare"])))
        if "ratePerKm" in payload:
            if payload["ratePerKm"] in (None, "", "null"):
                amb.pop("ratePerKm", None)
            else:
                amb["ratePerKm"] = max(0, int(float(payload["ratePerKm"])))
        for req in state["requests"]:
            if req.get("ambulanceId") is not None and int(req["ambulanceId"]) == int(amb_id) and req.get("status") not in ("COMPLETED", "CANCELLED"):
                req["ebill"] = _build_ebill(state, req, is_final=False)
        _save_state(state)
        return jsonify(amb)


@shared_bp.get("/admin/drivers")
def get_admin_drivers():
    with _state_lock:
        state = _load_state()
        _prune_stale_drivers(state)
        _process_pending_auto_logins(state)
        return jsonify(state["drivers"])


@shared_bp.post("/admin/drivers")
def create_driver():
    payload = request.get_json(force=True) or {}
    raw_lat = payload.get("lat")
    raw_lng = payload.get("lng")
    reg_lat = float(raw_lat) if raw_lat not in (None, "", "null") else 12.9716
    reg_lng = float(raw_lng) if raw_lng not in (None, "", "null") else 77.5946
    with _state_lock:
        state = _load_state()
        state["nextId"] += 1
        drv_id = state["nextId"]
        item = {
            "id": drv_id,
            "rating": 4.85,
            "status": "OFFLINE",
            "registeredAt": _now_iso(),
            "isNewRegistration": True,
            "registrationLat": round(reg_lat, 5),
            "registrationLng": round(reg_lng, 5),
            **payload,
        }
        state["drivers"].append(item)
        _ensure_driver_linked_ambulance(state, drv_id, reg_lat, reg_lng)
        added = _discover_and_add_hospitals_5km(state, reg_lat, reg_lng, driver_id=drv_id, radius_km=5.0)
        _save_state(state)
        return jsonify({**item, "addedHospitalsCount": len(added), "discoveredHospitals": added})


@shared_bp.post("/admin/hospitals/discover")
def discover_nearby_hospitals():
    body = request.get_json(force=True, silent=True) or {}
    lat = float(body.get("lat") or 12.9716)
    lng = float(body.get("lng") or 77.5946)
    radius_km = float(body.get("radiusKm") or 5.0)
    driver_id = body.get("driverId")
    with _state_lock:
        state = _load_state()
        added = _discover_and_add_hospitals_5km(state, lat, lng, driver_id=driver_id, radius_km=radius_km)
        _save_state(state)
        return jsonify({"addedCount": len(added), "addedHospitals": added, "totalHospitals": len(state["hospitals"])})


@shared_bp.get("/admin/customers")
def get_admin_customers():
    with _state_lock:
        return jsonify(_load_state()["customers"])


@shared_bp.get("/admin/requests")
def get_admin_requests():
    with _state_lock:
        state = _load_state()
        _process_pending_auto_logins(state)
        return jsonify([_hydrate_request(state, r) for r in state["requests"]])


@shared_bp.get("/admin/accidents")
def get_admin_accidents():
    with _state_lock:
        return jsonify(_load_state()["accidents"])


@shared_bp.get("/admin/xai-logs")
def get_admin_xai_logs():
    with _state_lock:
        state = _load_state()
        ambs = {int(a["id"]): a for a in state["ambulances"]}
        return jsonify([
            {**l, "selectedAmbulance": ambs.get(int(l.get("selectedAmbulanceId", -1)))}
            for l in state["xaiLogs"]
        ])


@shared_bp.post("/admin/hospitals")
def create_hospital():
    payload = request.get_json(force=True) or {}
    with _state_lock:
        state = _load_state()
        state["nextId"] += 1
        item = {"id": state["nextId"], **payload}
        state["hospitals"].append(item)
        _save_state(state)
        return jsonify(item)

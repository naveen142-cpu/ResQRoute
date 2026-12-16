"""
ResQRoute ML + SHAP Inference Microservice (Flask)
Runs on port 5001 and serves:
- POST /predict-route: RandomForestClassifier traffic prediction + GradientBoostingRegressor ETA
- POST /score-dispatch: GradientBoostingRegressor dispatch score + SHAP TreeExplainer values
"""
import json
from datetime import datetime
from pathlib import Path
import joblib
import numpy as np
import pandas as pd
import shap
from flask import Flask, jsonify, request
from flask_cors import CORS
from shared_api import init_ml_models, shared_bp

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"

traffic_clf = joblib.load(MODELS_DIR / "traffic_classifier.joblib")
eta_reg = joblib.load(MODELS_DIR / "eta_regressor.joblib")
dispatch_scorer = joblib.load(MODELS_DIR / "dispatch_scorer.joblib")
shap_explainer = shap.TreeExplainer(dispatch_scorer)

with open(MODELS_DIR / "metrics.json", "r", encoding="utf-8") as f:
    MODEL_METRICS = json.load(f)

app = Flask(__name__)
CORS(app)
init_ml_models(dispatch_scorer, shap_explainer)
app.register_blueprint(shared_bp)

SPEED_BY_LEVEL = {"CLEAR": 46, "MODERATE": 28, "HEAVY": 16}
DELAY_PER_KM = {"CLEAR": 0.0, "MODERATE": 0.65, "HEAVY": 1.45}


def _hash_prior(lat: float, lng: float, idx: int) -> float:
    raw = abs(np.sin(lat * 127.1 + lng * 311.7 + idx * 17.3) * 43758.5453)
    return float(raw - np.floor(raw))


@app.get("/health")
def health():
    return jsonify(
        {
            "status": "ok",
            "models": [
                "RandomForestClassifier (Traffic Congestion)",
                "GradientBoostingRegressor (Traffic-Aware ETA)",
                "GradientBoostingRegressor + SHAP TreeExplainer (XAI Dispatch)",
            ],
            "metrics": MODEL_METRICS,
        }
    )


@app.post("/predict-route")
def predict_route():
    body = request.get_json(force=True) or {}
    segments = body.get("segments", [])
    road_distance_km = float(body.get("roadDistanceKm", 1.0))
    severity = str(body.get("severity", "CRITICAL")).upper()
    siren_priority = 3 if severity == "CRITICAL" else (2 if severity == "HIGH" else 1)

    now = datetime.now()
    hour = int(body.get("hourOfDay", now.hour))
    is_weekend = 1 if now.weekday() >= 5 else 0

    if not segments:
        return jsonify({"error": "No road segments provided"}), 400

    rows = []
    corridor_bias = float(body.get("corridorBias", 0.0))
    for idx, seg in enumerate(segments):
        street = str(seg.get("streetName", ""))
        lower = street.lower()
        mid_lat = float(seg.get("midLat", 12.97))
        mid_lng = float(seg.get("midLng", 77.59))
        seg_dist = float(seg.get("distanceKm", 0.5))
        base_prior = _hash_prior(mid_lat, mid_lng, idx)
        # Blend geographic hash with corridor congestion level so alternate/city arterials reflect real traffic
        adjusted_prior = min(0.99, max(0.05, base_prior * 0.75 + corridor_bias + (0.18 if idx % 3 == 1 else 0.0)))
        rows.append(
            {
                "hour_of_day": hour,
                "is_weekend": is_weekend,
                "is_junction": 1 if ("junction" in lower or "circle" in lower or "cross" in lower or (corridor_bias > 0.2 and idx % 2 == 1)) else 0,
                "is_flyover": 1 if ("flyover" in lower or "bridge" in lower or "highway" in lower or "road" in lower) else 0,
                "is_arterial": 1 if ("road" in lower or "avenue" in lower or "ring" in lower or "street" in lower) else 0,
                "seg_distance_km": seg_dist,
                "prior_density": round(adjusted_prior, 3),
            }
        )

    X_seg = pd.DataFrame(rows)
    preds = traffic_clf.predict(X_seg)
    probs = traffic_clf.predict_proba(X_seg)
    classes = list(traffic_clf.classes_)

    enriched_segments = []
    traffic_zones = []
    heavy_count = 0
    moderate_count = 0
    total_delay = 0.0

    for idx, seg in enumerate(segments):
        level = str(preds[idx])
        confidence = float(probs[idx][classes.index(level)])
        seg_dist = float(seg.get("distanceKm", 0.5))
        delay = round(seg_dist * DELAY_PER_KM[level], 1)
        total_delay += delay
        if level == "HEAVY":
            heavy_count += 1
        elif level == "MODERATE":
            moderate_count += 1

        enriched_segments.append(
            {
                **seg,
                "level": level,
                "confidence": round(confidence * 100, 1),
                "speedKmh": SPEED_BY_LEVEL[level],
                "delayMin": int(round(delay)),
            }
        )

        if level in ("HEAVY", "MODERATE"):
            traffic_zones.append(
                {
                    "id": f"zone-{idx}",
                    "lat": float(seg.get("midLat", 12.97)),
                    "lng": float(seg.get("midLng", 77.59)),
                    "radiusMeters": 240 if level == "HEAVY" else 170,
                    "level": level,
                    "areaName": seg.get("streetName", f"Corridor {idx + 1}"),
                    "delayMin": max(1, int(round(delay))),
                }
            )

    X_eta = pd.DataFrame(
        [
            {
                "road_distance_km": road_distance_km,
                "hour_of_day": hour,
                "is_weekend": is_weekend,
                "heavy_zone_count": heavy_count,
                "moderate_zone_count": moderate_count,
                "siren_priority": siren_priority,
            }
        ]
    )
    predicted_eta = max(2, int(round(float(eta_reg.predict(X_eta)[0]))))
    traffic_delay_min = int(round(total_delay))
    base_eta_min = max(2, predicted_eta - traffic_delay_min)

    return jsonify(
        {
            "mlModel": "RandomForestClassifier + GradientBoostingRegressor",
            "trafficSegments": enriched_segments,
            "trafficZones": traffic_zones,
            "roadDistanceKm": round(road_distance_km, 2),
            "baseEtaMinutes": base_eta_min,
            "trafficDelayMinutes": traffic_delay_min,
            "predictedEtaMinutes": predicted_eta,
            "metrics": MODEL_METRICS,
        }
    )


@app.post("/score-dispatch")
def score_dispatch():
    body = request.get_json(force=True) or {}
    candidates = body.get("candidates", [])
    if not candidates:
        return jsonify({"candidates": []})

    X = pd.DataFrame(
        [
            {
                "eta_minutes": float(c.get("etaMinutes", 5)),
                "distance_km": float(c.get("distanceKm", 2.0)),
                "equipment_match_ratio": float(c.get("equipMatchRatio", 1.0)),
                "fuel_level": float(c.get("fuelLevel", 90)),
                "tier_match": int(c.get("tierMatch", 1)),
                "driver_rating": float(c.get("driverRating", 4.8)),
            }
            for c in candidates
        ]
    )

    scores = dispatch_scorer.predict(X)
    shap_vals = shap_explainer.shap_values(X)
    feature_names = list(X.columns)

    scored = []
    for idx, c in enumerate(candidates):
        total = round(float(np.clip(scores[idx], 0.0, 100.0)), 2)
        sv = {feature_names[j]: round(float(shap_vals[idx][j]), 2) for j in range(len(feature_names))}
        scored.append(
            {
                **c,
                "totalScore": total,
                "shapContributions": sv,
                "mlModel": "GradientBoostingRegressor + SHAP TreeExplainer",
            }
        )

    scored.sort(key=lambda item: item["totalScore"], reverse=True)
    return jsonify(
        {
            "mlModel": "GradientBoostingRegressor + SHAP TreeExplainer",
            "baseValue": round(float(shap_explainer.expected_value[0] if isinstance(shap_explainer.expected_value, (list, np.ndarray)) else shap_explainer.expected_value), 2),
            "candidates": scored,
            "metrics": MODEL_METRICS,
        }
    )


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5001)

"""
Train ResQRoute Machine Learning Models:
1. RandomForestClassifier -> Road Segment Traffic Congestion (CLEAR / MODERATE / HEAVY)
2. GradientBoostingRegressor -> Traffic-Aware Ambulance ETA (minutes)
3. GradientBoostingRegressor + SHAP TreeExplainer -> Emergency Dispatch Suitability Score (0-100)
"""
import json
from pathlib import Path
import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor, RandomForestClassifier
from sklearn.metrics import accuracy_score, mean_absolute_error, r2_score
from sklearn.model_selection import train_test_split

MODELS_DIR = Path(__file__).resolve().parent / "models"
MODELS_DIR.mkdir(parents=True, exist_ok=True)

RNG = np.random.default_rng(42)


def train_traffic_classifier(n_samples: int = 4000):
    hour = RNG.integers(0, 24, size=n_samples)
    is_weekend = RNG.integers(0, 2, size=n_samples)
    is_junction = RNG.integers(0, 2, size=n_samples)
    is_flyover = RNG.integers(0, 2, size=n_samples)
    is_arterial = RNG.integers(0, 2, size=n_samples)
    seg_dist_km = np.round(RNG.uniform(0.15, 3.5, size=n_samples), 2)
    prior_density = np.round(RNG.uniform(0.0, 1.0, size=n_samples), 3)

    peak_rush = ((hour >= 8) & (hour <= 11)) | ((hour >= 17) & (hour <= 21))
    congestion_index = (
        0.35 * peak_rush.astype(float) * (1.0 - 0.35 * is_weekend)
        + 0.28 * is_junction
        + 0.16 * is_flyover
        + 0.10 * is_arterial
        + 0.38 * prior_density
        + RNG.normal(0, 0.08, size=n_samples)
    )

    labels = np.where(congestion_index >= 0.68, "HEAVY", np.where(congestion_index >= 0.40, "MODERATE", "CLEAR"))

    features = [
        "hour_of_day",
        "is_weekend",
        "is_junction",
        "is_flyover",
        "is_arterial",
        "seg_distance_km",
        "prior_density",
    ]
    X = pd.DataFrame(
        {
            "hour_of_day": hour,
            "is_weekend": is_weekend,
            "is_junction": is_junction,
            "is_flyover": is_flyover,
            "is_arterial": is_arterial,
            "seg_distance_km": seg_dist_km,
            "prior_density": prior_density,
        }
    )

    X_train, X_test, y_train, y_test = train_test_split(X, labels, test_size=0.2, random_state=42, stratify=labels)
    clf = RandomForestClassifier(n_estimators=120, max_depth=10, random_state=42)
    clf.fit(X_train, y_train)
    acc = float(accuracy_score(y_test, clf.predict(X_test)))

    joblib.dump(clf, MODELS_DIR / "traffic_classifier.joblib")
    return {"model": "RandomForestClassifier", "accuracy": round(acc, 4), "features": features}


def train_eta_regressor(n_samples: int = 4000):
    road_dist_km = np.round(RNG.uniform(0.4, 25.0, size=n_samples), 2)
    hour = RNG.integers(0, 24, size=n_samples)
    is_weekend = RNG.integers(0, 2, size=n_samples)
    heavy_zones = RNG.integers(0, 5, size=n_samples)
    moderate_zones = RNG.integers(0, 6, size=n_samples)
    siren_priority = RNG.integers(1, 4, size=n_samples)  # 3=CRITICAL, 2=HIGH, 1=MODERATE

    peak_rush = (((hour >= 8) & (hour <= 11)) | ((hour >= 17) & (hour <= 21))).astype(float)
    effective_speed = np.clip(
        46.0 - 9.0 * peak_rush * (1.0 - 0.3 * is_weekend) - 3.6 * heavy_zones - 1.5 * moderate_zones + 2.5 * siren_priority,
        14.0,
        62.0,
    )
    eta_minutes = np.maximum(
        2.0,
        (road_dist_km / effective_speed) * 60.0 + 1.4 * heavy_zones + 0.55 * moderate_zones + RNG.normal(0, 0.45, size=n_samples),
    )

    features = [
        "road_distance_km",
        "hour_of_day",
        "is_weekend",
        "heavy_zone_count",
        "moderate_zone_count",
        "siren_priority",
    ]
    X = pd.DataFrame(
        {
            "road_distance_km": road_dist_km,
            "hour_of_day": hour,
            "is_weekend": is_weekend,
            "heavy_zone_count": heavy_zones,
            "moderate_zone_count": moderate_zones,
            "siren_priority": siren_priority,
        }
    )

    X_train, X_test, y_train, y_test = train_test_split(X, eta_minutes, test_size=0.2, random_state=42)
    reg = GradientBoostingRegressor(n_estimators=160, max_depth=4, learning_rate=0.07, random_state=42)
    reg.fit(X_train, y_train)
    preds = reg.predict(X_test)
    mae = float(mean_absolute_error(y_test, preds))
    r2 = float(r2_score(y_test, preds))

    joblib.dump(reg, MODELS_DIR / "eta_regressor.joblib")
    return {"model": "GradientBoostingRegressor", "mae_minutes": round(mae, 3), "r2": round(r2, 4), "features": features}


def train_dispatch_scorer(n_samples: int = 4000):
    eta_minutes = np.round(RNG.uniform(2.0, 35.0, size=n_samples), 1)
    distance_km = np.round(np.maximum(0.3, eta_minutes * RNG.uniform(0.35, 0.75, size=n_samples)), 2)
    equip_match_ratio = np.round(RNG.choice([0.33, 0.5, 0.67, 0.75, 1.0], size=n_samples), 2)
    fuel_level = RNG.integers(25, 101, size=n_samples)
    tier_match = RNG.integers(0, 2, size=n_samples)
    driver_rating = np.round(RNG.uniform(4.1, 5.0, size=n_samples), 2)

    eta_component = np.clip(100.0 - eta_minutes * 2.8, 10.0, 100.0)
    equip_component = np.clip(equip_match_ratio * 85.0 + tier_match * 15.0, 0.0, 100.0)
    avail_component = np.clip(85.0 + (fuel_level / 10.0) + (driver_rating - 4.0) * 5.0, 0.0, 100.0)
    target_score = np.clip(
        0.40 * eta_component + 0.30 * equip_component + 0.30 * avail_component + RNG.normal(0, 0.8, size=n_samples),
        5.0,
        99.5,
    )

    features = [
        "eta_minutes",
        "distance_km",
        "equipment_match_ratio",
        "fuel_level",
        "tier_match",
        "driver_rating",
    ]
    X = pd.DataFrame(
        {
            "eta_minutes": eta_minutes,
            "distance_km": distance_km,
            "equipment_match_ratio": equip_match_ratio,
            "fuel_level": fuel_level,
            "tier_match": tier_match,
            "driver_rating": driver_rating,
        }
    )

    X_train, X_test, y_train, y_test = train_test_split(X, target_score, test_size=0.2, random_state=42)
    scorer = GradientBoostingRegressor(n_estimators=150, max_depth=4, learning_rate=0.07, random_state=42)
    scorer.fit(X_train, y_train)
    preds = scorer.predict(X_test)
    mae = float(mean_absolute_error(y_test, preds))
    r2 = float(r2_score(y_test, preds))

    joblib.dump(scorer, MODELS_DIR / "dispatch_scorer.joblib")
    return {"model": "GradientBoostingRegressor+SHAP", "mae_score": round(mae, 3), "r2": round(r2, 4), "features": features}


if __name__ == "__main__":
    metrics = {
        "traffic_classifier": train_traffic_classifier(),
        "eta_regressor": train_eta_regressor(),
        "dispatch_scorer": train_dispatch_scorer(),
    }
    with open(MODELS_DIR / "metrics.json", "w", encoding="utf-8") as f:
        json.dump(metrics, f, indent=2)
    print(json.dumps(metrics, indent=2))

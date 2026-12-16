-- ResQRoute MySQL Database Schema
-- Tagline: Every Second Matters. Every Life Counts.

CREATE DATABASE IF NOT EXISTS resqroute
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
USE resqroute;

-- 1. Customers / Users
CREATE TABLE IF NOT EXISTS users (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    phone VARCHAR(30) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    blood_group VARCHAR(10),
    emergency_contact_name VARCHAR(120),
    emergency_contact_phone VARCHAR(30),
    role ENUM('CUSTOMER', 'ADMIN') NOT NULL DEFAULT 'CUSTOMER',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Drivers
CREATE TABLE IF NOT EXISTS drivers (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    phone VARCHAR(30) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    license_number VARCHAR(60) NOT NULL UNIQUE,
    experience_years INT NOT NULL DEFAULT 1,
    rating DECIMAL(3,2) NOT NULL DEFAULT 4.80,
    status ENUM('ONLINE', 'ON_TRIP', 'OFFLINE') NOT NULL DEFAULT 'OFFLINE',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 3. Ambulances
CREATE TABLE IF NOT EXISTS ambulances (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    vehicle_number VARCHAR(40) NOT NULL UNIQUE,
    ambulance_type ENUM('BLS', 'ALS', 'ICU', 'NEONATAL') NOT NULL,
    equipment_list TEXT NOT NULL, -- Comma-separated: Defibrillator,Ventilator,Oxygen,TraumaKit,ECG,NeonatalIncubator
    status ENUM('AVAILABLE', 'DISPATCHED', 'MAINTENANCE') NOT NULL DEFAULT 'AVAILABLE',
    current_lat DECIMAL(10,7) NOT NULL,
    current_lng DECIMAL(10,7) NOT NULL,
    fuel_level INT NOT NULL DEFAULT 100,
    driver_id BIGINT UNIQUE,
    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_ambulance_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE SET NULL
);

-- 4. Hospitals
CREATE TABLE IF NOT EXISTS hospitals (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    address VARCHAR(255) NOT NULL,
    phone VARCHAR(30) NOT NULL,
    lat DECIMAL(10,7) NOT NULL,
    lng DECIMAL(10,7) NOT NULL,
    trauma_level ENUM('LEVEL_1', 'LEVEL_2', 'LEVEL_3') NOT NULL DEFAULT 'LEVEL_1',
    available_er_beds INT NOT NULL DEFAULT 10,
    available_icu_beds INT NOT NULL DEFAULT 5,
    specialties TEXT NOT NULL
);

-- 5. Emergency Requests / Bookings
CREATE TABLE IF NOT EXISTS emergency_requests (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    customer_id BIGINT NOT NULL,
    patient_name VARCHAR(120),
    ambulance_id BIGINT,
    driver_id BIGINT,
    hospital_id BIGINT,
    emergency_type ENUM('CARDIAC', 'TRAUMA', 'RESPIRATORY', 'OBSTETRIC', 'GENERAL') NOT NULL,
    severity ENUM('CRITICAL', 'HIGH', 'MODERATE') NOT NULL DEFAULT 'HIGH',
    pickup_lat DECIMAL(10,7) NOT NULL,
    pickup_lng DECIMAL(10,7) NOT NULL,
    pickup_address VARCHAR(255),
    patient_notes TEXT,
    status ENUM('REQUESTED', 'ASSIGNED', 'EN_ROUTE', 'ARRIVED', 'IN_TRANSIT_TO_HOSPITAL', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'REQUESTED',
    estimated_distance_km DECIMAL(8,2),
    estimated_eta_minutes INT,
    selected_route_index INT,
    selected_route_label VARCHAR(180),
    previous_route_label VARCHAR(180),
    route_confirmed_by_driver BOOLEAN NOT NULL DEFAULT FALSE,
    route_change_count INT NOT NULL DEFAULT 0,
    route_updated_at TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_req_customer FOREIGN KEY (customer_id) REFERENCES users(id),
    CONSTRAINT fk_req_ambulance FOREIGN KEY (ambulance_id) REFERENCES ambulances(id) ON DELETE SET NULL,
    CONSTRAINT fk_req_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE SET NULL,
    CONSTRAINT fk_req_hospital FOREIGN KEY (hospital_id) REFERENCES hospitals(id) ON DELETE SET NULL
);

-- 6. Accident Details / Incident Records
CREATE TABLE IF NOT EXISTS accident_details (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    emergency_request_id BIGINT NOT NULL,
    location_description VARCHAR(255) NOT NULL,
    lat DECIMAL(10,7) NOT NULL,
    lng DECIMAL(10,7) NOT NULL,
    accident_type VARCHAR(100) NOT NULL,
    casualties_count INT NOT NULL DEFAULT 1,
    vehicles_involved INT NOT NULL DEFAULT 1,
    severity ENUM('CRITICAL', 'HIGH', 'MODERATE') NOT NULL DEFAULT 'HIGH',
    responder_notes TEXT,
    reported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_accident_req FOREIGN KEY (emergency_request_id) REFERENCES emergency_requests(id) ON DELETE CASCADE
);

-- 7. Explainable AI (XAI) Dispatch Logs
CREATE TABLE IF NOT EXISTS xai_dispatch_logs (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    emergency_request_id BIGINT NOT NULL,
    selected_ambulance_id BIGINT NOT NULL,
    total_score DECIMAL(5,2) NOT NULL,
    availability_score DECIMAL(5,2) NOT NULL,
    eta_score DECIMAL(5,2) NOT NULL,
    equipment_score DECIMAL(5,2) NOT NULL,
    estimated_eta_minutes INT NOT NULL,
    estimated_distance_km DECIMAL(8,2) NOT NULL,
    matched_equipment TEXT,
    missing_equipment TEXT,
    explanation_summary TEXT NOT NULL,
    candidate_breakdown_json LONGTEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_xai_req FOREIGN KEY (emergency_request_id) REFERENCES emergency_requests(id) ON DELETE CASCADE,
    CONSTRAINT fk_xai_amb FOREIGN KEY (selected_ambulance_id) REFERENCES ambulances(id) ON DELETE CASCADE
);

-- 8. GPS Tracking Logs
CREATE TABLE IF NOT EXISTS gps_tracking_logs (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    ambulance_id BIGINT NOT NULL,
    emergency_request_id BIGINT,
    lat DECIMAL(10,7) NOT NULL,
    lng DECIMAL(10,7) NOT NULL,
    speed_kmh DECIMAL(5,2) DEFAULT 0.00,
    recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_gps_amb FOREIGN KEY (ambulance_id) REFERENCES ambulances(id) ON DELETE CASCADE,
    CONSTRAINT fk_gps_req FOREIGN KEY (emergency_request_id) REFERENCES emergency_requests(id) ON DELETE SET NULL
);

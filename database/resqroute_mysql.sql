-- ============================================================================
-- ResQRoute Full MySQL 8 Database Script (Schema, Indexes, Views, Procedures, Seed)
-- Tagline: Every Second Matters. Every Life Counts.
-- ============================================================================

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
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_users_role (role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Drivers (default OFFLINE until logged into Driver Mode)
CREATE TABLE IF NOT EXISTS drivers (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    phone VARCHAR(30) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    license_number VARCHAR(60) NOT NULL UNIQUE,
    experience_years INT NOT NULL DEFAULT 1,
    rating DECIMAL(3,2) NOT NULL DEFAULT 4.80,
    status ENUM('ONLINE', 'ON_TRIP', 'OFFLINE') NOT NULL DEFAULT 'OFFLINE',
    is_new_registration BOOLEAN NOT NULL DEFAULT FALSE,
    registration_lat DECIMAL(10,7),
    registration_lng DECIMAL(10,7),
    registered_at TIMESTAMP NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_drivers_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Ambulances
CREATE TABLE IF NOT EXISTS ambulances (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    vehicle_number VARCHAR(40) NOT NULL UNIQUE,
    ambulance_type ENUM('BLS', 'ALS', 'ICU', 'NEONATAL') NOT NULL,
    equipment_list TEXT NOT NULL,
    status ENUM('AVAILABLE', 'DISPATCHED', 'MAINTENANCE') NOT NULL DEFAULT 'AVAILABLE',
    current_lat DECIMAL(10,7) NOT NULL,
    current_lng DECIMAL(10,7) NOT NULL,
    fuel_level INT NOT NULL DEFAULT 100,
    current_speed_kmh DECIMAL(5,2) DEFAULT 0.00,
    custom_base_spot BOOLEAN NOT NULL DEFAULT FALSE,
    driver_id BIGINT UNIQUE,
    last_updated TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_ambulance_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE SET NULL,
    INDEX idx_ambulances_status (status),
    INDEX idx_ambulances_type (ambulance_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
    specialties TEXT NOT NULL,
    source VARCHAR(40),
    discovered_for_driver_id BIGINT,
    discovered_at TIMESTAMP NULL,
    INDEX idx_hospitals_trauma (trauma_level)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
    route_leg VARCHAR(30) DEFAULT 'TO_PICKUP',
    trip_started_at TIMESTAMP NULL,
    arrived_at_pickup_at TIMESTAMP NULL,
    completed_at TIMESTAMP NULL,
    initial_pickup_km DECIMAL(8,2) DEFAULT 0.00,
    pickup_leg_km DECIMAL(8,2) DEFAULT 0.00,
    hospital_leg_km DECIMAL(8,2) DEFAULT 0.00,
    distance_travelled_km DECIMAL(8,2) DEFAULT 0.00,
    pickup_route_distance_km DECIMAL(8,2),
    hospital_route_distance_km DECIMAL(8,2),
    last_amb_lat DECIMAL(10,7),
    last_amb_lng DECIMAL(10,7),
    standby_target_driver_id BIGINT,
    standby_target_driver_name VARCHAR(120),
    standby_target_vehicle VARCHAR(40),
    standby_target_amb_type VARCHAR(20),
    auto_login_seconds INT,
    auto_login_at TIMESTAMP NULL,
    auto_logged_in BOOLEAN NOT NULL DEFAULT FALSE,
    auto_logged_in_at TIMESTAMP NULL,
    auto_login_note VARCHAR(255),
    selected_route_data_json LONGTEXT,
    predicted_routes_json LONGTEXT,
    ebill_json LONGTEXT,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_req_customer FOREIGN KEY (customer_id) REFERENCES users(id),
    CONSTRAINT fk_req_ambulance FOREIGN KEY (ambulance_id) REFERENCES ambulances(id) ON DELETE SET NULL,
    CONSTRAINT fk_req_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE SET NULL,
    CONSTRAINT fk_req_hospital FOREIGN KEY (hospital_id) REFERENCES hospitals(id) ON DELETE SET NULL,
    INDEX idx_requests_status (status),
    INDEX idx_requests_customer (customer_id),
    INDEX idx_requests_driver (driver_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
    reported_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_accident_req FOREIGN KEY (emergency_request_id) REFERENCES emergency_requests(id) ON DELETE CASCADE,
    INDEX idx_accidents_severity (severity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
    candidate_breakdown_json JSON,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_xai_req FOREIGN KEY (emergency_request_id) REFERENCES emergency_requests(id) ON DELETE CASCADE,
    CONSTRAINT fk_xai_amb FOREIGN KEY (selected_ambulance_id) REFERENCES ambulances(id) ON DELETE CASCADE,
    INDEX idx_xai_req (emergency_request_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. GPS Tracking Logs
CREATE TABLE IF NOT EXISTS gps_tracking_logs (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    ambulance_id BIGINT NOT NULL,
    emergency_request_id BIGINT,
    lat DECIMAL(10,7) NOT NULL,
    lng DECIMAL(10,7) NOT NULL,
    speed_kmh DECIMAL(5,2) DEFAULT 0.00,
    recorded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_gps_amb FOREIGN KEY (ambulance_id) REFERENCES ambulances(id) ON DELETE CASCADE,
    CONSTRAINT fk_gps_req FOREIGN KEY (emergency_request_id) REFERENCES emergency_requests(id) ON DELETE SET NULL,
    INDEX idx_gps_amb_time (ambulance_id, recorded_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- MySQL Views for Admin Dashboard & Reporting
-- ============================================================================

CREATE OR REPLACE VIEW vw_active_fleet_status AS
SELECT
    a.id AS ambulance_id,
    a.vehicle_number,
    a.ambulance_type,
    a.status AS ambulance_status,
    a.fuel_level,
    a.current_lat,
    a.current_lng,
    d.id AS driver_id,
    d.full_name AS driver_name,
    d.phone AS driver_phone,
    d.status AS driver_status,
    d.rating AS driver_rating
FROM ambulances a
LEFT JOIN drivers d ON a.driver_id = d.id;

CREATE OR REPLACE VIEW vw_booking_statistics AS
SELECT
    COUNT(*) AS total_bookings,
    SUM(CASE WHEN status NOT IN ('COMPLETED', 'CANCELLED') THEN 1 ELSE 0 END) AS active_emergencies,
    SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completed_trips,
    ROUND(AVG(estimated_eta_minutes), 1) AS average_eta_minutes
FROM emergency_requests;

CREATE OR REPLACE VIEW vw_xai_audit_summary AS
SELECT
    x.id AS log_id,
    x.emergency_request_id,
    e.emergency_type,
    e.severity,
    a.vehicle_number,
    a.ambulance_type,
    x.total_score,
    x.availability_score,
    x.eta_score,
    x.equipment_score,
    x.estimated_eta_minutes,
    x.estimated_distance_km,
    x.explanation_summary,
    x.created_at
FROM xai_dispatch_logs x
JOIN emergency_requests e ON x.emergency_request_id = e.id
JOIN ambulances a ON x.selected_ambulance_id = a.id;

-- ============================================================================
-- MySQL Stored Function & Procedures
-- ============================================================================

DELIMITER //

DROP FUNCTION IF EXISTS fn_haversine_km //
CREATE FUNCTION fn_haversine_km(
    lat1 DOUBLE, lng1 DOUBLE,
    lat2 DOUBLE, lng2 DOUBLE
) RETURNS DOUBLE
DETERMINISTIC
BEGIN
    DECLARE dlat DOUBLE;
    DECLARE dlng DOUBLE;
    DECLARE a DOUBLE;
    SET dlat = RADIANS(lat2 - lat1);
    SET dlng = RADIANS(lng2 - lng1);
    SET a = SIN(dlat / 2) * SIN(dlat / 2)
          + COS(RADIANS(lat1)) * COS(RADIANS(lat2))
          * SIN(dlng / 2) * SIN(dlng / 2);
    RETURN ROUND(6371.0 * (2 * ATAN2(SQRT(a), SQRT(1 - a))), 2);
END //

DROP PROCEDURE IF EXISTS sp_get_available_ambulances //
CREATE PROCEDURE sp_get_available_ambulances(IN in_lat DOUBLE, IN in_lng DOUBLE)
BEGIN
    SELECT
        a.id AS ambulance_id,
        a.vehicle_number,
        a.ambulance_type,
        a.equipment_list,
        d.id AS driver_id,
        d.full_name AS driver_name,
        fn_haversine_km(a.current_lat, a.current_lng, in_lat, in_lng) AS distance_km,
        GREATEST(2, CEIL((fn_haversine_km(a.current_lat, a.current_lng, in_lat, in_lng) / 38.0) * 60)) AS eta_minutes
    FROM ambulances a
    INNER JOIN drivers d ON a.driver_id = d.id
    WHERE a.status = 'AVAILABLE'
      AND d.status = 'ONLINE'
    ORDER BY distance_km ASC;
END //

DROP PROCEDURE IF EXISTS sp_complete_emergency //
CREATE PROCEDURE sp_complete_emergency(IN in_request_id BIGINT)
BEGIN
    DECLARE v_amb_id BIGINT;
    DECLARE v_drv_id BIGINT;

    START TRANSACTION;
    SELECT ambulance_id, driver_id INTO v_amb_id, v_drv_id
    FROM emergency_requests
    WHERE id = in_request_id
    FOR UPDATE;

    UPDATE emergency_requests
    SET status = 'COMPLETED'
    WHERE id = in_request_id;

    IF v_amb_id IS NOT NULL THEN
        UPDATE ambulances SET status = 'AVAILABLE' WHERE id = v_amb_id;
    END IF;

    IF v_drv_id IS NOT NULL THEN
        UPDATE drivers SET status = 'ONLINE' WHERE id = v_drv_id;
    END IF;
    COMMIT;
END //

DELIMITER ;

-- ============================================================================
-- Initial MySQL Reference Seed Data
-- ============================================================================

INSERT IGNORE INTO users (id, full_name, email, phone, password_hash, blood_group, emergency_contact_name, emergency_contact_phone, role) VALUES
(1, 'System Admin', 'admin@resqroute.io', '+91-9900011122', '$2a$10$demoHashAdmin', 'B+', 'Command Center', '+91-1122334455', 'ADMIN');

INSERT IGNORE INTO ambulances (id, vehicle_number, ambulance_type, equipment_list, status, current_lat, current_lng, fuel_level, driver_id) VALUES
(1, 'TN-30-EM-1081', 'ICU', 'Defibrillator,ECG,Ventilator,Oxygen,TraumaKit,Stretcher,SuctionUnit', 'AVAILABLE', 12.9765000, 77.5993000, 92, NULL),
(2, 'TN-30-EM-1082', 'ALS', 'Defibrillator,ECG,Oxygen,TraumaKit,Stretcher', 'AVAILABLE', 12.9612000, 77.6387000, 86, NULL),
(3, 'TN-30-EM-1083', 'NEONATAL', 'NeonatalIncubator,Oxygen,Ventilator,ECG,Stretcher', 'AVAILABLE', 12.9918000, 77.5698000, 95, NULL),
(4, 'TN-30-EM-1084', 'BLS', 'Oxygen,FirstAid,Stretcher,Splints', 'AVAILABLE', 12.9352000, 77.6245000, 78, NULL);

INSERT IGNORE INTO hospitals (id, name, address, phone, lat, lng, trauma_level, available_er_beds, available_icu_beds, specialties) VALUES
(1, 'St. Jude Apex Trauma & Heart Institute', '14 MG Road, Central Medical District', '+91-80-40001100', 12.9752000, 77.6062000, 'LEVEL_1', 14, 7, 'CARDIAC,TRAUMA,RESPIRATORY,NEURO'),
(2, 'Metro Lifecare Emergency Hospital', '88 Indiranagar 100ft Road', '+91-80-40002200', 12.9718000, 77.6412000, 'LEVEL_1', 11, 5, 'CARDIAC,TRAUMA,OBSTETRIC,GENERAL'),
(3, 'Hope Maternal & Critical Care Center', '22 Malleswaram West', '+91-80-40003300', 13.0031000, 77.5643000, 'LEVEL_2', 9, 4, 'OBSTETRIC,RESPIRATORY,GENERAL');

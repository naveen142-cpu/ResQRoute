-- ResQRoute Seed Data
USE resqroute;

INSERT INTO users (full_name, email, phone, password_hash, blood_group, emergency_contact_name, emergency_contact_phone, role) VALUES
('Aarav Sharma', 'aarav@resqroute.io', '+91-9876543210', '$2a$10$demoHashCustomer1', 'O+', 'Priya Sharma', '+91-9876543211', 'CUSTOMER'),
('Meera Nair', 'meera@resqroute.io', '+91-9811122233', '$2a$10$demoHashCustomer2', 'A+', 'Rohan Nair', '+91-9811122234', 'CUSTOMER'),
('Dr. Vikram Rao', 'admin@resqroute.io', '+91-9900011122', '$2a$10$demoHashAdmin', 'B+', 'Command Center', '+91-1122334455', 'ADMIN');

INSERT INTO drivers (full_name, phone, email, license_number, experience_years, rating, status) VALUES
('Rajesh Kumar', '+91-9001100111', 'rajesh.driver@resqroute.io', 'DL-AMB-2021-001', 7, 4.92, 'OFFLINE'),
('Suresh Patel', '+91-9001100222', 'suresh.driver@resqroute.io', 'DL-AMB-2020-014', 5, 4.84, 'OFFLINE'),
('Ananya Verma', '+91-9001100333', 'ananya.driver@resqroute.io', 'DL-AMB-2022-039', 4, 4.95, 'OFFLINE'),
('Karthik Reddy', '+91-9001100444', 'karthik.driver@resqroute.io', 'DL-AMB-2019-008', 9, 4.78, 'OFFLINE');

INSERT INTO ambulances (vehicle_number, ambulance_type, equipment_list, status, current_lat, current_lng, fuel_level, driver_id) VALUES
('TN-30-EM-1081', 'ICU', 'Defibrillator,ECG,Ventilator,Oxygen,TraumaKit,Stretcher,SuctionUnit', 'AVAILABLE', 12.9765000, 77.5993000, 92, 1),
('TN-30-EM-1082', 'ALS', 'Defibrillator,ECG,Oxygen,TraumaKit,Stretcher', 'AVAILABLE', 12.9612000, 77.6387000, 86, 2),
('TN-30-EM-1083', 'NEONATAL', 'NeonatalIncubator,Oxygen,Ventilator,ECG,Stretcher', 'AVAILABLE', 12.9918000, 77.5698000, 95, 3),
('TN-30-EM-1084', 'BLS', 'Oxygen,FirstAid,Stretcher,Splints', 'AVAILABLE', 12.9352000, 77.6245000, 78, 4);

INSERT INTO hospitals (name, address, phone, lat, lng, trauma_level, available_er_beds, available_icu_beds, specialties) VALUES
('St. Jude Apex Trauma & Heart Institute', '14 MG Road, Central Medical District', '+91-80-40001100', 12.9752000, 77.6062000, 'LEVEL_1', 14, 7, 'CARDIAC,TRAUMA,RESPIRATORY,NEURO'),
('Metro Lifecare Emergency Hospital', '88 Indiranagar 100ft Road', '+91-80-40002200', 12.9718000, 77.6412000, 'LEVEL_1', 11, 5, 'CARDIAC,TRAUMA,OBSTETRIC,GENERAL'),
('Hope Maternal & Critical Care Center', '22 Malleswaram West', '+91-80-40003300', 13.0031000, 77.5643000, 'LEVEL_2', 9, 4, 'OBSTETRIC,RESPIRATORY,GENERAL');

INSERT INTO emergency_requests (customer_id, ambulance_id, driver_id, hospital_id, emergency_type, severity, pickup_lat, pickup_lng, pickup_address, patient_notes, status, estimated_distance_km, estimated_eta_minutes) VALUES
(2, 2, 2, 2, 'TRAUMA', 'HIGH', 12.9562000, 77.6410000, 'Domlur Flyover Junction', 'Two-wheeler collision, conscious patient with leg fracture', 'COMPLETED', 0.61, 2);

INSERT INTO accident_details (emergency_request_id, location_description, lat, lng, accident_type, casualties_count, vehicles_involved, severity, responder_notes) VALUES
(1, 'Domlur Flyover Junction Eastbound', 12.9562000, 77.6410000, 'Road Traffic Collision', 1, 2, 'HIGH', 'Trauma stabilization applied on scene; transported to Metro Lifecare.');

INSERT INTO xai_dispatch_logs (emergency_request_id, selected_ambulance_id, total_score, availability_score, eta_score, equipment_score, estimated_eta_minutes, estimated_distance_km, matched_equipment, missing_equipment, explanation_summary, candidate_breakdown_json) VALUES
(1, 2, 92.40, 96.00, 94.00, 86.67, 2, 0.61, 'TraumaKit,Stretcher,Oxygen', '', 'Selected TN-30-EM-1082 (ALS) with 92.4/100 overall confidence: fastest arrival (2 min, 0.61 km) and full trauma stabilization equipment match.', '[]');

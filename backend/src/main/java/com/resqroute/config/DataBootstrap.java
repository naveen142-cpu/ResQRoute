package com.resqroute.config;

import com.resqroute.model.*;
import com.resqroute.repository.*;
import org.springframework.boot.CommandLineRunner;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.List;

@Component
public class DataBootstrap implements CommandLineRunner {

    private final UserRepository userRepo;
    private final DriverRepository driverRepo;
    private final AmbulanceRepository ambulanceRepo;
    private final HospitalRepository hospitalRepo;

    public DataBootstrap(
            UserRepository userRepo,
            DriverRepository driverRepo,
            AmbulanceRepository ambulanceRepo,
            HospitalRepository hospitalRepo) {
        this.userRepo = userRepo;
        this.driverRepo = driverRepo;
        this.ambulanceRepo = ambulanceRepo;
        this.hospitalRepo = hospitalRepo;
    }

    @Override
    public void run(String... args) {
        if (userRepo.count() == 0) {
            User c1 = new User();
            c1.setFullName("Aarav Sharma");
            c1.setEmail("aarav@resqroute.io");
            c1.setPhone("+91-9876543210");
            c1.setBloodGroup("O+");
            c1.setEmergencyContactName("Priya Sharma");
            c1.setEmergencyContactPhone("+91-9876543211");
            c1.setRole(Role.CUSTOMER);

            User admin = new User();
            admin.setFullName("Dr. Vikram Rao");
            admin.setEmail("admin@resqroute.io");
            admin.setPhone("+91-9900011122");
            admin.setBloodGroup("B+");
            admin.setRole(Role.ADMIN);

            userRepo.saveAll(List.of(c1, admin));
        }

        if (driverRepo.count() == 0 && ambulanceRepo.count() == 0) {
            Driver d1 = createDriver("Rajesh Kumar", "+91-9001100111", "rajesh.driver@resqroute.io", "DL-AMB-2021-001", 7, 4.92);
            Driver d2 = createDriver("Suresh Patel", "+91-9001100222", "suresh.driver@resqroute.io", "DL-AMB-2020-014", 5, 4.84);
            Driver d3 = createDriver("Ananya Verma", "+91-9001100333", "ananya.driver@resqroute.io", "DL-AMB-2022-039", 4, 4.95);
            Driver d4 = createDriver("Karthik Reddy", "+91-9001100444", "karthik.driver@resqroute.io", "DL-AMB-2019-008", 9, 4.78);
            driverRepo.saveAll(List.of(d1, d2, d3, d4));

            Ambulance a1 = createAmbulance("TN-30-EM-1081", AmbulanceType.ICU, "Defibrillator,ECG,Ventilator,Oxygen,TraumaKit,Stretcher,SuctionUnit", 12.9765, 77.5993, 92, d1);
            Ambulance a2 = createAmbulance("TN-30-EM-1082", AmbulanceType.ALS, "Defibrillator,ECG,Oxygen,TraumaKit,Stretcher", 12.9612, 77.6387, 86, d2);
            Ambulance a3 = createAmbulance("TN-30-EM-1083", AmbulanceType.NEONATAL, "NeonatalIncubator,Oxygen,Ventilator,ECG,Stretcher", 12.9918, 77.5698, 95, d3);
            Ambulance a4 = createAmbulance("TN-30-EM-1084", AmbulanceType.BLS, "Oxygen,FirstAid,Stretcher,Splints", 12.9352, 77.6245, 78, d4);
            ambulanceRepo.saveAll(List.of(a1, a2, a3, a4));
        }

        if (hospitalRepo.count() == 0) {
            Hospital h1 = createHospital("St. Jude Apex Trauma & Heart Institute", "14 MG Road, Central Medical District", "+91-80-40001100", 12.9752, 77.6062, TraumaLevel.LEVEL_1, 14, 7, "CARDIAC,TRAUMA,RESPIRATORY,NEURO");
            Hospital h2 = createHospital("Metro Lifecare Emergency Hospital", "88 Indiranagar 100ft Road", "+91-80-40002200", 12.9718, 77.6412, TraumaLevel.LEVEL_1, 11, 5, "CARDIAC,TRAUMA,OBSTETRIC,GENERAL");
            Hospital h3 = createHospital("Hope Maternal & Critical Care Center", "22 Malleswaram West", "+91-80-40003300", 13.0031, 77.5643, TraumaLevel.LEVEL_2, 9, 4, "OBSTETRIC,RESPIRATORY,GENERAL");
            hospitalRepo.saveAll(List.of(h1, h2, h3));
        }
    }

    private Driver createDriver(String name, String phone, String email, String license, int exp, double rating) {
        Driver d = new Driver();
        d.setFullName(name);
        d.setPhone(phone);
        d.setEmail(email);
        d.setLicenseNumber(license);
        d.setExperienceYears(exp);
        d.setRating(BigDecimal.valueOf(rating));
        d.setStatus(DriverStatus.OFFLINE);
        return d;
    }

    private Ambulance createAmbulance(String plate, AmbulanceType type, String equip, double lat, double lng, int fuel, Driver driver) {
        Ambulance a = new Ambulance();
        a.setVehicleNumber(plate);
        a.setAmbulanceType(type);
        a.setEquipmentList(equip);
        a.setStatus(AmbulanceStatus.AVAILABLE);
        a.setCurrentLat(lat);
        a.setCurrentLng(lng);
        a.setFuelLevel(fuel);
        a.setDriver(driver);
        return a;
    }

    private Hospital createHospital(String name, String addr, String phone, double lat, double lng, TraumaLevel level, int er, int icu, String spec) {
        Hospital h = new Hospital();
        h.setName(name);
        h.setAddress(addr);
        h.setPhone(phone);
        h.setLat(lat);
        h.setLng(lng);
        h.setTraumaLevel(level);
        h.setAvailableErBeds(er);
        h.setAvailableIcuBeds(icu);
        h.setSpecialties(spec);
        return h;
    }
}

package com.resqroute.service;

import com.resqroute.model.*;
import com.resqroute.repository.AmbulanceRepository;
import com.resqroute.repository.DriverRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class DriverSessionService {

    public static final long HEARTBEAT_TTL_SEC = 300L;
    private static final double[][] STATION_OFFSETS = {
            {0.014, 0.016},
            {-0.017, 0.011},
            {0.019, -0.014},
            {-0.013, -0.018}
    };

    private static class HeartbeatEntry {
        final long driverId;
        final String tabId;
        volatile long lastSeenEpochSec;

        HeartbeatEntry(long driverId, String tabId, long lastSeenEpochSec) {
            this.driverId = driverId;
            this.tabId = tabId;
            this.lastSeenEpochSec = lastSeenEpochSec;
        }
    }

    private final ConcurrentHashMap<String, HeartbeatEntry> heartbeats = new ConcurrentHashMap<>();
    private final DriverRepository driverRepo;
    private final AmbulanceRepository ambulanceRepo;
    private final HospitalDiscoveryService hospitalDiscoveryService;

    public DriverSessionService(
            DriverRepository driverRepo,
            AmbulanceRepository ambulanceRepo,
            HospitalDiscoveryService hospitalDiscoveryService) {
        this.driverRepo = driverRepo;
        this.ambulanceRepo = ambulanceRepo;
        this.hospitalDiscoveryService = hospitalDiscoveryService;
    }

    public static double[] stationOffsetCoords(double anchorLat, double anchorLng, int unitIndex) {
        double[] offset = STATION_OFFSETS[Math.abs(unitIndex) % STATION_OFFSETS.length];
        return new double[]{
                Math.round((anchorLat + offset[0]) * 100000.0) / 100000.0,
                Math.round((anchorLng + offset[1]) * 100000.0) / 100000.0
        };
    }

    @Transactional
    public void pruneStaleDrivers() {
        long now = Instant.now().getEpochSecond();
        heartbeats.entrySet().removeIf(e -> (now - e.getValue().lastSeenEpochSec) > HEARTBEAT_TTL_SEC);
        Set<Long> liveIds = new HashSet<>();
        heartbeats.values().forEach(v -> liveIds.add(v.driverId));

        for (Driver d : driverRepo.findAll()) {
            if (d.getStatus() == DriverStatus.ONLINE && !liveIds.contains(d.getId())) {
                d.setStatus(DriverStatus.OFFLINE);
                driverRepo.save(d);
            }
        }
    }

    public void registerHeartbeat(Long driverId, String tabId, boolean autoLogin) {
        String key = driverId + "_" + (tabId != null && !tabId.isBlank() ? tabId : "default");
        heartbeats.put(key, new HeartbeatEntry(driverId, tabId != null ? tabId : "default", Instant.now().getEpochSecond()));
    }

    @Transactional
    public Map<String, Object> loginSession(Map<String, Object> body) {
        pruneStaleDrivers();
        String email = Objects.toString(body.get("email"), "").trim().toLowerCase();
        String name = Objects.toString(body.get("name"), "").trim();
        String phone = Objects.toString(body.get("phone"), "").trim();
        String license = Objects.toString(body.get("licenseNumber"), "").trim();
        String tabId = Objects.toString(body.get("tabId"), "tab-" + System.currentTimeMillis());
        Double regLat = parseDouble(body.get("lat"));
        Double regLng = parseDouble(body.get("lng"));

        Optional<Driver> existingOpt = email.isEmpty() ? Optional.empty() : driverRepo.findByEmailIgnoreCase(email);
        Driver driver;
        if (existingOpt.isPresent()) {
            driver = existingOpt.get();
            if (driver.getStatus() != DriverStatus.ON_TRIP) {
                driver.setStatus(DriverStatus.ONLINE);
            }
            if (regLat != null && regLng != null) {
                driver.setRegistrationLat(round5(regLat));
                driver.setRegistrationLng(round5(regLng));
            }
            driver = driverRepo.save(driver);
            Ambulance linked = ensureDriverLinkedAmbulance(driver, regLat, regLng);
            if (regLat != null && regLng != null && linked.getStatus() == AmbulanceStatus.AVAILABLE && !Boolean.TRUE.equals(linked.getCustomBaseSpot())) {
                double[] st = stationOffsetCoords(regLat, regLng, Math.max(0, linked.getId().intValue() - 1));
                linked.setCurrentLat(st[0]);
                linked.setCurrentLng(st[1]);
                ambulanceRepo.save(linked);
            }
            double scanLat = regLat != null ? regLat : linked.getCurrentLat();
            double scanLng = regLng != null ? regLng : linked.getCurrentLng();
            List<Hospital> added = hospitalDiscoveryService.discoverAndSaveNearbyHospitals(scanLat, scanLng, 5.0, driver.getId());
            registerHeartbeat(driver.getId(), tabId, false);
            return buildDriverLoginResponse(driver, added);
        }

        double scanLat = regLat != null ? regLat : 12.9716;
        double scanLng = regLng != null ? regLng : 77.5946;
        driver = new Driver();
        driver.setFullName(!name.isEmpty() ? name : (!email.isEmpty() ? email.split("@")[0] : "Driver"));
        driver.setPhone(!phone.isEmpty() ? phone : "+91-9000000000");
        driver.setEmail(!email.isEmpty() ? email : "driver." + System.currentTimeMillis() + "@resqroute.io");
        driver.setLicenseNumber(!license.isEmpty() ? license : "DL-AMB-" + System.currentTimeMillis());
        driver.setExperienceYears(2);
        driver.setRating(BigDecimal.valueOf(4.90));
        driver.setStatus(DriverStatus.ONLINE);
        driver.setIsNewRegistration(true);
        driver.setRegisteredAt(Instant.now());
        driver.setRegistrationLat(round5(scanLat));
        driver.setRegistrationLng(round5(scanLng));
        driver = driverRepo.save(driver);

        ensureDriverLinkedAmbulance(driver, scanLat, scanLng);
        List<Hospital> added = hospitalDiscoveryService.discoverAndSaveNearbyHospitals(scanLat, scanLng, 5.0, driver.getId());
        registerHeartbeat(driver.getId(), tabId, false);
        return buildDriverLoginResponse(driver, added);
    }

    @Transactional
    public Map<String, Object> handleHeartbeat(Long driverId, Map<String, Object> body) {
        String tabId = Objects.toString(body.get("tabId"), "default");
        String action = Objects.toString(body.get("action"), "ping");
        Driver drv = driverRepo.findById(driverId).orElse(null);

        if ("unregister".equalsIgnoreCase(action)) {
            heartbeats.entrySet().removeIf(e -> e.getValue().driverId == driverId
                    && (tabId.isBlank() || tabId.equals(e.getValue().tabId)));
            boolean stillLive = heartbeats.values().stream().anyMatch(e -> e.driverId == driverId);
            if (!stillLive && drv != null && drv.getStatus() == DriverStatus.ONLINE) {
                drv.setStatus(DriverStatus.OFFLINE);
                driverRepo.save(drv);
            }
            return Map.of("ok", true, "status", drv != null ? drv.getStatus().name() : "OFFLINE");
        }

        if ("register".equalsIgnoreCase(action) && drv != null) {
            if (drv.getStatus() != DriverStatus.ON_TRIP) {
                drv.setStatus(DriverStatus.ONLINE);
                driverRepo.save(drv);
            }
            ensureDriverLinkedAmbulance(drv, null, null);
        }

        if (drv != null && drv.getStatus() == DriverStatus.OFFLINE) {
            return Map.of("ok", true, "status", "OFFLINE");
        }
        registerHeartbeat(driverId, tabId, false);
        return Map.of("ok", true, "status", drv != null ? drv.getStatus().name() : "ONLINE");
    }

    @Transactional
    public Driver updateDriverStatus(Long driverId, Map<String, Object> body) {
        Driver driver = driverRepo.findById(driverId).orElseThrow();
        DriverStatus next = DriverStatus.valueOf(Objects.toString(body.get("status"), "ONLINE"));
        String tabId = Objects.toString(body.get("tabId"), "default");
        Double liveLat = parseDouble(body.get("lat"));
        Double liveLng = parseDouble(body.get("lng"));

        driver.setStatus(next);
        driver = driverRepo.save(driver);

        if (next == DriverStatus.OFFLINE) {
            heartbeats.entrySet().removeIf(e -> e.getValue().driverId == driverId
                    && (tabId.isBlank() || tabId.equals(e.getValue().tabId)));
        } else if (next == DriverStatus.ONLINE) {
            Ambulance linked = ensureDriverLinkedAmbulance(driver, liveLat, liveLng);
            if (liveLat != null && liveLng != null && linked.getStatus() == AmbulanceStatus.AVAILABLE && !Boolean.TRUE.equals(linked.getCustomBaseSpot())) {
                double[] st = stationOffsetCoords(liveLat, liveLng, Math.max(0, linked.getId().intValue() - 1));
                linked.setCurrentLat(st[0]);
                linked.setCurrentLng(st[1]);
                ambulanceRepo.save(linked);
            }
            double scanLat = liveLat != null ? liveLat : linked.getCurrentLat();
            double scanLng = liveLng != null ? liveLng : linked.getCurrentLng();
            hospitalDiscoveryService.discoverAndSaveNearbyHospitals(scanLat, scanLng, 5.0, driverId);
            registerHeartbeat(driverId, tabId, false);
        }
        return driver;
    }

    @Transactional
    public Map<String, Object> adminRegisterDriver(Map<String, Object> payload) {
        Double regLat = parseDouble(payload.get("lat"));
        Double regLng = parseDouble(payload.get("lng"));
        double scanLat = regLat != null ? regLat : 12.9716;
        double scanLng = regLng != null ? regLng : 77.5946;

        Driver driver = new Driver();
        driver.setFullName(Objects.toString(payload.get("fullName"), "New Driver"));
        driver.setPhone(Objects.toString(payload.get("phone"), "+91-9000000000"));
        driver.setEmail(Objects.toString(payload.get("email"), "driver." + System.currentTimeMillis() + "@resqroute.io"));
        driver.setLicenseNumber(Objects.toString(payload.get("licenseNumber"), "DL-" + System.currentTimeMillis()));
        Object exp = payload.get("experienceYears");
        driver.setExperienceYears(exp != null ? Integer.parseInt(exp.toString()) : 3);
        driver.setStatus(DriverStatus.OFFLINE);
        driver.setIsNewRegistration(true);
        driver.setRegisteredAt(Instant.now());
        driver.setRegistrationLat(round5(scanLat));
        driver.setRegistrationLng(round5(scanLng));
        driver = driverRepo.save(driver);

        ensureDriverLinkedAmbulance(driver, scanLat, scanLng);
        List<Hospital> added = hospitalDiscoveryService.discoverAndSaveNearbyHospitals(scanLat, scanLng, 5.0, driver.getId());
        return buildDriverLoginResponse(driver, added);
    }

    @Transactional
    public Driver updateDriverProfile(Long driverId, Map<String, Object> body) {
        Driver driver = driverRepo.findById(driverId).orElseThrow();
        if (body.get("fullName") != null && !body.get("fullName").toString().isBlank()) driver.setFullName(body.get("fullName").toString());
        if (body.get("phone") != null && !body.get("phone").toString().isBlank()) driver.setPhone(body.get("phone").toString());
        if (body.get("email") != null && !body.get("email").toString().isBlank()) driver.setEmail(body.get("email").toString().trim().toLowerCase());
        if (body.get("licenseNumber") != null && !body.get("licenseNumber").toString().isBlank()) driver.setLicenseNumber(body.get("licenseNumber").toString());
        if (body.get("experienceYears") != null) driver.setExperienceYears(Integer.parseInt(body.get("experienceYears").toString()));
        return driverRepo.save(driver);
    }

    @Transactional
    public Ambulance ensureDriverLinkedAmbulance(Driver driver, Double lat, Double lng) {
        Optional<Ambulance> linkedOpt = ambulanceRepo.findByDriverId(driver.getId());
        if (linkedOpt.isPresent()) return linkedOpt.get();

        List<Ambulance> all = ambulanceRepo.findAll();
        Ambulance free = all.stream()
                .filter(a -> a.getDriver() == null && a.getStatus() == AmbulanceStatus.AVAILABLE)
                .findFirst()
                .orElseGet(() -> all.stream().filter(a -> a.getStatus() == AmbulanceStatus.AVAILABLE).findFirst().orElse(null));

        if (free != null) {
            free.setDriver(driver);
            if (lat != null && lng != null && free.getStatus() == AmbulanceStatus.AVAILABLE && !Boolean.TRUE.equals(free.getCustomBaseSpot())) {
                double[] st = stationOffsetCoords(lat, lng, Math.max(0, free.getId().intValue() - 1));
                free.setCurrentLat(st[0]);
                free.setCurrentLng(st[1]);
            }
            return ambulanceRepo.save(free);
        }

        Ambulance newAmb = new Ambulance();
        int idx = all.size();
        newAmb.setVehicleNumber("TN-30-EM-" + (1080 + idx + 1));
        newAmb.setAmbulanceType(AmbulanceType.ALS);
        newAmb.setEquipmentList("Defibrillator,ECG,Oxygen,TraumaKit,Stretcher");
        newAmb.setStatus(AmbulanceStatus.AVAILABLE);
        if (lat != null && lng != null) {
            double[] st = stationOffsetCoords(lat, lng, idx);
            newAmb.setCurrentLat(st[0]);
            newAmb.setCurrentLng(st[1]);
        } else {
            newAmb.setCurrentLat(12.9716);
            newAmb.setCurrentLng(77.5946);
        }
        newAmb.setFuelLevel(95);
        newAmb.setDriver(driver);
        return ambulanceRepo.save(newAmb);
    }

    private Map<String, Object> buildDriverLoginResponse(Driver driver, List<Hospital> added) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", driver.getId());
        out.put("fullName", driver.getFullName());
        out.put("phone", driver.getPhone());
        out.put("email", driver.getEmail());
        out.put("licenseNumber", driver.getLicenseNumber());
        out.put("experienceYears", driver.getExperienceYears());
        out.put("rating", driver.getRating());
        out.put("status", driver.getStatus());
        out.put("isNewRegistration", driver.getIsNewRegistration());
        out.put("registrationLat", driver.getRegistrationLat());
        out.put("registrationLng", driver.getRegistrationLng());
        out.put("registeredAt", driver.getRegisteredAt());
        out.put("addedHospitalsCount", added.size());
        out.put("discoveredHospitals", added);
        return out;
    }

    private Double parseDouble(Object val) {
        if (val == null || val.toString().isBlank() || "null".equalsIgnoreCase(val.toString())) return null;
        try {
            return Double.parseDouble(val.toString());
        } catch (Exception e) {
            return null;
        }
    }

    private double round5(double val) {
        return Math.round(val * 100000.0) / 100000.0;
    }
}

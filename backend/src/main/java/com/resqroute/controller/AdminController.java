package com.resqroute.controller;

import com.resqroute.model.*;
import com.resqroute.repository.*;
import com.resqroute.service.BillingService;
import com.resqroute.service.DriverSessionService;
import com.resqroute.service.EmergencyService;
import com.resqroute.service.HospitalDiscoveryService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin")
public class AdminController {

    private final AmbulanceRepository ambulanceRepo;
    private final DriverRepository driverRepo;
    private final UserRepository userRepo;
    private final HospitalRepository hospitalRepo;
    private final EmergencyRequestRepository requestRepo;
    private final AccidentDetailRepository accidentRepo;
    private final XaiDispatchLogRepository xaiRepo;
    private final EmergencyService emergencyService;
    private final DriverSessionService driverSessionService;
    private final HospitalDiscoveryService hospitalDiscoveryService;
    private final BillingService billingService;

    public AdminController(
            AmbulanceRepository ambulanceRepo,
            DriverRepository driverRepo,
            UserRepository userRepo,
            HospitalRepository hospitalRepo,
            EmergencyRequestRepository requestRepo,
            AccidentDetailRepository accidentRepo,
            XaiDispatchLogRepository xaiRepo,
            EmergencyService emergencyService,
            DriverSessionService driverSessionService,
            HospitalDiscoveryService hospitalDiscoveryService,
            BillingService billingService) {
        this.ambulanceRepo = ambulanceRepo;
        this.driverRepo = driverRepo;
        this.userRepo = userRepo;
        this.hospitalRepo = hospitalRepo;
        this.requestRepo = requestRepo;
        this.accidentRepo = accidentRepo;
        this.xaiRepo = xaiRepo;
        this.emergencyService = emergencyService;
        this.driverSessionService = driverSessionService;
        this.hospitalDiscoveryService = hospitalDiscoveryService;
        this.billingService = billingService;
    }

    @GetMapping("/overview")
    public ResponseEntity<Map<String, Object>> getOverview() {
        driverSessionService.pruneStaleDrivers();
        List<Ambulance> ambulances = ambulanceRepo.findAll();
        List<EmergencyRequest> requests = requestRepo.findAllByOrderByCreatedAtDesc();

        long availableCount = ambulances.stream()
                .filter(a -> a.getStatus() == AmbulanceStatus.AVAILABLE
                        && a.getDriver() != null
                        && a.getDriver().getStatus() == DriverStatus.ONLINE)
                .count();
        long dispatchedCount = ambulances.stream().filter(a -> a.getStatus() == AmbulanceStatus.DISPATCHED).count();
        long activeEmergencies = requests.stream()
                .filter(r -> r.getStatus() != RequestStatus.COMPLETED && r.getStatus() != RequestStatus.CANCELLED)
                .count();
        double avgEta = requests.stream()
                .filter(r -> r.getEstimatedEtaMinutes() != null)
                .mapToInt(EmergencyRequest::getEstimatedEtaMinutes)
                .average()
                .orElse(0.0);

        return ResponseEntity.ok(Map.of(
                "totalAmbulances", ambulances.size(),
                "availableAmbulances", availableCount,
                "dispatchedAmbulances", dispatchedCount,
                "activeEmergencies", activeEmergencies,
                "totalBookings", requests.size(),
                "averageEtaMinutes", Math.round(avgEta * 10.0) / 10.0,
                "totalDrivers", driverRepo.count(),
                "totalHospitals", hospitalRepo.count(),
                "totalAccidents", accidentRepo.count()
        ));
    }

    @GetMapping("/tariffs")
    public Map<String, Map<String, Object>> getTariffs() {
        return billingService.getTariffCatalog();
    }

    @PutMapping("/tariffs")
    public Map<String, Object> updateTariffs(@RequestBody Map<String, Object> payload) {
        Map<String, Map<String, Object>> updated = billingService.updateTariffs(payload);
        boolean applyEquipment = Boolean.TRUE.equals(payload.get("applyEquipmentToExisting"));
        if (applyEquipment) {
            for (Ambulance a : ambulanceRepo.findAll()) {
                if (a.getAmbulanceType() != null) {
                    a.setEquipmentList(billingService.getDefaultEquipment(a.getAmbulanceType()));
                    ambulanceRepo.save(a);
                }
            }
        }
        return Map.of("tariffs", updated, "appliedEquipmentToExisting", applyEquipment);
    }

    // Ambulances CRUD
    @GetMapping("/ambulances")
    public List<Ambulance> getAmbulances() { return ambulanceRepo.findAll(); }

    @PostMapping("/ambulances")
    public Ambulance createAmbulance(@RequestBody Ambulance ambulance) {
        if (ambulance.getEquipmentList() == null || ambulance.getEquipmentList().isBlank()) {
            ambulance.setEquipmentList(billingService.getDefaultEquipment(
                    ambulance.getAmbulanceType() != null ? ambulance.getAmbulanceType() : AmbulanceType.ALS));
        }
        return ambulanceRepo.save(ambulance);
    }

    @PutMapping("/ambulances/{id}")
    public Ambulance updateAmbulance(@PathVariable Long id, @RequestBody Ambulance body) {
        Ambulance existing = ambulanceRepo.findById(id).orElseThrow();
        existing.setVehicleNumber(body.getVehicleNumber());
        existing.setAmbulanceType(body.getAmbulanceType());
        existing.setEquipmentList(body.getEquipmentList());
        existing.setStatus(body.getStatus());
        existing.setFuelLevel(body.getFuelLevel());
        existing.setBaseFare(body.getBaseFare());
        existing.setRatePerKm(body.getRatePerKm());
        if (body.getCurrentLat() != null) existing.setCurrentLat(body.getCurrentLat());
        if (body.getCurrentLng() != null) existing.setCurrentLng(body.getCurrentLng());
        return ambulanceRepo.save(existing);
    }

    // Drivers CRUD
    @GetMapping("/drivers")
    public List<Driver> getDrivers() { return driverRepo.findAll(); }

    @PostMapping("/drivers")
    public Map<String, Object> createDriver(@RequestBody Map<String, Object> payload) {
        return driverSessionService.adminRegisterDriver(payload);
    }

    @PostMapping("/hospitals/discover")
    public Map<String, Object> discoverNearbyHospitals(@RequestBody(required = false) Map<String, Object> body) {
        Map<String, Object> payload = body != null ? body : Map.of();
        double lat = payload.get("lat") != null ? Double.parseDouble(payload.get("lat").toString()) : 12.9716;
        double lng = payload.get("lng") != null ? Double.parseDouble(payload.get("lng").toString()) : 77.5946;
        double radiusKm = payload.get("radiusKm") != null ? Double.parseDouble(payload.get("radiusKm").toString()) : 5.0;
        Long driverId = payload.get("driverId") != null ? Long.parseLong(payload.get("driverId").toString()) : null;
        List<Hospital> added = hospitalDiscoveryService.discoverAndSaveNearbyHospitals(lat, lng, radiusKm, driverId);
        return Map.of(
                "addedCount", added.size(),
                "addedHospitals", added,
                "totalHospitals", hospitalRepo.count()
        );
    }

    // Customers
    @GetMapping("/customers")
    public List<User> getCustomers() { return userRepo.findAll(); }

    @PostMapping("/customers")
    public User createCustomer(@RequestBody User user) { return userRepo.save(user); }

    // Emergency Requests & XAI Logs
    @GetMapping("/requests")
    public List<EmergencyRequest> getRequests() { return requestRepo.findAllByOrderByCreatedAtDesc(); }

    @PatchMapping("/requests/{id}/status")
    public EmergencyRequest updateRequestStatus(@PathVariable Long id, @RequestBody Map<String, String> body) {
        return emergencyService.updateStatus(id, RequestStatus.valueOf(body.get("status")));
    }

    @GetMapping("/xai-logs")
    public List<XaiDispatchLog> getXaiLogs() { return xaiRepo.findAllByOrderByCreatedAtDesc(); }

    // Accidents
    @GetMapping("/accidents")
    public List<AccidentDetail> getAccidents() { return accidentRepo.findAllByOrderByReportedAtDesc(); }

    @PostMapping("/accidents")
    public AccidentDetail createAccident(@RequestBody AccidentDetail detail) { return accidentRepo.save(detail); }

    // Hospitals
    @GetMapping("/hospitals")
    public List<Hospital> getHospitals() { return hospitalRepo.findAll(); }

    @PostMapping("/hospitals")
    public Hospital createHospital(@RequestBody Hospital hospital) { return hospitalRepo.save(hospital); }
}

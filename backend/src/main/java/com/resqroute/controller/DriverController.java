package com.resqroute.controller;

import com.resqroute.dto.EmergencyResponseDto;
import com.resqroute.dto.GpsUpdateDto;
import com.resqroute.dto.RouteSelectionDto;
import com.resqroute.dto.StatusUpdateDto;
import com.resqroute.model.*;
import com.resqroute.repository.DriverRepository;
import com.resqroute.service.DriverSessionService;
import com.resqroute.service.EmergencyService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.Objects;

@RestController
@RequestMapping("/api/driver")
public class DriverController {

    private final EmergencyService emergencyService;
    private final DriverSessionService driverSessionService;
    private final DriverRepository driverRepo;

    public DriverController(
            EmergencyService emergencyService,
            DriverSessionService driverSessionService,
            DriverRepository driverRepo) {
        this.emergencyService = emergencyService;
        this.driverSessionService = driverSessionService;
        this.driverRepo = driverRepo;
    }

    @GetMapping("/list")
    public ResponseEntity<List<Driver>> getAllDrivers() {
        emergencyService.monitorStandbyAutoLogins();
        return ResponseEntity.ok(driverRepo.findAll());
    }

    @PostMapping("/login-session")
    public ResponseEntity<Map<String, Object>> loginSession(@RequestBody Map<String, Object> body) {
        return ResponseEntity.ok(driverSessionService.loginSession(body));
    }

    @PostMapping("/{driverId}/heartbeat")
    public ResponseEntity<Map<String, Object>> heartbeat(
            @PathVariable Long driverId,
            @RequestBody(required = false) Map<String, Object> body) {
        return ResponseEntity.ok(driverSessionService.handleHeartbeat(driverId, body != null ? body : Map.of()));
    }

    @GetMapping("/{driverId}/dashboard")
    public ResponseEntity<Map<String, Object>> getDriverDashboard(@PathVariable Long driverId) {
        return ResponseEntity.ok(emergencyService.getDriverDashboard(driverId));
    }

    @PatchMapping("/{driverId}")
    public ResponseEntity<Driver> updateDriverProfile(
            @PathVariable Long driverId,
            @RequestBody Map<String, Object> body) {
        return ResponseEntity.ok(driverSessionService.updateDriverProfile(driverId, body));
    }

    @PatchMapping("/{driverId}/status")
    public ResponseEntity<Driver> updateDriverAvailability(
            @PathVariable Long driverId,
            @RequestBody Map<String, Object> body) {
        return ResponseEntity.ok(driverSessionService.updateDriverStatus(driverId, body));
    }

    @PostMapping("/requests/{requestId}/accept")
    public ResponseEntity<EmergencyRequest> acceptRequest(@PathVariable Long requestId, @RequestParam Long driverId) {
        return ResponseEntity.ok(emergencyService.acceptAssignment(requestId, driverId));
    }

    @PostMapping("/requests/{requestId}/decline")
    public ResponseEntity<EmergencyResponseDto> declineRequest(@PathVariable Long requestId, @RequestParam Long driverId) {
        return ResponseEntity.ok(emergencyService.declineAndRedispatch(requestId, driverId));
    }

    @PatchMapping("/requests/{requestId}/status")
    public ResponseEntity<EmergencyRequest> updateTripStatus(
            @PathVariable Long requestId,
            @Valid @RequestBody StatusUpdateDto dto) {
        return ResponseEntity.ok(emergencyService.updateStatus(requestId, dto.getStatus()));
    }

    @PatchMapping("/requests/{requestId}/route")
    public ResponseEntity<EmergencyRequest> selectRoute(
            @PathVariable Long requestId,
            @RequestBody RouteSelectionDto dto) {
        return ResponseEntity.ok(emergencyService.updateSelectedRoute(requestId, dto));
    }

    @PatchMapping("/requests/{requestId}/bill/pay")
    public ResponseEntity<EmergencyRequest> payEbill(
            @PathVariable Long requestId,
            @RequestBody(required = false) Map<String, Object> body) {
        String method = body != null ? Objects.toString(body.get("paymentMethod"), "UPI / Cash") : "UPI / Cash";
        return ResponseEntity.ok(emergencyService.markBillPaid(requestId, method));
    }

    @PostMapping("/gps")
    public ResponseEntity<Map<String, Object>> pushGps(@Valid @RequestBody GpsUpdateDto gps) {
        EmergencyRequest updated = emergencyService.updateLiveGps(gps);
        return ResponseEntity.ok(Map.of(
                "ok", true,
                "activeRequest", updated != null ? updated : Map.of()
        ));
    }
}

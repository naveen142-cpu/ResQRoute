package com.resqroute.controller;

import com.resqroute.dto.BookingRequestDto;
import com.resqroute.dto.EmergencyResponseDto;
import com.resqroute.model.EmergencyRequest;
import com.resqroute.model.Hospital;
import com.resqroute.model.User;
import com.resqroute.repository.EmergencyRequestRepository;
import com.resqroute.repository.HospitalRepository;
import com.resqroute.service.EmergencyService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.Objects;

@RestController
@RequestMapping("/api/customer")
public class CustomerController {

    private final EmergencyService emergencyService;
    private final EmergencyRequestRepository requestRepo;
    private final HospitalRepository hospitalRepo;

    public CustomerController(
            EmergencyService emergencyService,
            EmergencyRequestRepository requestRepo,
            HospitalRepository hospitalRepo) {
        this.emergencyService = emergencyService;
        this.requestRepo = requestRepo;
        this.hospitalRepo = hospitalRepo;
    }

    @PostMapping("/bookings")
    public ResponseEntity<EmergencyResponseDto> bookAmbulance(@Valid @RequestBody BookingRequestDto dto) {
        return ResponseEntity.ok(emergencyService.createEmergency(dto));
    }

    @PostMapping("/bookings/bulk")
    public ResponseEntity<Map<String, Object>> bookBulkAmbulances(@Valid @RequestBody BookingRequestDto dto) {
        return ResponseEntity.ok(emergencyService.createBulkEmergencies(dto));
    }

    @PostMapping("/escalate")
    public ResponseEntity<Map<String, Object>> escalateMassCasualty(@Valid @RequestBody BookingRequestDto dto) {
        return ResponseEntity.ok(emergencyService.escalateMassCasualty(dto));
    }

    @GetMapping("/bookings/{id}")
    public ResponseEntity<EmergencyResponseDto> getBooking(@PathVariable Long id) {
        return ResponseEntity.ok(emergencyService.getEmergencyDetails(id));
    }

    @GetMapping("/bookings/user/{customerId}")
    public ResponseEntity<List<EmergencyRequest>> getCustomerBookings(@PathVariable Long customerId) {
        return ResponseEntity.ok(requestRepo.findByCustomerIdOrderByCreatedAtDesc(customerId));
    }

    @PostMapping("/login-session")
    public ResponseEntity<User> customerLoginSession(@RequestBody Map<String, Object> body) {
        Long id = body.get("customerId") != null ? Long.parseLong(body.get("customerId").toString()) : null;
        String name = Objects.toString(body.get("name"), Objects.toString(body.get("fullName"), ""));
        String phone = Objects.toString(body.get("phone"), "");
        String email = Objects.toString(body.get("email"), "");
        return ResponseEntity.ok(emergencyService.upsertCustomer(id, name, phone, email));
    }

    @PatchMapping("/{customerId}")
    public ResponseEntity<User> updateCustomerProfile(
            @PathVariable Long customerId,
            @RequestBody Map<String, Object> body) {
        return ResponseEntity.ok(emergencyService.updateCustomerProfile(customerId, body));
    }

    @GetMapping("/hospitals")
    public ResponseEntity<List<Hospital>> getHospitals() {
        return ResponseEntity.ok(hospitalRepo.findAll());
    }
}

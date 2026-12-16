package com.resqroute.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.*;
import java.time.Instant;
import java.util.List;
import java.util.Map;

@Entity
@Table(name = "emergency_requests")
public class EmergencyRequest {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne
    @JoinColumn(name = "customer_id", nullable = false)
    private User customer;

    @Column(name = "patient_name", length = 120)
    private String patientName;

    @ManyToOne
    @JoinColumn(name = "ambulance_id")
    private Ambulance ambulance;

    @ManyToOne
    @JoinColumn(name = "driver_id")
    private Driver driver;

    @ManyToOne
    @JoinColumn(name = "hospital_id")
    private Hospital hospital;

    @Enumerated(EnumType.STRING)
    @Column(name = "emergency_type", nullable = false, length = 30)
    private EmergencyType emergencyType;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Severity severity = Severity.HIGH;

    @Column(name = "pickup_lat", nullable = false)
    private Double pickupLat;

    @Column(name = "pickup_lng", nullable = false)
    private Double pickupLng;

    @Column(name = "pickup_address")
    private String pickupAddress;

    @Column(name = "patient_notes", columnDefinition = "TEXT")
    private String patientNotes;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 30)
    private RequestStatus status = RequestStatus.REQUESTED;

    @Column(name = "estimated_distance_km")
    private Double estimatedDistanceKm;

    @Column(name = "estimated_eta_minutes")
    private Integer estimatedEtaMinutes;

    @Column(name = "selected_route_index")
    private Integer selectedRouteIndex;

    @Column(name = "selected_route_label", length = 180)
    private String selectedRouteLabel;

    @Column(name = "previous_route_label", length = 180)
    private String previousRouteLabel;

    @Column(name = "route_confirmed_by_driver")
    private Boolean routeConfirmedByDriver = false;

    @Column(name = "route_change_count")
    private Integer routeChangeCount = 0;

    private static final ObjectMapper JSON_MAPPER = new ObjectMapper();

    @Column(name = "route_updated_at")
    private Instant routeUpdatedAt;

    @Column(name = "route_leg", length = 30)
    private String routeLeg = "TO_PICKUP";

    @Column(name = "trip_started_at")
    private Instant tripStartedAt;

    @Column(name = "arrived_at_pickup_at")
    private Instant arrivedAtPickupAt;

    @Column(name = "completed_at")
    private Instant completedAt;

    @Column(name = "initial_pickup_km")
    private Double initialPickupKm = 0.0;

    @Column(name = "pickup_leg_km")
    private Double pickupLegKm = 0.0;

    @Column(name = "hospital_leg_km")
    private Double hospitalLegKm = 0.0;

    @Column(name = "distance_travelled_km")
    private Double distanceTravelledKm = 0.0;

    @Column(name = "pickup_route_distance_km")
    private Double pickupRouteDistanceKm;

    @Column(name = "hospital_route_distance_km")
    private Double hospitalRouteDistanceKm;

    @Column(name = "last_amb_lat")
    private Double lastAmbLat;

    @Column(name = "last_amb_lng")
    private Double lastAmbLng;

    @Column(name = "standby_target_driver_id")
    private Long standbyTargetDriverId;

    @Column(name = "standby_target_driver_name", length = 120)
    private String standbyTargetDriverName;

    @Column(name = "standby_target_vehicle", length = 40)
    private String standbyTargetVehicle;

    @Column(name = "standby_target_amb_type", length = 20)
    private String standbyTargetAmbType;

    @Column(name = "auto_login_seconds")
    private Integer autoLoginSeconds;

    @Column(name = "auto_login_at")
    private Instant autoLoginAt;

    @Column(name = "auto_logged_in")
    private Boolean autoLoggedIn = false;

    @Column(name = "auto_logged_in_at")
    private Instant autoLoggedInAt;

    @Column(name = "auto_login_note", length = 255)
    private String autoLoginNote;

    @JsonIgnore
    @Column(name = "selected_route_data_json", columnDefinition = "LONGTEXT")
    private String selectedRouteDataJson;

    @JsonIgnore
    @Column(name = "predicted_routes_json", columnDefinition = "LONGTEXT")
    private String predictedRoutesJson;

    @JsonIgnore
    @Column(name = "ebill_json", columnDefinition = "LONGTEXT")
    private String ebillJson;

    @Column(name = "created_at", updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at")
    private Instant updatedAt = Instant.now();

    @PreUpdate
    public void onUpdate() {
        this.updatedAt = Instant.now();
    }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public User getCustomer() { return customer; }
    public void setCustomer(User customer) { this.customer = customer; }
    public String getPatientName() { return patientName; }
    public void setPatientName(String patientName) { this.patientName = patientName; }
    public Ambulance getAmbulance() { return ambulance; }
    public void setAmbulance(Ambulance ambulance) { this.ambulance = ambulance; }
    public Driver getDriver() { return driver; }
    public void setDriver(Driver driver) { this.driver = driver; }
    public Hospital getHospital() { return hospital; }
    public void setHospital(Hospital hospital) { this.hospital = hospital; }
    public EmergencyType getEmergencyType() { return emergencyType; }
    public void setEmergencyType(EmergencyType emergencyType) { this.emergencyType = emergencyType; }
    public Severity getSeverity() { return severity; }
    public void setSeverity(Severity severity) { this.severity = severity; }
    public Double getPickupLat() { return pickupLat; }
    public void setPickupLat(Double pickupLat) { this.pickupLat = pickupLat; }
    public Double getPickupLng() { return pickupLng; }
    public void setPickupLng(Double pickupLng) { this.pickupLng = pickupLng; }
    public String getPickupAddress() { return pickupAddress; }
    public void setPickupAddress(String pickupAddress) { this.pickupAddress = pickupAddress; }
    public String getPatientNotes() { return patientNotes; }
    public void setPatientNotes(String patientNotes) { this.patientNotes = patientNotes; }
    public RequestStatus getStatus() { return status; }
    public void setStatus(RequestStatus status) { this.status = status; }
    public Double getEstimatedDistanceKm() { return estimatedDistanceKm; }
    public void setEstimatedDistanceKm(Double estimatedDistanceKm) { this.estimatedDistanceKm = estimatedDistanceKm; }
    public Integer getEstimatedEtaMinutes() { return estimatedEtaMinutes; }
    public void setEstimatedEtaMinutes(Integer estimatedEtaMinutes) { this.estimatedEtaMinutes = estimatedEtaMinutes; }
    public Integer getSelectedRouteIndex() { return selectedRouteIndex; }
    public void setSelectedRouteIndex(Integer selectedRouteIndex) { this.selectedRouteIndex = selectedRouteIndex; }
    public String getSelectedRouteLabel() { return selectedRouteLabel; }
    public void setSelectedRouteLabel(String selectedRouteLabel) { this.selectedRouteLabel = selectedRouteLabel; }
    public String getPreviousRouteLabel() { return previousRouteLabel; }
    public void setPreviousRouteLabel(String previousRouteLabel) { this.previousRouteLabel = previousRouteLabel; }
    public Boolean getRouteConfirmedByDriver() { return routeConfirmedByDriver; }
    public void setRouteConfirmedByDriver(Boolean routeConfirmedByDriver) { this.routeConfirmedByDriver = routeConfirmedByDriver; }
    public Integer getRouteChangeCount() { return routeChangeCount; }
    public void setRouteChangeCount(Integer routeChangeCount) { this.routeChangeCount = routeChangeCount; }
    public Instant getRouteUpdatedAt() { return routeUpdatedAt; }
    public void setRouteUpdatedAt(Instant routeUpdatedAt) { this.routeUpdatedAt = routeUpdatedAt; }
    public String getRouteLeg() { return routeLeg; }
    public void setRouteLeg(String routeLeg) { this.routeLeg = routeLeg; }
    public Instant getTripStartedAt() { return tripStartedAt; }
    public void setTripStartedAt(Instant tripStartedAt) { this.tripStartedAt = tripStartedAt; }
    public Instant getArrivedAtPickupAt() { return arrivedAtPickupAt; }
    public void setArrivedAtPickupAt(Instant arrivedAtPickupAt) { this.arrivedAtPickupAt = arrivedAtPickupAt; }
    public Instant getCompletedAt() { return completedAt; }
    public void setCompletedAt(Instant completedAt) { this.completedAt = completedAt; }
    public Double getInitialPickupKm() { return initialPickupKm; }
    public void setInitialPickupKm(Double initialPickupKm) { this.initialPickupKm = initialPickupKm; }
    public Double getPickupLegKm() { return pickupLegKm; }
    public void setPickupLegKm(Double pickupLegKm) { this.pickupLegKm = pickupLegKm; }
    public Double getHospitalLegKm() { return hospitalLegKm; }
    public void setHospitalLegKm(Double hospitalLegKm) { this.hospitalLegKm = hospitalLegKm; }
    public Double getDistanceTravelledKm() { return distanceTravelledKm; }
    public void setDistanceTravelledKm(Double distanceTravelledKm) { this.distanceTravelledKm = distanceTravelledKm; }
    public Double getPickupRouteDistanceKm() { return pickupRouteDistanceKm; }
    public void setPickupRouteDistanceKm(Double pickupRouteDistanceKm) { this.pickupRouteDistanceKm = pickupRouteDistanceKm; }
    public Double getHospitalRouteDistanceKm() { return hospitalRouteDistanceKm; }
    public void setHospitalRouteDistanceKm(Double hospitalRouteDistanceKm) { this.hospitalRouteDistanceKm = hospitalRouteDistanceKm; }
    public Double getLastAmbLat() { return lastAmbLat; }
    public void setLastAmbLat(Double lastAmbLat) { this.lastAmbLat = lastAmbLat; }
    public Double getLastAmbLng() { return lastAmbLng; }
    public void setLastAmbLng(Double lastAmbLng) { this.lastAmbLng = lastAmbLng; }
    public Long getStandbyTargetDriverId() { return standbyTargetDriverId; }
    public void setStandbyTargetDriverId(Long standbyTargetDriverId) { this.standbyTargetDriverId = standbyTargetDriverId; }
    public String getStandbyTargetDriverName() { return standbyTargetDriverName; }
    public void setStandbyTargetDriverName(String standbyTargetDriverName) { this.standbyTargetDriverName = standbyTargetDriverName; }
    public String getStandbyTargetVehicle() { return standbyTargetVehicle; }
    public void setStandbyTargetVehicle(String standbyTargetVehicle) { this.standbyTargetVehicle = standbyTargetVehicle; }
    public String getStandbyTargetAmbType() { return standbyTargetAmbType; }
    public void setStandbyTargetAmbType(String standbyTargetAmbType) { this.standbyTargetAmbType = standbyTargetAmbType; }
    public Integer getAutoLoginSeconds() { return autoLoginSeconds; }
    public void setAutoLoginSeconds(Integer autoLoginSeconds) { this.autoLoginSeconds = autoLoginSeconds; }
    public Instant getAutoLoginAt() { return autoLoginAt; }
    public void setAutoLoginAt(Instant autoLoginAt) { this.autoLoginAt = autoLoginAt; }
    public Boolean getAutoLoggedIn() { return autoLoggedIn; }
    public void setAutoLoggedIn(Boolean autoLoggedIn) { this.autoLoggedIn = autoLoggedIn; }
    public Instant getAutoLoggedInAt() { return autoLoggedInAt; }
    public void setAutoLoggedInAt(Instant autoLoggedInAt) { this.autoLoggedInAt = autoLoggedInAt; }
    public String getAutoLoginNote() { return autoLoginNote; }
    public void setAutoLoginNote(String autoLoginNote) { this.autoLoginNote = autoLoginNote; }

    public String getSelectedRouteDataJson() { return selectedRouteDataJson; }
    public void setSelectedRouteDataJson(String selectedRouteDataJson) { this.selectedRouteDataJson = selectedRouteDataJson; }
    public String getPredictedRoutesJson() { return predictedRoutesJson; }
    public void setPredictedRoutesJson(String predictedRoutesJson) { this.predictedRoutesJson = predictedRoutesJson; }
    public String getEbillJson() { return ebillJson; }
    public void setEbillJson(String ebillJson) { this.ebillJson = ebillJson; }

    @JsonProperty("selectedRouteData")
    public Map<String, Object> getSelectedRouteData() {
        if (selectedRouteDataJson == null || selectedRouteDataJson.isBlank()) return null;
        try {
            return JSON_MAPPER.readValue(selectedRouteDataJson, new TypeReference<>() {});
        } catch (Exception e) {
            return null;
        }
    }

    @JsonProperty("predictedRoutes")
    public List<Map<String, Object>> getPredictedRoutes() {
        if (predictedRoutesJson == null || predictedRoutesJson.isBlank()) return null;
        try {
            return JSON_MAPPER.readValue(predictedRoutesJson, new TypeReference<>() {});
        } catch (Exception e) {
            return null;
        }
    }

    @JsonProperty("ebill")
    public Map<String, Object> getEbill() {
        if (ebillJson == null || ebillJson.isBlank()) return null;
        try {
            return JSON_MAPPER.readValue(ebillJson, new TypeReference<>() {});
        } catch (Exception e) {
            return null;
        }
    }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}

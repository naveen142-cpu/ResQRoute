package com.resqroute.model;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "ambulances")
public class Ambulance {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "vehicle_number", nullable = false, unique = true, length = 40)
    private String vehicleNumber;

    @Enumerated(EnumType.STRING)
    @Column(name = "ambulance_type", nullable = false, length = 20)
    private AmbulanceType ambulanceType;

    @Column(name = "equipment_list", nullable = false, columnDefinition = "TEXT")
    private String equipmentList;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private AmbulanceStatus status = AmbulanceStatus.AVAILABLE;

    @Column(name = "current_lat", nullable = false)
    private Double currentLat;

    @Column(name = "current_lng", nullable = false)
    private Double currentLng;

    @Column(name = "fuel_level", nullable = false)
    private Integer fuelLevel = 100;

    @Column(name = "base_fare")
    private Integer baseFare;

    @Column(name = "rate_per_km")
    private Integer ratePerKm;

    @Column(name = "current_speed_kmh")
    private Double currentSpeedKmh = 0.0;

    @Column(name = "custom_base_spot")
    private Boolean customBaseSpot = false;

    @OneToOne
    @JoinColumn(name = "driver_id", unique = true)
    private Driver driver;

    @Column(name = "last_updated")
    private Instant lastUpdated = Instant.now();

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getVehicleNumber() { return vehicleNumber; }
    public void setVehicleNumber(String vehicleNumber) { this.vehicleNumber = vehicleNumber; }
    public AmbulanceType getAmbulanceType() { return ambulanceType; }
    public void setAmbulanceType(AmbulanceType ambulanceType) { this.ambulanceType = ambulanceType; }
    public String getEquipmentList() { return equipmentList; }
    public void setEquipmentList(String equipmentList) { this.equipmentList = equipmentList; }
    public AmbulanceStatus getStatus() { return status; }
    public void setStatus(AmbulanceStatus status) { this.status = status; }
    public Double getCurrentLat() { return currentLat; }
    public void setCurrentLat(Double currentLat) { this.currentLat = currentLat; }
    public Double getCurrentLng() { return currentLng; }
    public void setCurrentLng(Double currentLng) { this.currentLng = currentLng; }
    public Integer getFuelLevel() { return fuelLevel; }
    public void setFuelLevel(Integer fuelLevel) { this.fuelLevel = fuelLevel; }
    public Integer getBaseFare() { return baseFare; }
    public void setBaseFare(Integer baseFare) { this.baseFare = baseFare; }
    public Integer getRatePerKm() { return ratePerKm; }
    public void setRatePerKm(Integer ratePerKm) { this.ratePerKm = ratePerKm; }
    public Double getCurrentSpeedKmh() { return currentSpeedKmh; }
    public void setCurrentSpeedKmh(Double currentSpeedKmh) { this.currentSpeedKmh = currentSpeedKmh; }
    public Boolean getCustomBaseSpot() { return customBaseSpot; }
    public void setCustomBaseSpot(Boolean customBaseSpot) { this.customBaseSpot = customBaseSpot; }
    public Driver getDriver() { return driver; }
    public void setDriver(Driver driver) { this.driver = driver; }
    public Instant getLastUpdated() { return lastUpdated; }
    public void setLastUpdated(Instant lastUpdated) { this.lastUpdated = lastUpdated; }
}

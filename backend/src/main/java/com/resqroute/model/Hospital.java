package com.resqroute.model;

import jakarta.persistence.*;

@Entity
@Table(name = "hospitals")
public class Hospital {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 160)
    private String name;

    @Column(nullable = false)
    private String address;

    @Column(nullable = false, length = 30)
    private String phone;

    @Column(nullable = false)
    private Double lat;

    @Column(nullable = false)
    private Double lng;

    @Enumerated(EnumType.STRING)
    @Column(name = "trauma_level", nullable = false, length = 20)
    private TraumaLevel traumaLevel = TraumaLevel.LEVEL_1;

    @Column(name = "available_er_beds", nullable = false)
    private Integer availableErBeds = 10;

    @Column(name = "available_icu_beds", nullable = false)
    private Integer availableIcuBeds = 5;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String specialties;

    @Column(length = 40)
    private String source;

    @Column(name = "discovered_for_driver_id")
    private Long discoveredForDriverId;

    @Column(name = "discovered_at")
    private java.time.Instant discoveredAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getAddress() { return address; }
    public void setAddress(String address) { this.address = address; }
    public String getPhone() { return phone; }
    public void setPhone(String phone) { this.phone = phone; }
    public Double getLat() { return lat; }
    public void setLat(Double lat) { this.lat = lat; }
    public Double getLng() { return lng; }
    public void setLng(Double lng) { this.lng = lng; }
    public TraumaLevel getTraumaLevel() { return traumaLevel; }
    public void setTraumaLevel(TraumaLevel traumaLevel) { this.traumaLevel = traumaLevel; }
    public Integer getAvailableErBeds() { return availableErBeds; }
    public void setAvailableErBeds(Integer availableErBeds) { this.availableErBeds = availableErBeds; }
    public Integer getAvailableIcuBeds() { return availableIcuBeds; }
    public void setAvailableIcuBeds(Integer availableIcuBeds) { this.availableIcuBeds = availableIcuBeds; }
    public String getSpecialties() { return specialties; }
    public void setSpecialties(String specialties) { this.specialties = specialties; }
    public String getSource() { return source; }
    public void setSource(String source) { this.source = source; }
    public Long getDiscoveredForDriverId() { return discoveredForDriverId; }
    public void setDiscoveredForDriverId(Long discoveredForDriverId) { this.discoveredForDriverId = discoveredForDriverId; }
    public java.time.Instant getDiscoveredAt() { return discoveredAt; }
    public void setDiscoveredAt(java.time.Instant discoveredAt) { this.discoveredAt = discoveredAt; }
}

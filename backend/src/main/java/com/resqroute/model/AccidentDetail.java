package com.resqroute.model;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "accident_details")
public class AccidentDetail {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne
    @JoinColumn(name = "emergency_request_id", nullable = false)
    private EmergencyRequest emergencyRequest;

    @Column(name = "location_description", nullable = false)
    private String locationDescription;

    @Column(nullable = false)
    private Double lat;

    @Column(nullable = false)
    private Double lng;

    @Column(name = "accident_type", nullable = false, length = 100)
    private String accidentType;

    @Column(name = "casualties_count", nullable = false)
    private Integer casualtiesCount = 1;

    @Column(name = "vehicles_involved", nullable = false)
    private Integer vehiclesInvolved = 1;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Severity severity = Severity.HIGH;

    @Column(name = "responder_notes", columnDefinition = "TEXT")
    private String responderNotes;

    @Column(name = "reported_at", updatable = false)
    private Instant reportedAt = Instant.now();

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public EmergencyRequest getEmergencyRequest() { return emergencyRequest; }
    public void setEmergencyRequest(EmergencyRequest emergencyRequest) { this.emergencyRequest = emergencyRequest; }
    public String getLocationDescription() { return locationDescription; }
    public void setLocationDescription(String locationDescription) { this.locationDescription = locationDescription; }
    public Double getLat() { return lat; }
    public void setLat(Double lat) { this.lat = lat; }
    public Double getLng() { return lng; }
    public void setLng(Double lng) { this.lng = lng; }
    public String getAccidentType() { return accidentType; }
    public void setAccidentType(String accidentType) { this.accidentType = accidentType; }
    public Integer getCasualtiesCount() { return casualtiesCount; }
    public void setCasualtiesCount(Integer casualtiesCount) { this.casualtiesCount = casualtiesCount; }
    public Integer getVehiclesInvolved() { return vehiclesInvolved; }
    public void setVehiclesInvolved(Integer vehiclesInvolved) { this.vehiclesInvolved = vehiclesInvolved; }
    public Severity getSeverity() { return severity; }
    public void setSeverity(Severity severity) { this.severity = severity; }
    public String getResponderNotes() { return responderNotes; }
    public void setResponderNotes(String responderNotes) { this.responderNotes = responderNotes; }
    public Instant getReportedAt() { return reportedAt; }
    public void setReportedAt(Instant reportedAt) { this.reportedAt = reportedAt; }
}

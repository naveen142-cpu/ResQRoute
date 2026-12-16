package com.resqroute.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.*;
import java.time.Instant;
import java.util.Map;

@Entity
@Table(name = "xai_dispatch_logs")
public class XaiDispatchLog {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne
    @JoinColumn(name = "emergency_request_id", nullable = false)
    private EmergencyRequest emergencyRequest;

    @ManyToOne
    @JoinColumn(name = "selected_ambulance_id", nullable = false)
    private Ambulance selectedAmbulance;

    @Column(name = "total_score", nullable = false)
    private Double totalScore;

    @Column(name = "availability_score", nullable = false)
    private Double availabilityScore;

    @Column(name = "eta_score", nullable = false)
    private Double etaScore;

    @Column(name = "equipment_score", nullable = false)
    private Double equipmentScore;

    @Column(name = "estimated_eta_minutes", nullable = false)
    private Integer estimatedEtaMinutes;

    @Column(name = "estimated_distance_km", nullable = false)
    private Double estimatedDistanceKm;

    @Column(name = "matched_equipment", columnDefinition = "TEXT")
    private String matchedEquipment;

    @Column(name = "missing_equipment", columnDefinition = "TEXT")
    private String missingEquipment;

    @Column(name = "explanation_summary", nullable = false, columnDefinition = "TEXT")
    private String explanationSummary;

    @Column(name = "candidate_breakdown_json", columnDefinition = "LONGTEXT")
    private String candidateBreakdownJson;

    private static final ObjectMapper JSON_MAPPER = new ObjectMapper();

    @Column(name = "ml_model", length = 160)
    private String mlModel;

    @JsonIgnore
    @Column(name = "shap_contributions_json", columnDefinition = "LONGTEXT")
    private String shapContributionsJson;

    @Column(name = "created_at", updatable = false)
    private Instant createdAt = Instant.now();

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public EmergencyRequest getEmergencyRequest() { return emergencyRequest; }
    public void setEmergencyRequest(EmergencyRequest emergencyRequest) { this.emergencyRequest = emergencyRequest; }
    public Ambulance getSelectedAmbulance() { return selectedAmbulance; }
    public void setSelectedAmbulance(Ambulance selectedAmbulance) { this.selectedAmbulance = selectedAmbulance; }
    public Double getTotalScore() { return totalScore; }
    public void setTotalScore(Double totalScore) { this.totalScore = totalScore; }
    public Double getAvailabilityScore() { return availabilityScore; }
    public void setAvailabilityScore(Double availabilityScore) { this.availabilityScore = availabilityScore; }
    public Double getEtaScore() { return etaScore; }
    public void setEtaScore(Double etaScore) { this.etaScore = etaScore; }
    public Double getEquipmentScore() { return equipmentScore; }
    public void setEquipmentScore(Double equipmentScore) { this.equipmentScore = equipmentScore; }
    public Integer getEstimatedEtaMinutes() { return estimatedEtaMinutes; }
    public void setEstimatedEtaMinutes(Integer estimatedEtaMinutes) { this.estimatedEtaMinutes = estimatedEtaMinutes; }
    public Double getEstimatedDistanceKm() { return estimatedDistanceKm; }
    public void setEstimatedDistanceKm(Double estimatedDistanceKm) { this.estimatedDistanceKm = estimatedDistanceKm; }
    public String getMatchedEquipment() { return matchedEquipment; }
    public void setMatchedEquipment(String matchedEquipment) { this.matchedEquipment = matchedEquipment; }
    public String getMissingEquipment() { return missingEquipment; }
    public void setMissingEquipment(String missingEquipment) { this.missingEquipment = missingEquipment; }
    public String getExplanationSummary() { return explanationSummary; }
    public void setExplanationSummary(String explanationSummary) { this.explanationSummary = explanationSummary; }
    public String getCandidateBreakdownJson() { return candidateBreakdownJson; }
    public void setCandidateBreakdownJson(String candidateBreakdownJson) { this.candidateBreakdownJson = candidateBreakdownJson; }
    public String getMlModel() { return mlModel; }
    public void setMlModel(String mlModel) { this.mlModel = mlModel; }
    public String getShapContributionsJson() { return shapContributionsJson; }
    public void setShapContributionsJson(String shapContributionsJson) { this.shapContributionsJson = shapContributionsJson; }

    @JsonProperty("shapContributions")
    public Map<String, Object> getShapContributions() {
        if (shapContributionsJson == null || shapContributionsJson.isBlank()) return null;
        try {
            return JSON_MAPPER.readValue(shapContributionsJson, new TypeReference<>() {});
        } catch (Exception e) {
            return null;
        }
    }

    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}

package com.resqroute.dto;

import java.util.List;
import java.util.Map;

public class XaiCandidateDto {
    private Long ambulanceId;
    private Long driverId;
    private String vehicleNumber;
    private String ambulanceType;
    private String driverName;
    private String mlModel;
    private Map<String, Object> shapContributions;
    private double totalScore;
    private double availabilityScore;
    private double etaScore;
    private double equipmentScore;
    private double distanceKm;
    private int etaMinutes;
    private List<String> matchedEquipment;
    private List<String> missingEquipment;
    private String summaryReason;

    public Long getAmbulanceId() { return ambulanceId; }
    public void setAmbulanceId(Long ambulanceId) { this.ambulanceId = ambulanceId; }
    public Long getDriverId() { return driverId; }
    public void setDriverId(Long driverId) { this.driverId = driverId; }
    public String getVehicleNumber() { return vehicleNumber; }
    public void setVehicleNumber(String vehicleNumber) { this.vehicleNumber = vehicleNumber; }
    public String getAmbulanceType() { return ambulanceType; }
    public void setAmbulanceType(String ambulanceType) { this.ambulanceType = ambulanceType; }
    public String getDriverName() { return driverName; }
    public void setDriverName(String driverName) { this.driverName = driverName; }
    public String getMlModel() { return mlModel; }
    public void setMlModel(String mlModel) { this.mlModel = mlModel; }
    public Map<String, Object> getShapContributions() { return shapContributions; }
    public void setShapContributions(Map<String, Object> shapContributions) { this.shapContributions = shapContributions; }
    public double getTotalScore() { return totalScore; }
    public void setTotalScore(double totalScore) { this.totalScore = totalScore; }
    public double getAvailabilityScore() { return availabilityScore; }
    public void setAvailabilityScore(double availabilityScore) { this.availabilityScore = availabilityScore; }
    public double getEtaScore() { return etaScore; }
    public void setEtaScore(double etaScore) { this.etaScore = etaScore; }
    public double getEquipmentScore() { return equipmentScore; }
    public void setEquipmentScore(double equipmentScore) { this.equipmentScore = equipmentScore; }
    public double getDistanceKm() { return distanceKm; }
    public void setDistanceKm(double distanceKm) { this.distanceKm = distanceKm; }
    public int getEtaMinutes() { return etaMinutes; }
    public void setEtaMinutes(int etaMinutes) { this.etaMinutes = etaMinutes; }
    public List<String> getMatchedEquipment() { return matchedEquipment; }
    public void setMatchedEquipment(List<String> matchedEquipment) { this.matchedEquipment = matchedEquipment; }
    public List<String> getMissingEquipment() { return missingEquipment; }
    public void setMissingEquipment(List<String> missingEquipment) { this.missingEquipment = missingEquipment; }
    public String getSummaryReason() { return summaryReason; }
    public void setSummaryReason(String summaryReason) { this.summaryReason = summaryReason; }
}

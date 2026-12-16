package com.resqroute.dto;

import jakarta.validation.constraints.NotNull;

public class GpsUpdateDto {
    @NotNull
    private Long ambulanceId;
    private Long emergencyRequestId;

    @NotNull
    private Double lat;

    @NotNull
    private Double lng;

    private Double speedKmh = 45.0;
    private Boolean isCustomBase = false;

    public Long getAmbulanceId() { return ambulanceId; }
    public void setAmbulanceId(Long ambulanceId) { this.ambulanceId = ambulanceId; }
    public Long getEmergencyRequestId() { return emergencyRequestId; }
    public void setEmergencyRequestId(Long emergencyRequestId) { this.emergencyRequestId = emergencyRequestId; }
    public Double getLat() { return lat; }
    public void setLat(Double lat) { this.lat = lat; }
    public Double getLng() { return lng; }
    public void setLng(Double lng) { this.lng = lng; }
    public Double getSpeedKmh() { return speedKmh; }
    public void setSpeedKmh(Double speedKmh) { this.speedKmh = speedKmh; }
    public Boolean getIsCustomBase() { return isCustomBase; }
    public void setIsCustomBase(Boolean isCustomBase) { this.isCustomBase = isCustomBase; }
}

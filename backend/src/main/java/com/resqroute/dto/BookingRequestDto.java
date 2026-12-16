package com.resqroute.dto;

import com.resqroute.model.EmergencyType;
import com.resqroute.model.Severity;
import jakarta.validation.constraints.NotNull;

public class BookingRequestDto {
    private Long customerId;
    private String customerName;
    private String customerPhone;
    private String customerEmail;
    private String patientName;

    @NotNull
    private EmergencyType emergencyType;

    @NotNull
    private Severity severity = Severity.HIGH;

    @NotNull
    private Double pickupLat;

    @NotNull
    private Double pickupLng;

    private String pickupAddress;
    private String patientNotes;
    private Boolean bookingForSelf = false;
    private Long preferredHospitalId;
    private Long preferredDriverId;
    private Integer ambulanceCount = 1;
    private Boolean isAccident = false;
    private Integer casualtiesCount = 1;
    private Integer vehiclesInvolved = 1;

    public Long getCustomerId() { return customerId; }
    public void setCustomerId(Long customerId) { this.customerId = customerId; }
    public String getCustomerName() { return customerName; }
    public void setCustomerName(String customerName) { this.customerName = customerName; }
    public String getCustomerPhone() { return customerPhone; }
    public void setCustomerPhone(String customerPhone) { this.customerPhone = customerPhone; }
    public String getCustomerEmail() { return customerEmail; }
    public void setCustomerEmail(String customerEmail) { this.customerEmail = customerEmail; }
    public String getPatientName() { return patientName; }
    public void setPatientName(String patientName) { this.patientName = patientName; }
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
    public Boolean getBookingForSelf() { return bookingForSelf; }
    public void setBookingForSelf(Boolean bookingForSelf) { this.bookingForSelf = bookingForSelf; }
    public Long getPreferredHospitalId() { return preferredHospitalId; }
    public void setPreferredHospitalId(Long preferredHospitalId) { this.preferredHospitalId = preferredHospitalId; }
    public Long getPreferredDriverId() { return preferredDriverId; }
    public void setPreferredDriverId(Long preferredDriverId) { this.preferredDriverId = preferredDriverId; }
    public Integer getAmbulanceCount() { return ambulanceCount; }
    public void setAmbulanceCount(Integer ambulanceCount) { this.ambulanceCount = ambulanceCount; }
    public Boolean getIsAccident() { return isAccident; }
    public void setIsAccident(Boolean isAccident) { this.isAccident = isAccident; }
    public Integer getCasualtiesCount() { return casualtiesCount; }
    public void setCasualtiesCount(Integer casualtiesCount) { this.casualtiesCount = casualtiesCount; }
    public Integer getVehiclesInvolved() { return vehiclesInvolved; }
    public void setVehiclesInvolved(Integer vehiclesInvolved) { this.vehiclesInvolved = vehiclesInvolved; }
}

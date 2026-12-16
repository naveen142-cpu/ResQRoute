package com.resqroute.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.resqroute.model.EmergencyRequest;
import com.resqroute.model.XaiDispatchLog;
import java.util.List;

@JsonInclude(JsonInclude.Include.NON_NULL)
public class EmergencyResponseDto {
    private EmergencyRequest request;
    private XaiDispatchLog xaiLog;
    private List<XaiCandidateDto> candidates;
    private Boolean noDriversFound;
    private String message;
    private Boolean queuedForAutoLogin;

    public EmergencyResponseDto(EmergencyRequest request, XaiDispatchLog xaiLog, List<XaiCandidateDto> candidates) {
        this.request = request;
        this.xaiLog = xaiLog;
        this.candidates = candidates;
    }

    public static EmergencyResponseDto noDrivers(String message) {
        EmergencyResponseDto dto = new EmergencyResponseDto(null, null, List.of());
        dto.noDriversFound = true;
        dto.message = message;
        return dto;
    }

    public EmergencyRequest getRequest() { return request; }
    public void setRequest(EmergencyRequest request) { this.request = request; }
    public XaiDispatchLog getXaiLog() { return xaiLog; }
    public void setXaiLog(XaiDispatchLog xaiLog) { this.xaiLog = xaiLog; }
    public List<XaiCandidateDto> getCandidates() { return candidates; }
    public void setCandidates(List<XaiCandidateDto> candidates) { this.candidates = candidates; }
    public Boolean getNoDriversFound() { return noDriversFound; }
    public void setNoDriversFound(Boolean noDriversFound) { this.noDriversFound = noDriversFound; }
    public String getMessage() { return message; }
    public void setMessage(String message) { this.message = message; }
    public Boolean getQueuedForAutoLogin() { return queuedForAutoLogin; }
    public void setQueuedForAutoLogin(Boolean queuedForAutoLogin) { this.queuedForAutoLogin = queuedForAutoLogin; }
}

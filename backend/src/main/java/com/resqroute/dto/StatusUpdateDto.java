package com.resqroute.dto;

import com.resqroute.model.RequestStatus;
import jakarta.validation.constraints.NotNull;

public class StatusUpdateDto {
    @NotNull
    private RequestStatus status;

    public RequestStatus getStatus() { return status; }
    public void setStatus(RequestStatus status) { this.status = status; }
}

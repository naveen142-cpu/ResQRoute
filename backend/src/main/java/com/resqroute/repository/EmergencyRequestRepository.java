package com.resqroute.repository;

import com.resqroute.model.EmergencyRequest;
import com.resqroute.model.RequestStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface EmergencyRequestRepository extends JpaRepository<EmergencyRequest, Long> {
    List<EmergencyRequest> findByCustomerIdOrderByCreatedAtDesc(Long customerId);
    List<EmergencyRequest> findByDriverIdOrderByCreatedAtDesc(Long driverId);
    List<EmergencyRequest> findByStatusNotInOrderByCreatedAtDesc(List<RequestStatus> statuses);
    List<EmergencyRequest> findAllByOrderByCreatedAtDesc();
}

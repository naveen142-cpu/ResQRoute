package com.resqroute.repository;

import com.resqroute.model.XaiDispatchLog;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface XaiDispatchLogRepository extends JpaRepository<XaiDispatchLog, Long> {
    Optional<XaiDispatchLog> findTopByEmergencyRequestIdOrderByCreatedAtDesc(Long emergencyRequestId);
    List<XaiDispatchLog> findAllByOrderByCreatedAtDesc();
}

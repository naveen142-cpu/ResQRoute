package com.resqroute.repository;

import com.resqroute.model.GpsTrackingLog;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface GpsTrackingLogRepository extends JpaRepository<GpsTrackingLog, Long> {
    List<GpsTrackingLog> findTop20ByEmergencyRequestIdOrderByRecordedAtDesc(Long emergencyRequestId);
}

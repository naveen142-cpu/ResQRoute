package com.resqroute.repository;

import com.resqroute.model.Ambulance;
import com.resqroute.model.AmbulanceStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface AmbulanceRepository extends JpaRepository<Ambulance, Long> {
    List<Ambulance> findByStatus(AmbulanceStatus status);
    Optional<Ambulance> findByDriverId(Long driverId);
}

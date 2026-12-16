package com.resqroute.repository;

import com.resqroute.model.AccidentDetail;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;

public interface AccidentDetailRepository extends JpaRepository<AccidentDetail, Long> {
    List<AccidentDetail> findAllByOrderByReportedAtDesc();
}

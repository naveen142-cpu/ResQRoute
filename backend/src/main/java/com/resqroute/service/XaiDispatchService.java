package com.resqroute.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.resqroute.dto.XaiCandidateDto;
import com.resqroute.model.*;
import com.resqroute.repository.HospitalRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class XaiDispatchService {

    private static final double EARTH_RADIUS_KM = 6371.0;
    private static final double URBAN_SPEED_KMH = 38.0;

    private final HospitalRepository hospitalRepository;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();

    @Value("${ml.service.url:http://127.0.0.1:5001}")
    private String mlServiceUrl;

    public XaiDispatchService(HospitalRepository hospitalRepository, ObjectMapper objectMapper) {
        this.hospitalRepository = hospitalRepository;
        this.objectMapper = objectMapper;
    }

    public double calculateDistanceKm(double lat1, double lng1, double lat2, double lng2) {
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        double c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return Math.round(EARTH_RADIUS_KM * c * 100.0) / 100.0;
    }

    public int estimateEtaMinutes(double distanceKm) {
        return Math.max(2, (int) Math.ceil((distanceKm / URBAN_SPEED_KMH) * 60.0));
    }

    public List<String> requiredEquipmentFor(EmergencyType emergencyType, Severity severity) {
        return switch (emergencyType) {
            case CARDIAC -> List.of("Defibrillator", "ECG", "Oxygen");
            case TRAUMA -> severity == Severity.CRITICAL
                    ? List.of("TraumaKit", "Stretcher", "Oxygen", "SuctionUnit")
                    : List.of("TraumaKit", "Stretcher", "Oxygen");
            case RESPIRATORY -> List.of("Ventilator", "Oxygen", "ECG");
            case OBSTETRIC -> List.of("NeonatalIncubator", "Oxygen", "Stretcher");
            case GENERAL -> List.of("Oxygen", "Stretcher");
        };
    }

    public List<XaiCandidateDto> evaluateCandidates(
            List<Ambulance> fleet,
            EmergencyType emergencyType,
            Severity severity,
            double pickupLat,
            double pickupLng,
            Set<Long> excludedAmbulanceIds) {
        return evaluateCandidates(fleet, emergencyType, severity, pickupLat, pickupLng, excludedAmbulanceIds, false);
    }

    public List<XaiCandidateDto> evaluateCandidates(
            List<Ambulance> fleet,
            EmergencyType emergencyType,
            Severity severity,
            double pickupLat,
            double pickupLng,
            Set<Long> excludedAmbulanceIds,
            boolean includeOffline) {

        List<String> required = requiredEquipmentFor(emergencyType, severity);
        List<XaiCandidateDto> candidates = new ArrayList<>();

        for (Ambulance amb : fleet) {
            if (excludedAmbulanceIds != null && excludedAmbulanceIds.contains(amb.getId())) {
                continue;
            }
            if (amb.getStatus() != AmbulanceStatus.AVAILABLE || amb.getDriver() == null) {
                continue;
            }
            if (includeOffline) {
                if (amb.getDriver().getStatus() == DriverStatus.ON_TRIP) continue;
            } else if (amb.getDriver().getStatus() != DriverStatus.ONLINE) {
                continue;
            }

            double distanceKm = calculateDistanceKm(amb.getCurrentLat(), amb.getCurrentLng(), pickupLat, pickupLng);
            int etaMinutes = estimateEtaMinutes(distanceKm);

            // 1. Availability & Readiness Score (0 - 100)
            double availabilityScore = 0.0;
            if (amb.getStatus() == AmbulanceStatus.AVAILABLE) {
                availabilityScore += 75.0;
            } else if (amb.getStatus() == AmbulanceStatus.DISPATCHED) {
                availabilityScore += 20.0;
            }
            if (amb.getDriver() != null && amb.getDriver().getStatus() == DriverStatus.ONLINE) {
                availabilityScore += 15.0;
            }
            availabilityScore += Math.min(10.0, (amb.getFuelLevel() != null ? amb.getFuelLevel() : 80) / 10.0);
            availabilityScore = round2(Math.min(100.0, availabilityScore));

            // 2. ETA / Proximity Score (0 - 100)
            double etaScore = round2(Math.max(10.0, Math.min(100.0, 100.0 - (etaMinutes * 2.8))));

            // 3. Equipment Suitability Score (0 - 100)
            Set<String> availableEquip = Arrays.stream(amb.getEquipmentList().split(","))
                    .map(String::trim)
                    .filter(s -> !s.isEmpty())
                    .collect(Collectors.toSet());

            List<String> matched = required.stream().filter(availableEquip::contains).toList();
            List<String> missing = required.stream().filter(eq -> !availableEquip.contains(eq)).toList();

            double matchRatio = required.isEmpty() ? 1.0 : (double) matched.size() / required.size();
            double typeBonus = switch (emergencyType) {
                case CARDIAC, RESPIRATORY -> (amb.getAmbulanceType() == AmbulanceType.ICU || amb.getAmbulanceType() == AmbulanceType.CARDIAC || amb.getAmbulanceType() == AmbulanceType.ALS) ? 15.0 : 0.0;
                case OBSTETRIC -> amb.getAmbulanceType() == AmbulanceType.NEONATAL ? 20.0 : 5.0;
                case TRAUMA -> (amb.getAmbulanceType() == AmbulanceType.ICU || amb.getAmbulanceType() == AmbulanceType.ALS) ? 12.0 : 4.0;
                case GENERAL -> 10.0;
            };
            double equipmentScore = round2(Math.min(100.0, matchRatio * 85.0 + typeBonus));

            // Weighted Total Score: 30% Availability + 40% ETA + 30% Equipment
            double totalScore = round2(availabilityScore * 0.30 + etaScore * 0.40 + equipmentScore * 0.30);

            XaiCandidateDto dto = new XaiCandidateDto();
            dto.setAmbulanceId(amb.getId());
            dto.setDriverId(amb.getDriver() != null ? amb.getDriver().getId() : null);
            dto.setVehicleNumber(amb.getVehicleNumber());
            dto.setAmbulanceType(amb.getAmbulanceType().name());
            dto.setDriverName(amb.getDriver() != null ? amb.getDriver().getFullName() : "Unassigned");
            dto.setTotalScore(totalScore);
            dto.setAvailabilityScore(availabilityScore);
            dto.setEtaScore(etaScore);
            dto.setEquipmentScore(equipmentScore);
            dto.setDistanceKm(distanceKm);
            dto.setEtaMinutes(etaMinutes);
            dto.setMatchedEquipment(matched);
            dto.setMissingEquipment(missing);
            dto.setMlModel("Weighted XAI Heuristic");
            dto.setSummaryReason(buildCandidateReason(amb, totalScore, etaMinutes, distanceKm, matched, missing));
            candidates.add(dto);
        }

        enrichWithMlAndShap(candidates, emergencyType, severity, fleet);
        candidates.sort(Comparator.comparingDouble(XaiCandidateDto::getTotalScore).reversed());
        return candidates;
    }

    @SuppressWarnings("unchecked")
    private void enrichWithMlAndShap(
            List<XaiCandidateDto> candidates,
            EmergencyType emergencyType,
            Severity severity,
            List<Ambulance> fleet) {
        if (candidates.isEmpty() || mlServiceUrl == null || mlServiceUrl.isBlank()) return;
        try {
            Map<Long, Ambulance> ambMap = fleet.stream().collect(Collectors.toMap(Ambulance::getId, a -> a, (a, b) -> a));
            List<Map<String, Object>> payloadCandidates = new ArrayList<>();
            for (XaiCandidateDto c : candidates) {
                Ambulance a = ambMap.get(c.getAmbulanceId());
                if (a == null) continue;
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("ambulanceId", c.getAmbulanceId());
                m.put("ambulanceType", c.getAmbulanceType());
                m.put("distanceKm", c.getDistanceKm());
                m.put("etaMinutes", c.getEtaMinutes());
                m.put("fuelLevel", a.getFuelLevel() != null ? a.getFuelLevel() : 90);
                m.put("driverRating", a.getDriver() != null && a.getDriver().getRating() != null ? a.getDriver().getRating().doubleValue() : 4.8);
                m.put("matchedCount", c.getMatchedEquipment().size());
                m.put("requiredCount", c.getMatchedEquipment().size() + c.getMissingEquipment().size());
                m.put("status", a.getStatus().name());
                m.put("driverStatus", a.getDriver() != null ? a.getDriver().getStatus().name() : "OFFLINE");
                payloadCandidates.add(m);
            }
            Map<String, Object> body = Map.of(
                    "emergencyType", emergencyType.name(),
                    "severity", severity.name(),
                    "candidates", payloadCandidates
            );
            HttpRequest req = HttpRequest.newBuilder(URI.create(mlServiceUrl + "/score-dispatch"))
                    .timeout(Duration.ofSeconds(2))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(objectMapper.writeValueAsString(body)))
                    .build();
            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() < 200 || resp.statusCode() >= 300) return;

            Map<String, Object> parsed = objectMapper.readValue(resp.body(), new TypeReference<>() {});
            List<Map<String, Object>> scored = (List<Map<String, Object>>) parsed.getOrDefault("scored", List.of());
            String mlModel = Objects.toString(parsed.get("mlModel"), "GradientBoostingRegressor + SHAP TreeExplainer");
            Map<Long, Map<String, Object>> byAmb = new HashMap<>();
            for (Map<String, Object> s : scored) {
                Object idObj = s.get("ambulanceId");
                if (idObj != null) byAmb.put(Long.parseLong(idObj.toString()), s);
            }
            for (XaiCandidateDto c : candidates) {
                Map<String, Object> ml = byAmb.get(c.getAmbulanceId());
                if (ml == null) continue;
                if (ml.get("totalScore") != null) {
                    c.setTotalScore(round2(Double.parseDouble(ml.get("totalScore").toString())));
                }
                c.setMlModel(mlModel);
                Object shapObj = ml.get("shapContributions");
                if (shapObj instanceof Map<?, ?> mapObj) {
                    c.setShapContributions((Map<String, Object>) mapObj);
                }
            }
        } catch (Exception ignored) {
        }
    }

    public XaiDispatchLog buildDispatchLog(EmergencyRequest request, Ambulance selected, List<XaiCandidateDto> ranked) {
        XaiCandidateDto winner = ranked.get(0);
        XaiDispatchLog log = new XaiDispatchLog();
        log.setEmergencyRequest(request);
        log.setSelectedAmbulance(selected);
        log.setTotalScore(winner.getTotalScore());
        log.setAvailabilityScore(winner.getAvailabilityScore());
        log.setEtaScore(winner.getEtaScore());
        log.setEquipmentScore(winner.getEquipmentScore());
        log.setEstimatedEtaMinutes(winner.getEtaMinutes());
        log.setEstimatedDistanceKm(winner.getDistanceKm());
        log.setMatchedEquipment(String.join(",", winner.getMatchedEquipment()));
        log.setMissingEquipment(String.join(",", winner.getMissingEquipment()));

        String runnerUpNote = ranked.size() > 1
                ? String.format(" Outranked %s (%.1f/100) primarily on combined ETA & readiness.",
                ranked.get(1).getVehicleNumber(), ranked.get(1).getTotalScore())
                : "";

        String mlLabel = winner.getMlModel() != null ? winner.getMlModel() : "Weighted XAI Heuristic";
        log.setMlModel(mlLabel);
        if (winner.getShapContributions() != null) {
            try {
                log.setShapContributionsJson(objectMapper.writeValueAsString(winner.getShapContributions()));
            } catch (JsonProcessingException ignored) {
            }
        }
        log.setExplanationSummary(String.format(
                "[%s] Selected %s (%s) with %.1f/100 XAI confidence for %s (%s). " +
                "Availability %.1f/100, ETA %d min (%.2f km, score %.1f/100), Equipment %.1f/100 (%d/%d required items matched).%s",
                mlLabel,
                winner.getVehicleNumber(),
                winner.getAmbulanceType(),
                winner.getTotalScore(),
                request.getEmergencyType().name(),
                request.getSeverity().name(),
                winner.getAvailabilityScore(),
                winner.getEtaMinutes(),
                winner.getDistanceKm(),
                winner.getEtaScore(),
                winner.getEquipmentScore(),
                winner.getMatchedEquipment().size(),
                winner.getMatchedEquipment().size() + winner.getMissingEquipment().size(),
                runnerUpNote
        ));

        try {
            log.setCandidateBreakdownJson(objectMapper.writeValueAsString(ranked));
        } catch (JsonProcessingException e) {
            log.setCandidateBreakdownJson("[]");
        }
        return log;
    }

    public Hospital selectBestHospital(EmergencyType emergencyType, double lat, double lng) {
        return selectBestHospital(emergencyType, lat, lng, null, Set.of());
    }

    public Hospital selectBestHospital(
            EmergencyType emergencyType,
            double lat,
            double lng,
            Long preferredHospitalId,
            Set<Long> excludedHospitalIds) {
        List<Hospital> hospitals = hospitalRepository.findAll();
        if (hospitals.isEmpty()) {
            return null;
        }
        if (preferredHospitalId != null) {
            Hospital preferred = hospitals.stream()
                    .filter(h -> Objects.equals(h.getId(), preferredHospitalId))
                    .findFirst()
                    .orElse(null);
            if (preferred != null) return preferred;
        }
        List<Hospital> pool = hospitals.stream()
                .filter(h -> excludedHospitalIds == null || !excludedHospitalIds.contains(h.getId()))
                .toList();
        if (pool.isEmpty()) pool = hospitals;
        return pool.stream()
                .min(Comparator.comparingDouble(h -> {
                    double dist = calculateDistanceKm(lat, lng, h.getLat(), h.getLng());
                    boolean hasSpecialty = h.getSpecialties() != null && h.getSpecialties().contains(emergencyType.name());
                    double bedPenalty = (h.getAvailableErBeds() <= 0) ? 15.0 : 0.0;
                    return dist - (hasSpecialty ? 2.0 : 0.0) + bedPenalty;
                }))
                .orElse(pool.get(0));
    }

    private String buildCandidateReason(
            Ambulance amb, double total, int eta, double dist,
            List<String> matched, List<String> missing) {
        String missingStr = missing.isEmpty() ? "all required equipment ready" : "missing " + String.join(", ", missing);
        return String.format("%s (%s): score %.1f — %d min (%.2f km), %s (%s)",
                amb.getVehicleNumber(), amb.getAmbulanceType(), total, eta, dist,
                amb.getStatus().name(), missingStr);
    }

    private double round2(double val) {
        return Math.round(val * 100.0) / 100.0;
    }
}

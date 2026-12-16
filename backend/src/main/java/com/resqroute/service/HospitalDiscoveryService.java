package com.resqroute.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.resqroute.model.Hospital;
import com.resqroute.model.TraumaLevel;
import com.resqroute.repository.HospitalRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

@Service
public class HospitalDiscoveryService {

    private static final double EARTH_RADIUS_KM = 6371.0;

    private final HospitalRepository hospitalRepository;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    public HospitalDiscoveryService(HospitalRepository hospitalRepository, ObjectMapper objectMapper) {
        this.hospitalRepository = hospitalRepository;
        this.objectMapper = objectMapper;
    }

    public static double haversineKm(double lat1, double lng1, double lat2, double lng2) {
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return Math.round(EARTH_RADIUS_KM * 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 100.0) / 100.0;
    }

    @Transactional
    public List<Hospital> discoverAndSaveNearbyHospitals(double lat, double lng, double radiusKm, Long driverId) {
        List<CandidateHospital> candidates = fetchOsmHospitals(lat, lng, radiusKm);
        List<Hospital> existing = hospitalRepository.findAll();
        List<Hospital> added = new ArrayList<>();

        for (CandidateHospital c : candidates) {
            String normName = c.name.toLowerCase().trim();
            boolean duplicate = existing.stream().anyMatch(ex -> {
                String exName = ex.getName() != null ? ex.getName().toLowerCase().trim() : "";
                double dist = haversineKm(ex.getLat(), ex.getLng(), c.lat, c.lng);
                return exName.equals(normName) || dist < 0.12;
            });
            if (duplicate) continue;

            boolean isMaternal = normName.contains("maternity") || normName.contains("mother")
                    || normName.contains("women") || normName.contains("child") || normName.contains("obstetric");
            boolean isMajor = "yes".equalsIgnoreCase(c.emergencyTag)
                    || normName.contains("apex") || normName.contains("apollo") || normName.contains("fortis")
                    || normName.contains("manipal") || normName.contains("multi") || normName.contains("special")
                    || normName.contains("medical") || normName.contains("institute") || normName.contains("heart")
                    || normName.contains("trauma") || normName.contains("government") || normName.contains("general");

            Hospital h = new Hospital();
            h.setName(c.name);
            h.setAddress(c.address);
            h.setPhone(c.phone);
            h.setLat(c.lat);
            h.setLng(c.lng);
            h.setTraumaLevel(isMajor ? TraumaLevel.LEVEL_1 : TraumaLevel.LEVEL_2);
            int seed = existing.size() + added.size() + 1;
            h.setAvailableErBeds(10 + (seed % 7));
            h.setAvailableIcuBeds(4 + (seed % 5));
            h.setSpecialties(isMaternal ? "OBSTETRIC,CARDIAC,GENERAL" : "CARDIAC,TRAUMA,RESPIRATORY,GENERAL");
            h.setSource("AUTO_DETECTED_5KM");
            h.setDiscoveredForDriverId(driverId);
            h.setDiscoveredAt(Instant.now());

            Hospital saved = hospitalRepository.save(h);
            existing.add(saved);
            added.add(saved);
        }
        return added;
    }

    @SuppressWarnings("unchecked")
    private List<CandidateHospital> fetchOsmHospitals(double lat, double lng, double radiusKm) {
        List<CandidateHospital> found = new ArrayList<>();
        Set<String> seen = new HashSet<>();

        try {
            double deg = Math.max(0.055, radiusKm / 90.0);
            String viewbox = String.format(Locale.US, "%f,%f,%f,%f", lng - deg, lat + deg, lng + deg, lat - deg);
            String url = "https://nominatim.openstreetmap.org/search?q=hospital&format=jsonv2&bounded=1&viewbox="
                    + URLEncoder.encode(viewbox, StandardCharsets.UTF_8)
                    + "&limit=40&extratags=1&addressdetails=1";
            HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(6))
                    .header("User-Agent", "ResQRoute-Emergency-Dispatch/1.0")
                    .GET()
                    .build();
            HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
            if (resp.statusCode() >= 200 && resp.statusCode() < 300) {
                List<Map<String, Object>> items = objectMapper.readValue(resp.body(), new TypeReference<>() {});
                for (Map<String, Object> item : items) {
                    Double hLat = parseDouble(item.get("lat"));
                    Double hLng = parseDouble(item.get("lon"));
                    if (hLat == null || hLng == null) continue;
                    double dist = haversineKm(lat, lng, hLat, hLng);
                    if (dist > radiusKm) continue;

                    Map<String, Object> ext = (Map<String, Object>) item.getOrDefault("extratags", Map.of());
                    Map<String, Object> addrDict = (Map<String, Object>) item.getOrDefault("address", Map.of());
                    String rawName = Objects.toString(item.get("name"), "");
                    if (rawName.isBlank()) rawName = Objects.toString(addrDict.get("hospital"), "");
                    if (rawName.isBlank()) {
                        String disp = Objects.toString(item.get("display_name"), "");
                        rawName = disp.contains(",") ? disp.split(",")[0] : disp;
                    }
                    rawName = rawName.trim();
                    if (rawName.isEmpty() || "hospital".equalsIgnoreCase(rawName)) continue;

                    String dedupe = rawName.toLowerCase() + "_" + Math.round(hLat * 10000.0) + "_" + Math.round(hLng * 10000.0);
                    if (!seen.add(dedupe)) continue;

                    String road = firstNonBlank(addrDict.get("road"), addrDict.get("suburb"), addrDict.get("neighbourhood"));
                    String city = firstNonBlank(addrDict.get("city"), addrDict.get("town"), addrDict.get("state_district"));
                    String address = joinParts(road, city);
                    if (address.isBlank()) address = String.format(Locale.US, "Within %.2f km (%.4f, %.4f)", dist, hLat, hLng);

                    String phone = firstNonBlank(ext.get("phone"), ext.get("contact:phone"));
                    if (phone.isBlank()) phone = "+91-80-40009108";

                    found.add(new CandidateHospital(
                            truncate(rawName, 155),
                            truncate(address, 250),
                            truncate(phone, 28),
                            round5(hLat),
                            round5(hLng),
                            dist,
                            Objects.toString(ext.get("emergency"), "")
                    ));
                }
            }
        } catch (Exception ignored) {
        }

        if (found.isEmpty()) {
            fetchOverpassFallback(lat, lng, radiusKm, found, seen);
        }

        found.sort(Comparator.comparingDouble(c -> c.distanceKm));
        return found.size() > 25 ? found.subList(0, 25) : found;
    }

    @SuppressWarnings("unchecked")
    private void fetchOverpassFallback(double lat, double lng, double radiusKm, List<CandidateHospital> found, Set<String> seen) {
        int radMeters = (int) Math.max(1000, radiusKm * 1000);
        String query = String.format(Locale.US,
                "[out:json][timeout:6];(node[\"amenity\"=\"hospital\"](around:%d,%f,%f);way[\"amenity\"=\"hospital\"](around:%d,%f,%f););out center 25;",
                radMeters, lat, lng, radMeters, lat, lng);
        List<String> endpoints = List.of(
                "https://overpass-api.de/api/interpreter",
                "https://overpass.kumi.systems/api/interpreter"
        );
        for (String endpoint : endpoints) {
            try {
                String body = "data=" + URLEncoder.encode(query, StandardCharsets.UTF_8);
                HttpRequest req = HttpRequest.newBuilder(URI.create(endpoint))
                        .timeout(Duration.ofSeconds(6))
                        .header("Content-Type", "application/x-www-form-urlencoded")
                        .header("User-Agent", "ResQRoute-Emergency-Dispatch/1.0")
                        .POST(HttpRequest.BodyPublishers.ofString(body))
                        .build();
                HttpResponse<String> resp = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
                if (resp.statusCode() < 200 || resp.statusCode() >= 300) continue;

                Map<String, Object> root = objectMapper.readValue(resp.body(), new TypeReference<>() {});
                List<Map<String, Object>> elements = (List<Map<String, Object>>) root.getOrDefault("elements", List.of());
                for (Map<String, Object> el : elements) {
                    Map<String, Object> tags = (Map<String, Object>) el.getOrDefault("tags", Map.of());
                    String rawName = Objects.toString(tags.get("name"), "").trim();
                    if (rawName.isEmpty()) continue;

                    Map<String, Object> center = (Map<String, Object>) el.get("center");
                    Double hLat = parseDouble(el.get("lat") != null ? el.get("lat") : (center != null ? center.get("lat") : null));
                    Double hLng = parseDouble(el.get("lon") != null ? el.get("lon") : (center != null ? center.get("lon") : null));
                    if (hLat == null || hLng == null) continue;
                    double dist = haversineKm(lat, lng, hLat, hLng);
                    if (dist > radiusKm) continue;

                    String dedupe = rawName.toLowerCase() + "_" + Math.round(hLat * 10000.0) + "_" + Math.round(hLng * 10000.0);
                    if (!seen.add(dedupe)) continue;

                    String address = joinParts(Objects.toString(tags.get("addr:street"), ""), Objects.toString(tags.get("addr:city"), ""));
                    if (address.isBlank()) address = String.format(Locale.US, "Within %.2f km (%.4f, %.4f)", dist, hLat, hLng);
                    String phone = firstNonBlank(tags.get("phone"), tags.get("contact:phone"));
                    if (phone.isBlank()) phone = "+91-80-40009108";

                    found.add(new CandidateHospital(
                            truncate(rawName, 155),
                            truncate(address, 250),
                            truncate(phone, 28),
                            round5(hLat),
                            round5(hLng),
                            dist,
                            Objects.toString(tags.get("emergency"), "")
                    ));
                }
                if (!found.isEmpty()) break;
            } catch (Exception ignored) {
            }
        }
    }

    private Double parseDouble(Object val) {
        if (val == null) return null;
        try {
            return Double.parseDouble(val.toString());
        } catch (Exception e) {
            return null;
        }
    }

    private String firstNonBlank(Object... vals) {
        for (Object v : vals) {
            String s = Objects.toString(v, "").trim();
            if (!s.isEmpty()) return s;
        }
        return "";
    }

    private String joinParts(String a, String b) {
        if (!a.isBlank() && !b.isBlank()) return a + ", " + b;
        return !a.isBlank() ? a : b;
    }

    private String truncate(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }

    private double round5(double val) {
        return Math.round(val * 100000.0) / 100000.0;
    }

    private record CandidateHospital(
            String name, String address, String phone, double lat, double lng, double distanceKm, String emergencyTag) {
    }
}

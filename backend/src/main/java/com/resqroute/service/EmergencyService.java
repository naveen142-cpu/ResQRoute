package com.resqroute.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.resqroute.dto.*;
import com.resqroute.model.*;
import com.resqroute.repository.*;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.*;

@Service
public class EmergencyService {

    public static final int AUTO_LOGIN_DELAY_SEC = 90;

    private final EmergencyRequestRepository requestRepo;
    private final AmbulanceRepository ambulanceRepo;
    private final DriverRepository driverRepo;
    private final HospitalRepository hospitalRepo;
    private final UserRepository userRepo;
    private final AccidentDetailRepository accidentRepo;
    private final XaiDispatchLogRepository xaiRepo;
    private final GpsTrackingLogRepository gpsRepo;
    private final XaiDispatchService xaiService;
    private final HospitalDiscoveryService hospitalDiscoveryService;
    private final BillingService billingService;
    private final DriverSessionService driverSessionService;
    private final ObjectMapper objectMapper;
    private final SimpMessagingTemplate messagingTemplate;

    public EmergencyService(
            EmergencyRequestRepository requestRepo,
            AmbulanceRepository ambulanceRepo,
            DriverRepository driverRepo,
            HospitalRepository hospitalRepo,
            UserRepository userRepo,
            AccidentDetailRepository accidentRepo,
            XaiDispatchLogRepository xaiRepo,
            GpsTrackingLogRepository gpsRepo,
            XaiDispatchService xaiService,
            HospitalDiscoveryService hospitalDiscoveryService,
            BillingService billingService,
            DriverSessionService driverSessionService,
            ObjectMapper objectMapper,
            SimpMessagingTemplate messagingTemplate) {
        this.requestRepo = requestRepo;
        this.ambulanceRepo = ambulanceRepo;
        this.driverRepo = driverRepo;
        this.hospitalRepo = hospitalRepo;
        this.userRepo = userRepo;
        this.accidentRepo = accidentRepo;
        this.xaiRepo = xaiRepo;
        this.gpsRepo = gpsRepo;
        this.xaiService = xaiService;
        this.hospitalDiscoveryService = hospitalDiscoveryService;
        this.billingService = billingService;
        this.driverSessionService = driverSessionService;
        this.objectMapper = objectMapper;
        this.messagingTemplate = messagingTemplate;
    }

    @Transactional
    public EmergencyResponseDto createEmergency(BookingRequestDto dto) {
        return createEmergency(dto, Set.of());
    }

    @Transactional
    public EmergencyResponseDto createEmergency(BookingRequestDto dto, Set<Long> excludedHospitalIds) {
        driverSessionService.pruneStaleDrivers();

        double pickupLat = dto.getPickupLat();
        double pickupLng = dto.getPickupLng();
        relocateFleetAndEnsureNearbyHospitals(pickupLat, pickupLng);

        Hospital hospital = xaiService.selectBestHospital(
                dto.getEmergencyType(), pickupLat, pickupLng,
                dto.getPreferredHospitalId(), excludedHospitalIds);
        List<Ambulance> fleet = ambulanceRepo.findAll();
        List<XaiCandidateDto> ranked = xaiService.evaluateCandidates(
                fleet, dto.getEmergencyType(), dto.getSeverity(), pickupLat, pickupLng, Set.of(), false);

        User customer = resolveCustomer(dto);
        String patientName = Boolean.TRUE.equals(dto.getBookingForSelf())
                ? customer.getFullName()
                : (dto.getPatientName() != null && !dto.getPatientName().isBlank() ? dto.getPatientName() : customer.getFullName());

        if (ranked.isEmpty()) {
            List<XaiCandidateDto> offlineRanked = xaiService.evaluateCandidates(
                    fleet, dto.getEmergencyType(), dto.getSeverity(), pickupLat, pickupLng, Set.of(), true);

            XaiCandidateDto standbyTarget = null;
            if (dto.getPreferredDriverId() != null) {
                standbyTarget = offlineRanked.stream()
                        .filter(c -> Objects.equals(c.getDriverId(), dto.getPreferredDriverId()))
                        .findFirst()
                        .orElse(null);
            }
            if (standbyTarget == null && !offlineRanked.isEmpty()) {
                standbyTarget = offlineRanked.get(0);
            }
            if (standbyTarget == null) {
                long busyCount = driverRepo.findByStatus(DriverStatus.ON_TRIP).size();
                return EmergencyResponseDto.noDrivers(busyCount > 0
                        ? "All drivers are currently busy on active trips. Complete a trip in Driver Mode or add another driver."
                        : "No standby drivers or available ambulances found.");
            }

            EmergencyRequest queued = new EmergencyRequest();
            queued.setCustomer(customer);
            queued.setPatientName(patientName);
            queued.setHospital(hospital);
            queued.setEmergencyType(dto.getEmergencyType());
            queued.setSeverity(dto.getSeverity());
            queued.setPickupLat(pickupLat);
            queued.setPickupLng(pickupLng);
            queued.setPickupAddress(dto.getPickupAddress() != null && !dto.getPickupAddress().isBlank()
                    ? dto.getPickupAddress() : "Live GPS Coordinates");
            queued.setPatientNotes(dto.getPatientNotes() != null ? dto.getPatientNotes() : "");
            queued.setStatus(RequestStatus.REQUESTED);
            queued.setEstimatedDistanceKm(standbyTarget.getDistanceKm());
            queued.setEstimatedEtaMinutes(standbyTarget.getEtaMinutes());
            queued.setStandbyTargetDriverId(standbyTarget.getDriverId());
            queued.setStandbyTargetDriverName(standbyTarget.getDriverName());
            queued.setStandbyTargetVehicle(standbyTarget.getVehicleNumber());
            queued.setStandbyTargetAmbType(standbyTarget.getAmbulanceType());
            queued.setAutoLoginSeconds(AUTO_LOGIN_DELAY_SEC);
            queued.setAutoLoginAt(Instant.now().plusSeconds(AUTO_LOGIN_DELAY_SEC));
            queued.setAutoLoggedIn(false);
            queued.setTripStartedAt(Instant.now());
            queued = requestRepo.save(queued);

            broadcastEmergency(queued);
            EmergencyResponseDto resp = new EmergencyResponseDto(queued, null, List.of());
            resp.setQueuedForAutoLogin(true);
            return resp;
        }

        XaiCandidateDto winner = ranked.get(0);
        Ambulance selectedAmb = ambulanceRepo.findById(winner.getAmbulanceId()).orElseThrow();
        selectedAmb.setStatus(AmbulanceStatus.DISPATCHED);
        selectedAmb.setCurrentSpeedKmh(0.0);
        ambulanceRepo.save(selectedAmb);

        Driver drv = selectedAmb.getDriver();
        if (drv != null) {
            drv.setStatus(DriverStatus.ON_TRIP);
            driverRepo.save(drv);
        }

        EmergencyRequest req = new EmergencyRequest();
        req.setCustomer(customer);
        req.setPatientName(patientName);
        req.setAmbulance(selectedAmb);
        req.setDriver(drv);
        req.setHospital(hospital);
        req.setEmergencyType(dto.getEmergencyType());
        req.setSeverity(dto.getSeverity());
        req.setPickupLat(pickupLat);
        req.setPickupLng(pickupLng);
        req.setPickupAddress(dto.getPickupAddress() != null && !dto.getPickupAddress().isBlank()
                ? dto.getPickupAddress() : "Live GPS Coordinates");
        req.setPatientNotes(dto.getPatientNotes() != null ? dto.getPatientNotes() : "");
        req.setStatus(RequestStatus.ASSIGNED);
        req.setEstimatedDistanceKm(winner.getDistanceKm());
        req.setEstimatedEtaMinutes(winner.getEtaMinutes());
        req.setInitialPickupKm(winner.getDistanceKm());
        req.setPickupLegKm(0.0);
        req.setHospitalLegKm(0.0);
        req.setDistanceTravelledKm(0.0);
        req.setLastAmbLat(selectedAmb.getCurrentLat());
        req.setLastAmbLng(selectedAmb.getCurrentLng());
        req.setTripStartedAt(Instant.now());
        req = requestRepo.save(req);

        req.setEbillJson(billingService.buildEbillJson(req, false));
        req = requestRepo.save(req);

        if (Boolean.TRUE.equals(dto.getIsAccident())) {
            AccidentDetail acc = new AccidentDetail();
            acc.setEmergencyRequest(req);
            acc.setLocationDescription(req.getPickupAddress());
            acc.setLat(pickupLat);
            acc.setLng(pickupLng);
            acc.setAccidentType(dto.getEmergencyType().name() + " Incident");
            acc.setCasualtiesCount(dto.getCasualtiesCount() != null ? dto.getCasualtiesCount() : 1);
            acc.setVehiclesInvolved(dto.getVehiclesInvolved() != null ? dto.getVehiclesInvolved() : 1);
            acc.setSeverity(dto.getSeverity());
            acc.setResponderNotes(dto.getPatientNotes() != null && !dto.getPatientNotes().isBlank()
                    ? dto.getPatientNotes() : "Awaiting responder notes");
            accidentRepo.save(acc);
        }

        XaiDispatchLog log = xaiRepo.save(xaiService.buildDispatchLog(req, selectedAmb, ranked));
        broadcastEmergency(req);
        broadcastFleet();
        return new EmergencyResponseDto(req, log, ranked);
    }

    @Transactional
    public Map<String, Object> createBulkEmergencies(BookingRequestDto dto) {
        int requestedCount = Math.max(1, dto.getAmbulanceCount() != null ? dto.getAmbulanceCount() : 1);
        if (requestedCount == 1) {
            EmergencyResponseDto single = createEmergency(dto);
            if (Boolean.TRUE.equals(single.getNoDriversFound())) {
                return Map.of(
                        "noDriversFound", true,
                        "message", single.getMessage(),
                        "requestedCount", 1,
                        "dispatchedCount", 0,
                        "unfulfilledCount", 1,
                        "bookings", List.of()
                );
            }
            return Map.of(
                    "requestedCount", 1,
                    "dispatchedCount", 1,
                    "unfulfilledCount", 0,
                    "bookings", List.of(single)
            );
        }

        List<EmergencyResponseDto> bookings = new ArrayList<>();
        Set<Long> usedHospitalIds = new HashSet<>();
        long hospitalCount = Math.max(1, hospitalRepo.count());

        for (int idx = 0; idx < requestedCount; idx++) {
            if (usedHospitalIds.size() >= hospitalCount) {
                usedHospitalIds.clear();
            }
            BookingRequestDto unitDto = cloneForBulkUnit(dto, idx);
            EmergencyResponseDto res = createEmergency(unitDto, usedHospitalIds);
            if (Boolean.TRUE.equals(res.getNoDriversFound()) || res.getRequest() == null) {
                break;
            }
            if (res.getRequest().getHospital() != null) {
                usedHospitalIds.add(res.getRequest().getHospital().getId());
            }
            bookings.add(res);
        }

        if (bookings.isEmpty()) {
            return Map.of(
                    "noDriversFound", true,
                    "message", "No online drivers available to dispatch bulk ambulances.",
                    "requestedCount", requestedCount,
                    "dispatchedCount", 0,
                    "unfulfilledCount", requestedCount,
                    "bookings", List.of()
            );
        }

        int unfulfilled = Math.max(0, requestedCount - bookings.size());
        if (unfulfilled > 0) {
            AccidentDetail escAcc = new AccidentDetail();
            escAcc.setEmergencyRequest(bookings.get(0).getRequest());
            escAcc.setLocationDescription(dto.getPickupAddress() != null ? dto.getPickupAddress() : "Mass Casualty Scene");
            escAcc.setLat(dto.getPickupLat());
            escAcc.setLng(dto.getPickupLng());
            escAcc.setAccidentType("MASS_CASUALTY_ESCALATION (" + requestedCount + " units needed)");
            escAcc.setCasualtiesCount(Math.max(requestedCount, dto.getCasualtiesCount() != null ? dto.getCasualtiesCount() : requestedCount));
            escAcc.setVehiclesInvolved(Math.max(2, dto.getVehiclesInvolved() != null ? dto.getVehiclesInvolved() : 2));
            escAcc.setSeverity(Severity.CRITICAL);
            escAcc.setResponderNotes("Dispatched " + bookings.size() + "/" + requestedCount
                    + " online units; " + unfulfilled + " additional ambulances escalated to Admin & Mutual-Aid.");
            accidentRepo.save(escAcc);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("requestedCount", requestedCount);
        out.put("dispatchedCount", bookings.size());
        out.put("unfulfilledCount", unfulfilled);
        out.put("escalatedToMutualAid", unfulfilled > 0);
        out.put("bookings", bookings);
        return out;
    }

    @Transactional
    public Map<String, Object> escalateMassCasualty(BookingRequestDto dto) {
        User customer = resolveCustomer(dto);
        Hospital hosp = xaiService.selectBestHospital(dto.getEmergencyType(), dto.getPickupLat(), dto.getPickupLng());
        int reqCount = Math.max(10, dto.getAmbulanceCount() != null ? dto.getAmbulanceCount() : 10);

        EmergencyRequest req = new EmergencyRequest();
        req.setCustomer(customer);
        req.setPatientName("Mass Casualty (" + reqCount + " Units Needed)");
        req.setHospital(hosp);
        req.setEmergencyType(dto.getEmergencyType());
        req.setSeverity(Severity.CRITICAL);
        req.setPickupLat(dto.getPickupLat());
        req.setPickupLng(dto.getPickupLng());
        req.setPickupAddress(dto.getPickupAddress() != null ? dto.getPickupAddress() : "Mass Casualty Location");
        req.setPatientNotes("URGENT ESCALATION: " + reqCount + " ambulances requested via Mass-Casualty Alert.");
        req.setStatus(RequestStatus.REQUESTED);
        req = requestRepo.save(req);

        AccidentDetail acc = new AccidentDetail();
        acc.setEmergencyRequest(req);
        acc.setLocationDescription(req.getPickupAddress());
        acc.setLat(req.getPickupLat());
        acc.setLng(req.getPickupLng());
        acc.setAccidentType("MASS_CASUALTY_ALERT (" + reqCount + " units)");
        acc.setCasualtiesCount(Math.max(reqCount, dto.getCasualtiesCount() != null ? dto.getCasualtiesCount() : reqCount));
        acc.setVehiclesInvolved(Math.max(2, dto.getVehiclesInvolved() != null ? dto.getVehiclesInvolved() : 2));
        acc.setSeverity(Severity.CRITICAL);
        acc.setResponderNotes(req.getPatientNotes());
        accidentRepo.save(acc);

        broadcastEmergency(req);
        return Map.of("escalated", true, "request", req);
    }

    @Scheduled(fixedDelay = 5000)
    @Transactional
    public void monitorStandbyAutoLogins() {
        driverSessionService.pruneStaleDrivers();
        Instant now = Instant.now();
        List<EmergencyRequest> pending = requestRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(r -> r.getStatus() == RequestStatus.REQUESTED && r.getAutoLoginAt() != null && !now.isBefore(r.getAutoLoginAt()))
                .toList();

        for (EmergencyRequest req : pending) {
            List<Ambulance> fleet = ambulanceRepo.findAll();
            List<XaiCandidateDto> onlineRanked = xaiService.evaluateCandidates(
                    fleet, req.getEmergencyType(), req.getSeverity(), req.getPickupLat(), req.getPickupLng(), Set.of(), false);
            boolean wasAutoLogged = false;

            if (onlineRanked.isEmpty()) {
                Driver targetDrv = null;
                if (req.getStandbyTargetDriverId() != null) {
                    targetDrv = driverRepo.findById(req.getStandbyTargetDriverId())
                            .filter(d -> d.getStatus() != DriverStatus.ON_TRIP)
                            .orElse(null);
                }
                if (targetDrv == null) {
                    List<XaiCandidateDto> offlineRanked = xaiService.evaluateCandidates(
                            fleet, req.getEmergencyType(), req.getSeverity(), req.getPickupLat(), req.getPickupLng(), Set.of(), true);
                    if (!offlineRanked.isEmpty() && offlineRanked.get(0).getDriverId() != null) {
                        targetDrv = driverRepo.findById(offlineRanked.get(0).getDriverId()).orElse(null);
                    }
                }
                if (targetDrv != null) {
                    targetDrv.setStatus(DriverStatus.ONLINE);
                    driverRepo.save(targetDrv);
                    driverSessionService.ensureDriverLinkedAmbulance(targetDrv, null, null);
                    driverSessionService.registerHeartbeat(targetDrv.getId(), "autologin", true);
                    wasAutoLogged = true;
                    onlineRanked = xaiService.evaluateCandidates(
                            ambulanceRepo.findAll(), req.getEmergencyType(), req.getSeverity(),
                            req.getPickupLat(), req.getPickupLng(), Set.of(), false);
                }
            }

            if (onlineRanked.isEmpty()) continue;

            final Long prefId = req.getStandbyTargetDriverId();
            XaiCandidateDto winner = onlineRanked.stream()
                    .filter(c -> prefId != null && Objects.equals(c.getDriverId(), prefId))
                    .findFirst()
                    .orElse(onlineRanked.get(0));

            Ambulance amb = ambulanceRepo.findById(winner.getAmbulanceId()).orElseThrow();
            amb.setStatus(AmbulanceStatus.DISPATCHED);
            amb.setCurrentSpeedKmh(0.0);
            ambulanceRepo.save(amb);

            Driver drv = amb.getDriver();
            if (drv != null) {
                drv.setStatus(DriverStatus.ON_TRIP);
                driverRepo.save(drv);
            }

            req.setAmbulance(amb);
            req.setDriver(drv);
            req.setStatus(RequestStatus.ASSIGNED);
            req.setEstimatedDistanceKm(winner.getDistanceKm());
            req.setEstimatedEtaMinutes(winner.getEtaMinutes());
            req.setInitialPickupKm(winner.getDistanceKm());
            req.setPickupLegKm(0.0);
            req.setHospitalLegKm(0.0);
            req.setDistanceTravelledKm(0.0);
            req.setLastAmbLat(amb.getCurrentLat());
            req.setLastAmbLng(amb.getCurrentLng());
            req.setTripStartedAt(Instant.now());
            req.setAutoLoggedIn(wasAutoLogged);
            req.setAutoLoggedInAt(wasAutoLogged ? Instant.now() : null);
            if (wasAutoLogged && drv != null) {
                req.setAutoLoginNote("Driver " + drv.getFullName() + " missed manual login and was auto-logged in after "
                        + (req.getAutoLoginSeconds() != null ? req.getAutoLoginSeconds() : AUTO_LOGIN_DELAY_SEC) + "s standby timeout.");
            }
            req.setAutoLoginAt(null);
            req = requestRepo.save(req);
            req.setEbillJson(billingService.buildEbillJson(req, false));
            req = requestRepo.save(req);

            XaiDispatchLog log = xaiService.buildDispatchLog(req, amb, onlineRanked);
            if (wasAutoLogged) {
                log.setExplanationSummary("[AUTO-LOGIN STANDBY RESCUE] " + log.getExplanationSummary());
            }
            xaiRepo.save(log);
            broadcastEmergency(req);
            broadcastFleet();
        }
    }

    @Transactional
    public Map<String, Object> getDriverDashboard(Long driverId) {
        monitorStandbyAutoLogins();
        Driver driver = driverRepo.findById(driverId).orElseThrow();
        Ambulance ambulance = ambulanceRepo.findByDriverId(driverId).orElse(null);
        List<EmergencyRequest> assignments = requestRepo.findByDriverIdOrderByCreatedAtDesc(driverId);
        List<EmergencyRequest> pendingRequests = requestRepo.findAllByOrderByCreatedAtDesc().stream()
                .filter(r -> r.getStatus() == RequestStatus.REQUESTED)
                .peek(r -> {
                    if (ambulance != null) {
                        double dist = xaiService.calculateDistanceKm(
                                ambulance.getCurrentLat(), ambulance.getCurrentLng(), r.getPickupLat(), r.getPickupLng());
                        r.setEstimatedDistanceKm(dist);
                        r.setEstimatedEtaMinutes(xaiService.estimateEtaMinutes(dist));
                    }
                })
                .toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("driver", driver);
        out.put("ambulance", ambulance);
        out.put("assignments", assignments);
        out.put("pendingRequests", pendingRequests);
        return out;
    }

    @Transactional
    public EmergencyRequest acceptAssignment(Long requestId, Long driverId) {
        EmergencyRequest req = requestRepo.findById(requestId).orElseThrow();
        Driver drv = driverRepo.findById(driverId).orElseThrow();
        req.setDriver(drv);
        if (req.getAmbulance() == null) {
            Ambulance amb = driverSessionService.ensureDriverLinkedAmbulance(drv, null, null);
            amb.setStatus(AmbulanceStatus.DISPATCHED);
            amb.setCurrentSpeedKmh(36.0);
            ambulanceRepo.save(amb);
            req.setAmbulance(amb);
            double dist = xaiService.calculateDistanceKm(amb.getCurrentLat(), amb.getCurrentLng(), req.getPickupLat(), req.getPickupLng());
            req.setEstimatedDistanceKm(dist);
            req.setEstimatedEtaMinutes(xaiService.estimateEtaMinutes(dist));
            req.setInitialPickupKm(dist);
            req.setLastAmbLat(amb.getCurrentLat());
            req.setLastAmbLng(amb.getCurrentLng());
        } else {
            req.getAmbulance().setCurrentSpeedKmh(
                    req.getAmbulance().getCurrentSpeedKmh() != null && req.getAmbulance().getCurrentSpeedKmh() > 0
                            ? req.getAmbulance().getCurrentSpeedKmh() : 36.0);
            ambulanceRepo.save(req.getAmbulance());
        }
        drv.setStatus(DriverStatus.ON_TRIP);
        driverRepo.save(drv);
        req.setStatus(RequestStatus.EN_ROUTE);
        req.setTripStartedAt(Instant.now());
        req.setAutoLoginAt(null);
        req = requestRepo.save(req);
        req.setEbillJson(billingService.buildEbillJson(req, false));
        req = requestRepo.save(req);
        broadcastEmergency(req);
        broadcastFleet();
        return req;
    }

    @Transactional
    public EmergencyResponseDto declineAndRedispatch(Long requestId, Long driverId) {
        EmergencyRequest req = requestRepo.findById(requestId).orElseThrow();
        Set<Long> excluded = new HashSet<>();
        if (req.getAmbulance() != null) {
            Ambulance oldAmb = req.getAmbulance();
            excluded.add(oldAmb.getId());
            oldAmb.setStatus(AmbulanceStatus.AVAILABLE);
            oldAmb.setCurrentSpeedKmh(0.0);
            ambulanceRepo.save(oldAmb);
        }
        if (req.getDriver() != null) {
            Driver oldDrv = req.getDriver();
            oldDrv.setStatus(DriverStatus.ONLINE);
            driverRepo.save(oldDrv);
        }

        List<XaiCandidateDto> ranked = xaiService.evaluateCandidates(
                ambulanceRepo.findAll(), req.getEmergencyType(), req.getSeverity(),
                req.getPickupLat(), req.getPickupLng(), excluded, false);

        req.setRouteConfirmedByDriver(false);
        req.setSelectedRouteIndex(null);
        req.setSelectedRouteLabel(null);
        req.setSelectedRouteDataJson(null);
        req.setPredictedRoutesJson(null);
        req.setPreviousRouteLabel(null);
        req.setRouteChangeCount(0);

        if (ranked.isEmpty()) {
            req.setAmbulance(null);
            req.setDriver(null);
            req.setStatus(RequestStatus.REQUESTED);
            req = requestRepo.save(req);
            broadcastEmergency(req);
            broadcastFleet();
            return new EmergencyResponseDto(req, null, List.of());
        }

        XaiCandidateDto nextWinner = ranked.get(0);
        Ambulance nextAmb = ambulanceRepo.findById(nextWinner.getAmbulanceId()).orElseThrow();
        nextAmb.setStatus(AmbulanceStatus.DISPATCHED);
        ambulanceRepo.save(nextAmb);

        if (nextAmb.getDriver() != null) {
            Driver nextDrv = nextAmb.getDriver();
            nextDrv.setStatus(DriverStatus.ON_TRIP);
            driverRepo.save(nextDrv);
            req.setDriver(nextDrv);
        } else {
            req.setDriver(null);
        }

        req.setAmbulance(nextAmb);
        req.setStatus(RequestStatus.ASSIGNED);
        req.setEstimatedDistanceKm(nextWinner.getDistanceKm());
        req.setEstimatedEtaMinutes(nextWinner.getEtaMinutes());
        req.setLastAmbLat(nextAmb.getCurrentLat());
        req.setLastAmbLng(nextAmb.getCurrentLng());
        req = requestRepo.save(req);

        XaiDispatchLog log = xaiRepo.save(xaiService.buildDispatchLog(req, nextAmb, ranked));
        broadcastEmergency(req);
        broadcastFleet();
        return new EmergencyResponseDto(req, log, ranked);
    }

    @Transactional
    public EmergencyRequest updateStatus(Long requestId, RequestStatus status) {
        EmergencyRequest req = requestRepo.findById(requestId).orElseThrow();
        req.setStatus(status);
        if (status == RequestStatus.IN_TRANSIT_TO_HOSPITAL) {
            req.setRouteConfirmedByDriver(false);
            req.setSelectedRouteIndex(null);
            req.setSelectedRouteLabel(null);
            req.setSelectedRouteDataJson(null);
            req.setPredictedRoutesJson(null);
            req.setPreviousRouteLabel(null);
            req.setRouteChangeCount(0);
            req.setRouteLeg("TO_HOSPITAL");
        }

        if (status == RequestStatus.ARRIVED || status == RequestStatus.COMPLETED || status == RequestStatus.CANCELLED) {
            if (req.getAmbulance() != null) {
                Ambulance amb = req.getAmbulance();
                amb.setCurrentSpeedKmh(0.0);
                if (status == RequestStatus.COMPLETED || status == RequestStatus.CANCELLED) {
                    amb.setStatus(AmbulanceStatus.AVAILABLE);
                }
                ambulanceRepo.save(amb);
            }
            if ((status == RequestStatus.COMPLETED || status == RequestStatus.CANCELLED) && req.getDriver() != null) {
                Driver drv = req.getDriver();
                drv.setStatus(DriverStatus.ONLINE);
                driverRepo.save(drv);
            }
        }

        if (status == RequestStatus.COMPLETED) {
            req.setCompletedAt(Instant.now());
            req.setEbillJson(billingService.buildEbillJson(req, true));
            Map<String, Object> bill = req.getEbill();
            if (bill != null && bill.get("totalKmTravelled") != null) {
                req.setDistanceTravelledKm(Double.parseDouble(bill.get("totalKmTravelled").toString()));
            }
        } else {
            req.setEbillJson(billingService.buildEbillJson(req, false));
        }

        req = requestRepo.save(req);
        broadcastEmergency(req);
        broadcastFleet();
        return req;
    }

    @Transactional
    public EmergencyRequest updateSelectedRoute(Long requestId, RouteSelectionDto dto) {
        EmergencyRequest req = requestRepo.findById(requestId).orElseThrow();
        String prevLabel = req.getSelectedRouteLabel() != null
                ? req.getSelectedRouteLabel()
                : (req.getSelectedRouteIndex() != null ? "Route " + (req.getSelectedRouteIndex() + 1) : null);
        boolean isReallocation = Boolean.TRUE.equals(req.getRouteConfirmedByDriver())
                && (!Objects.equals(req.getSelectedRouteIndex(), dto.getRouteIndex())
                || !Objects.equals(prevLabel, dto.getRouteLabel()));

        String leg = dto.getRouteLeg() != null && !dto.getRouteLeg().isBlank() ? dto.getRouteLeg() : "TO_PICKUP";
        req.setSelectedRouteIndex(dto.getRouteIndex());
        req.setSelectedRouteLabel(dto.getRouteLabel());
        req.setRouteLeg(leg);
        req.setRouteConfirmedByDriver(true);
        req.setRouteUpdatedAt(Instant.now());

        if (dto.getSelectedRoute() != null) {
            try {
                req.setSelectedRouteDataJson(objectMapper.writeValueAsString(dto.getSelectedRoute()));
            } catch (JsonProcessingException ignored) {
            }
            Object distObj = dto.getSelectedRoute().get("roadDistanceKm");
            if (distObj != null) {
                double d = Double.parseDouble(distObj.toString());
                req.setEstimatedDistanceKm(d);
                if ("TO_HOSPITAL".equals(leg)) req.setHospitalRouteDistanceKm(d);
                else req.setPickupRouteDistanceKm(d);
            }
            Object etaObj = dto.getSelectedRoute().get("predictedEtaMinutes");
            if (etaObj != null) {
                req.setEstimatedEtaMinutes((int) Math.round(Double.parseDouble(etaObj.toString())));
            }
        }
        if (dto.getAllRoutes() != null) {
            try {
                req.setPredictedRoutesJson(objectMapper.writeValueAsString(dto.getAllRoutes()));
            } catch (JsonProcessingException ignored) {
            }
        }
        if (isReallocation) {
            req.setPreviousRouteLabel(prevLabel);
            req.setRouteChangeCount((req.getRouteChangeCount() != null ? req.getRouteChangeCount() : 0) + 1);
        }
        if (dto.getEstimatedDistanceKm() != null) req.setEstimatedDistanceKm(dto.getEstimatedDistanceKm());
        if (dto.getEstimatedEtaMinutes() != null) req.setEstimatedEtaMinutes(dto.getEstimatedEtaMinutes());

        req.setEbillJson(billingService.buildEbillJson(req, false));
        req = requestRepo.save(req);
        broadcastEmergency(req);
        return req;
    }

    @Transactional
    public EmergencyRequest markBillPaid(Long requestId, String paymentMethod) {
        EmergencyRequest req = requestRepo.findById(requestId).orElseThrow();
        req.setEbillJson(billingService.markPaid(req, paymentMethod));
        req = requestRepo.save(req);
        broadcastEmergency(req);
        return req;
    }

    @Transactional
    public EmergencyRequest updateLiveGps(GpsUpdateDto gps) {
        Ambulance amb = ambulanceRepo.findById(gps.getAmbulanceId()).orElseThrow();
        amb.setCurrentLat(gps.getLat());
        amb.setCurrentLng(gps.getLng());
        if (Boolean.TRUE.equals(gps.getIsCustomBase())) {
            amb.setCustomBaseSpot(true);
        }
        if (gps.getSpeedKmh() != null) {
            amb.setCurrentSpeedKmh(Math.round(gps.getSpeedKmh() * 10.0) / 10.0);
        }
        amb.setLastUpdated(Instant.now());
        ambulanceRepo.save(amb);

        GpsTrackingLog log = new GpsTrackingLog();
        log.setAmbulance(amb);
        log.setLat(gps.getLat());
        log.setLng(gps.getLng());
        log.setSpeedKmh(gps.getSpeedKmh());

        EmergencyRequest activeReq = null;
        if (gps.getEmergencyRequestId() != null) {
            activeReq = requestRepo.findById(gps.getEmergencyRequestId()).orElse(null);
            if (activeReq != null) {
                log.setEmergencyRequest(activeReq);
                if (activeReq.getLastAmbLat() != null && activeReq.getLastAmbLng() != null) {
                    double stepKm = xaiService.calculateDistanceKm(
                            activeReq.getLastAmbLat(), activeReq.getLastAmbLng(), gps.getLat(), gps.getLng());
                    if (stepKm > 0.0 && stepKm < 25.0) {
                        if (activeReq.getStatus() == RequestStatus.IN_TRANSIT_TO_HOSPITAL) {
                            activeReq.setHospitalLegKm(round2((activeReq.getHospitalLegKm() != null ? activeReq.getHospitalLegKm() : 0.0) + stepKm));
                        } else {
                            activeReq.setPickupLegKm(round2((activeReq.getPickupLegKm() != null ? activeReq.getPickupLegKm() : 0.0) + stepKm));
                        }
                        double totalKm = round2((activeReq.getPickupLegKm() != null ? activeReq.getPickupLegKm() : 0.0)
                                + (activeReq.getHospitalLegKm() != null ? activeReq.getHospitalLegKm() : 0.0));
                        activeReq.setDistanceTravelledKm(totalKm);
                    }
                }
                activeReq.setLastAmbLat(gps.getLat());
                activeReq.setLastAmbLng(gps.getLng());

                Hospital hosp = activeReq.getHospital();
                if ((activeReq.getStatus() == RequestStatus.ASSIGNED || activeReq.getStatus() == RequestStatus.EN_ROUTE) && hosp != null) {
                    double distPickup = xaiService.calculateDistanceKm(
                            gps.getLat(), gps.getLng(), activeReq.getPickupLat(), activeReq.getPickupLng());
                    if (distPickup < 0.15) {
                        activeReq.setStatus(RequestStatus.IN_TRANSIT_TO_HOSPITAL);
                        activeReq.setArrivedAtPickupAt(Instant.now());
                        activeReq.setTripStartedAt(Instant.now());
                        activeReq.setRouteConfirmedByDriver(false);
                        activeReq.setSelectedRouteIndex(null);
                        activeReq.setSelectedRouteLabel(null);
                        activeReq.setSelectedRouteDataJson(null);
                        activeReq.setPredictedRoutesJson(null);
                        activeReq.setPreviousRouteLabel(null);
                        activeReq.setRouteChangeCount(0);
                        activeReq.setRouteLeg("TO_HOSPITAL");
                        amb.setCurrentSpeedKmh(0.0);
                        ambulanceRepo.save(amb);
                    }
                }

                boolean toHosp = activeReq.getStatus() == RequestStatus.IN_TRANSIT_TO_HOSPITAL && hosp != null;
                double targetLat = toHosp ? hosp.getLat() : activeReq.getPickupLat();
                double targetLng = toHosp ? hosp.getLng() : activeReq.getPickupLng();
                double dist = xaiService.calculateDistanceKm(gps.getLat(), gps.getLng(), targetLat, targetLng);
                activeReq.setEstimatedDistanceKm(dist);

                Map<String, Object> sel = activeReq.getSelectedRouteData();
                if (sel != null && sel.get("roadDistanceKm") != null && sel.get("predictedEtaMinutes") != null) {
                    double rd = Double.parseDouble(sel.get("roadDistanceKm").toString());
                    double pe = Double.parseDouble(sel.get("predictedEtaMinutes").toString());
                    if (rd > 0 && pe > 0) {
                        double ratio = Math.min(1.0, Math.max(0.08, dist / rd));
                        activeReq.setEstimatedEtaMinutes(Math.max(1, (int) Math.round(pe * ratio)));
                    } else {
                        activeReq.setEstimatedEtaMinutes(xaiService.estimateEtaMinutes(dist));
                    }
                } else {
                    activeReq.setEstimatedEtaMinutes(xaiService.estimateEtaMinutes(dist));
                }

                activeReq.setEbillJson(billingService.buildEbillJson(activeReq, false));
                activeReq = requestRepo.save(activeReq);
                broadcastEmergency(activeReq);
            }
        }

        gpsRepo.save(log);
        broadcastFleet();
        return activeReq;
    }

    @Transactional
    public EmergencyResponseDto getEmergencyDetails(Long requestId) {
        monitorStandbyAutoLogins();
        EmergencyRequest req = requestRepo.findById(requestId).orElseThrow();
        XaiDispatchLog log = xaiRepo.findTopByEmergencyRequestIdOrderByCreatedAtDesc(requestId).orElse(null);
        return new EmergencyResponseDto(req, log, List.of());
    }

    private void relocateFleetAndEnsureNearbyHospitals(double pickupLat, double pickupLng) {
        List<Ambulance> allAmbs = ambulanceRepo.findAll();
        double nearestDist = allAmbs.stream()
                .filter(a -> a.getStatus() == AmbulanceStatus.AVAILABLE)
                .mapToDouble(a -> xaiService.calculateDistanceKm(a.getCurrentLat(), a.getCurrentLng(), pickupLat, pickupLng))
                .min()
                .orElse(Double.POSITIVE_INFINITY);

        for (int idx = 0; idx < allAmbs.size(); idx++) {
            Ambulance a = allAmbs.get(idx);
            if (a.getStatus() != AmbulanceStatus.AVAILABLE) continue;
            double ambDist = xaiService.calculateDistanceKm(a.getCurrentLat(), a.getCurrentLng(), pickupLat, pickupLng);
            if (nearestDist > 25.0 || (ambDist < 0.35 && !Boolean.TRUE.equals(a.getCustomBaseSpot()))) {
                double[] st = DriverSessionService.stationOffsetCoords(pickupLat, pickupLng, idx);
                a.setCurrentLat(st[0]);
                a.setCurrentLng(st[1]);
                ambulanceRepo.save(a);
            }
        }

        if (nearestDist > 25.0) {
            long nearbyCount = hospitalRepo.findAll().stream()
                    .filter(h -> xaiService.calculateDistanceKm(h.getLat(), h.getLng(), pickupLat, pickupLng) <= 15.0)
                    .count();
            if (nearbyCount < 3) {
                hospitalDiscoveryService.discoverAndSaveNearbyHospitals(pickupLat, pickupLng, 5.0, null);
                nearbyCount = hospitalRepo.findAll().stream()
                        .filter(h -> xaiService.calculateDistanceKm(h.getLat(), h.getLng(), pickupLat, pickupLng) <= 15.0)
                        .count();
            }
            if (nearbyCount == 0) {
                List<Hospital> allH = hospitalRepo.findAll();
                for (int idx = 0; idx < allH.size(); idx++) {
                    Hospital h = allH.get(idx);
                    if (h.getSource() == null || h.getSource().isBlank()) {
                        double[] st = DriverSessionService.stationOffsetCoords(pickupLat, pickupLng, idx + 1);
                        h.setLat(st[0]);
                        h.setLng(st[1]);
                        hospitalRepo.save(h);
                    }
                }
            }
        }
    }

    private BookingRequestDto cloneForBulkUnit(BookingRequestDto dto, int idx) {
        BookingRequestDto u = new BookingRequestDto();
        u.setCustomerId(dto.getCustomerId());
        u.setCustomerName(dto.getCustomerName());
        u.setCustomerPhone(dto.getCustomerPhone());
        u.setBookingForSelf(dto.getBookingForSelf());
        String basePatient = Boolean.TRUE.equals(dto.getBookingForSelf())
                ? dto.getCustomerName()
                : (dto.getPatientName() != null && !dto.getPatientName().isBlank() ? dto.getPatientName() : "Mass Casualty Patient");
        u.setPatientName(basePatient + " #" + (idx + 1));
        u.setEmergencyType(dto.getEmergencyType());
        u.setSeverity(dto.getSeverity());
        u.setPickupLat(dto.getPickupLat());
        u.setPickupLng(dto.getPickupLng());
        u.setPickupAddress(dto.getPickupAddress());
        u.setPatientNotes(dto.getPatientNotes());
        u.setIsAccident(idx == 0 && Boolean.TRUE.equals(dto.getIsAccident()));
        u.setCasualtiesCount(dto.getCasualtiesCount());
        u.setVehiclesInvolved(dto.getVehiclesInvolved());
        u.setPreferredHospitalId(dto.getPreferredHospitalId());
        u.setAmbulanceCount(1);
        return u;
    }

    public User upsertCustomer(Long customerId, String name, String phone, String email) {
        String cleanName = name != null ? name.trim() : "";
        String cleanPhone = phone != null ? phone.trim() : "";
        String cleanEmail = email != null ? email.trim().toLowerCase() : "";

        User matched = null;
        if (!cleanEmail.isEmpty()) {
            matched = userRepo.findByEmail(cleanEmail).orElse(null);
        }
        if (matched == null && !cleanPhone.isEmpty()) {
            matched = userRepo.findAll().stream()
                    .filter(u -> u.getRole() == Role.CUSTOMER && cleanPhone.equals(u.getPhone()))
                    .findFirst().orElse(null);
        }
        if (matched == null && customerId != null) {
            User byId = userRepo.findById(customerId).orElse(null);
            if (byId != null && (cleanName.isEmpty() || cleanName.equalsIgnoreCase(byId.getFullName()))) {
                matched = byId;
            }
        }
        if (matched != null) {
            if (!cleanName.isEmpty()) matched.setFullName(cleanName);
            if (!cleanPhone.isEmpty()) matched.setPhone(cleanPhone);
            if (!cleanEmail.isEmpty()) matched.setEmail(cleanEmail);
            return userRepo.save(matched);
        }
        User u = new User();
        u.setFullName(!cleanName.isEmpty() ? cleanName : "Emergency Caller");
        u.setPhone(!cleanPhone.isEmpty() ? cleanPhone : "+91-9000000000");
        u.setEmail(!cleanEmail.isEmpty() ? cleanEmail : "caller." + System.currentTimeMillis() + "@resqroute.io");
        u.setRole(Role.CUSTOMER);
        return userRepo.save(u);
    }

    @Transactional
    public User updateCustomerProfile(Long customerId, Map<String, Object> body) {
        User u = userRepo.findById(customerId).orElseGet(() -> {
            User created = new User();
            created.setRole(Role.CUSTOMER);
            return created;
        });
        if (body.get("fullName") != null && !body.get("fullName").toString().isBlank()) u.setFullName(body.get("fullName").toString());
        if (body.get("phone") != null && !body.get("phone").toString().isBlank()) u.setPhone(body.get("phone").toString());
        if (body.get("email") != null && !body.get("email").toString().isBlank()) u.setEmail(body.get("email").toString().trim().toLowerCase());
        if (body.get("bloodGroup") != null) u.setBloodGroup(body.get("bloodGroup").toString());
        if (body.get("emergencyContactName") != null) u.setEmergencyContactName(body.get("emergencyContactName").toString());
        if (body.get("emergencyContactPhone") != null) u.setEmergencyContactPhone(body.get("emergencyContactPhone").toString());
        if (u.getFullName() == null) u.setFullName("Emergency Caller");
        if (u.getPhone() == null) u.setPhone("+91-9000000000");
        if (u.getEmail() == null) u.setEmail("caller." + System.currentTimeMillis() + "@resqroute.io");
        return userRepo.save(u);
    }

    private User resolveCustomer(BookingRequestDto dto) {
        if ((dto.getCustomerName() != null && !dto.getCustomerName().isBlank())
                || (dto.getCustomerEmail() != null && !dto.getCustomerEmail().isBlank())
                || (dto.getCustomerPhone() != null && !dto.getCustomerPhone().isBlank())) {
            return upsertCustomer(dto.getCustomerId(), dto.getCustomerName(), dto.getCustomerPhone(), dto.getCustomerEmail());
        }
        if (dto.getCustomerId() != null) {
            return userRepo.findById(dto.getCustomerId()).orElseGet(() -> createGuestCustomer(dto));
        }
        return userRepo.findAll().stream()
                .filter(u -> u.getRole() == Role.CUSTOMER)
                .findFirst()
                .orElseGet(() -> createGuestCustomer(dto));
    }

    private User createGuestCustomer(BookingRequestDto dto) {
        User u = new User();
        u.setFullName(dto.getCustomerName() != null && !dto.getCustomerName().isBlank() ? dto.getCustomerName() : "Emergency Caller");
        u.setPhone(dto.getCustomerPhone() != null && !dto.getCustomerPhone().isBlank() ? dto.getCustomerPhone() : "+91-9000000000");
        u.setEmail("caller." + System.currentTimeMillis() + "@resqroute.io");
        u.setRole(Role.CUSTOMER);
        return userRepo.save(u);
    }

    private double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    private void broadcastEmergency(EmergencyRequest req) {
        messagingTemplate.convertAndSend("/topic/emergencies/" + req.getId(), req);
        messagingTemplate.convertAndSend("/topic/emergencies", req);
    }

    private void broadcastFleet() {
        messagingTemplate.convertAndSend("/topic/fleet", ambulanceRepo.findAll());
    }
}

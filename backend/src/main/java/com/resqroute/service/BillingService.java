package com.resqroute.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.resqroute.model.*;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class BillingService {

    private record Tariff(int baseFare, int ratePerKm, String label, String defaultEquipment) {}

    private static final Map<AmbulanceType, Tariff> TARIFFS = new ConcurrentHashMap<>(Map.of(
            AmbulanceType.BLS, new Tariff(350, 25, "Basic Life Support (BLS)", "Oxygen,FirstAid,Stretcher,Splints,PulseOximeter,BPMonitor"),
            AmbulanceType.ALS, new Tariff(500, 35, "Advanced Life Support (ALS)", "Defibrillator,ECG,Oxygen,TraumaKit,Stretcher,IVInfusionPump,Glucometer"),
            AmbulanceType.CARDIAC, new Tariff(680, 44, "Cardiac Critical Care (CCU)", "Defibrillator,12LeadECG,ECG,PacemakerMonitor,Ventilator,Oxygen,SyringePump,Stretcher"),
            AmbulanceType.NEONATAL, new Tariff(750, 48, "Neonatal Critical Care (NICU)", "NeonatalIncubator,InfantVentilator,PhototherapyUnit,Oxygen,ECG,Stretcher,ThermalWarmer"),
            AmbulanceType.ICU, new Tariff(900, 55, "Mobile ICU Unit", "Ventilator,Defibrillator,ECG,MultiparaMonitor,SuctionUnit,SyringePump,TraumaKit,Oxygen,Stretcher")
    ));

    private final ObjectMapper objectMapper;

    public BillingService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public Map<String, Map<String, Object>> getTariffCatalog() {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        for (AmbulanceType t : AmbulanceType.values()) {
            Tariff tf = TARIFFS.getOrDefault(t, TARIFFS.get(AmbulanceType.ALS));
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("baseFare", tf.baseFare());
            row.put("ratePerKm", tf.ratePerKm());
            row.put("label", tf.label());
            row.put("defaultEquipment", tf.defaultEquipment());
            out.put(t.name(), row);
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    public Map<String, Map<String, Object>> updateTariffs(Map<String, Object> payload) {
        Map<String, Object> incoming = payload.get("tariffs") instanceof Map
                ? (Map<String, Object>) payload.get("tariffs")
                : payload;
        for (Map.Entry<String, Object> entry : incoming.entrySet()) {
            if (!(entry.getValue() instanceof Map<?, ?> vals)) continue;
            AmbulanceType type;
            try {
                type = AmbulanceType.valueOf(entry.getKey());
            } catch (IllegalArgumentException ignored) {
                continue;
            }
            Tariff cur = TARIFFS.getOrDefault(type, TARIFFS.get(AmbulanceType.ALS));
            int baseFare = vals.get("baseFare") != null ? (int) Double.parseDouble(vals.get("baseFare").toString()) : cur.baseFare();
            int ratePerKm = vals.get("ratePerKm") != null ? (int) Double.parseDouble(vals.get("ratePerKm").toString()) : cur.ratePerKm();
            String label = vals.get("label") != null ? vals.get("label").toString() : cur.label();
            String equip = vals.get("defaultEquipment") != null ? vals.get("defaultEquipment").toString() : cur.defaultEquipment();
            TARIFFS.put(type, new Tariff(Math.max(0, baseFare), Math.max(0, ratePerKm), label, equip));
        }
        return getTariffCatalog();
    }

    public String getDefaultEquipment(AmbulanceType type) {
        return TARIFFS.getOrDefault(type, TARIFFS.get(AmbulanceType.ALS)).defaultEquipment();
    }

    public String buildEbillJson(EmergencyRequest req, boolean isFinal) {
        Ambulance amb = req.getAmbulance();
        Driver drv = req.getDriver();
        User cust = req.getCustomer();
        Hospital hosp = req.getHospital();

        AmbulanceType ambType = amb != null && amb.getAmbulanceType() != null ? amb.getAmbulanceType() : AmbulanceType.ALS;
        Tariff typeTariff = TARIFFS.getOrDefault(ambType, TARIFFS.get(AmbulanceType.ALS));
        int resolvedBase = amb != null && amb.getBaseFare() != null ? amb.getBaseFare() : typeTariff.baseFare();
        int resolvedRate = amb != null && amb.getRatePerKm() != null ? amb.getRatePerKm() : typeTariff.ratePerKm();
        Tariff tariff = new Tariff(resolvedBase, resolvedRate, typeTariff.label(), typeTariff.defaultEquipment());

        double pickupGpsKm = req.getPickupLegKm() != null ? req.getPickupLegKm() : 0.0;
        double hospitalGpsKm = req.getHospitalLegKm() != null ? req.getHospitalLegKm() : 0.0;
        double plannedPickupKm = req.getPickupRouteDistanceKm() != null
                ? req.getPickupRouteDistanceKm()
                : (req.getInitialPickupKm() != null ? req.getInitialPickupKm() : 0.0);
        double plannedHospKm = req.getHospitalRouteDistanceKm() != null ? req.getHospitalRouteDistanceKm() : 0.0;
        if (plannedHospKm <= 0.0 && hosp != null && req.getPickupLat() != null && req.getPickupLng() != null) {
            plannedHospKm = HospitalDiscoveryService.haversineKm(req.getPickupLat(), req.getPickupLng(), hosp.getLat(), hosp.getLng());
        }

        double billedPickup = round2(pickupGpsKm);
        double billedHosp = round2(hospitalGpsKm);
        if (isFinal) {
            if (billedPickup < 0.12 && plannedPickupKm > 0.0) billedPickup = round2(plannedPickupKm);
            if (billedHosp < 0.12 && plannedHospKm > 0.0) billedHosp = round2(plannedHospKm);
        }

        double totalKm = round2(billedPickup + billedHosp);
        int distanceFare = (int) Math.round(totalKm * tariff.ratePerKm());
        int totalAmount = tariff.baseFare() + distanceFare;

        Map<String, Object> existing = req.getEbill() != null ? req.getEbill() : Map.of();
        int year = Instant.now().atZone(ZoneOffset.UTC).getYear();
        String billNumber = existing.get("billNumber") != null
                ? existing.get("billNumber").toString()
                : "INV-RQ-" + req.getId() + "-" + year;
        String generatedAt = (isFinal && "FINAL".equals(existing.get("status")) && existing.get("generatedAt") != null)
                ? existing.get("generatedAt").toString()
                : Instant.now().toString();

        Map<String, Object> bill = new LinkedHashMap<>();
        bill.put("billNumber", billNumber);
        bill.put("generatedAt", generatedAt);
        bill.put("status", isFinal ? "FINAL" : "ESTIMATE");
        bill.put("paymentStatus", existing.getOrDefault("paymentStatus", "UNPAID"));
        bill.put("paymentMethod", existing.get("paymentMethod"));
        bill.put("paidAt", existing.get("paidAt"));
        bill.put("ambulanceType", ambType.name());
        bill.put("tariffLabel", tariff.label());
        bill.put("vehicleNumber", amb != null ? amb.getVehicleNumber() : "Dispatched Unit");
        bill.put("driverName", drv != null ? drv.getFullName() : "Assigned Driver");
        bill.put("customerName", cust != null ? cust.getFullName() : "Emergency Caller");
        bill.put("patientName", req.getPatientName() != null ? req.getPatientName() : "Patient");
        bill.put("pickupAddress", req.getPickupAddress() != null ? req.getPickupAddress() : "Emergency Pickup");
        bill.put("hospitalName", hosp != null ? hosp.getName() : "Receiving Hospital");
        bill.put("pickupLegKm", billedPickup);
        bill.put("hospitalLegKm", billedHosp);
        bill.put("totalKmTravelled", totalKm);
        bill.put("baseFare", tariff.baseFare());
        bill.put("ratePerKm", tariff.ratePerKm());
        bill.put("distanceFare", distanceFare);
        bill.put("totalAmount", totalAmount);
        bill.put("currency", "INR");
        bill.put("formula", String.format(Locale.US, "₹%d Base + (%.2f km × ₹%d/km) = ₹%,d",
                tariff.baseFare(), totalKm, tariff.ratePerKm(), totalAmount));

        try {
            return objectMapper.writeValueAsString(bill);
        } catch (Exception e) {
            return null;
        }
    }

    public String markPaid(EmergencyRequest req, String paymentMethod) {
        Map<String, Object> bill = req.getEbill();
        if (bill == null) {
            boolean isFinal = req.getStatus() == RequestStatus.COMPLETED;
            req.setEbillJson(buildEbillJson(req, isFinal));
            bill = req.getEbill();
        }
        if (bill == null) return null;
        Map<String, Object> updated = new LinkedHashMap<>(bill);
        updated.put("paymentStatus", "PAID");
        updated.put("paymentMethod", paymentMethod != null && !paymentMethod.isBlank() ? paymentMethod : "UPI / Cash");
        updated.put("paidAt", Instant.now().toString());
        try {
            return objectMapper.writeValueAsString(updated);
        } catch (Exception e) {
            return req.getEbillJson();
        }
    }

    private double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }
}

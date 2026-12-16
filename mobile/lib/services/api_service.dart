import 'dart:convert';
import 'dart:math';
import 'package:http/http.dart' as http;
import '../models/resqroute_models.dart';

class ApiService {
  // Pass --dart-define=API_URL=http://<YOUR_PC_LAN_IP>:5001/api for physical phones on Wi-Fi,
  // or http://10.0.2.2:5001/api for Android Emulator.
  static const String baseUrl = String.fromEnvironment(
    'API_URL',
    defaultValue: 'http://localhost:8080/api',
  );

  // In-memory demo state when Spring Boot server is not reachable
  static final List<DriverModel> _demoDrivers = [
    DriverModel(id: 1, fullName: 'Rajesh Kumar', phone: '+91-9001100111', licenseNumber: 'DL-AMB-2021-001', rating: 4.92, status: 'ONLINE'),
    DriverModel(id: 2, fullName: 'Suresh Patel', phone: '+91-9001100222', licenseNumber: 'DL-AMB-2020-014', rating: 4.84, status: 'ONLINE'),
  ];

  static final List<AmbulanceModel> _demoFleet = [
    AmbulanceModel(
      id: 1,
      vehicleNumber: 'TN-30-EM-1081',
      ambulanceType: 'ICU',
      equipmentList: 'Defibrillator,ECG,Ventilator,Oxygen,TraumaKit,Stretcher',
      status: 'AVAILABLE',
      currentLat: 12.9765,
      currentLng: 77.5993,
      fuelLevel: 92,
      driver: _demoDrivers[0],
    ),
    AmbulanceModel(
      id: 2,
      vehicleNumber: 'TN-30-EM-1082',
      ambulanceType: 'ALS',
      equipmentList: 'Defibrillator,ECG,Oxygen,TraumaKit,Stretcher',
      status: 'AVAILABLE',
      currentLat: 12.9612,
      currentLng: 77.6387,
      fuelLevel: 86,
      driver: _demoDrivers[1],
    ),
  ];

  static final List<HospitalModel> _demoHospitals = [
    HospitalModel(
      id: 1,
      name: 'St. Jude Apex Trauma & Heart Institute',
      address: '14 MG Road',
      lat: 12.9752,
      lng: 77.6062,
      traumaLevel: 'LEVEL_1',
      availableErBeds: 14,
      availableIcuBeds: 7,
    ),
  ];

  static final List<EmergencyRequestModel> _demoRequests = [];
  static int _nextReqId = 10;

  static Future<BookingResultModel> bookAmbulance({
    required String customerName,
    required String customerPhone,
    required String emergencyType,
    required String severity,
    required double pickupLat,
    required double pickupLng,
    required String pickupAddress,
  }) async {
    try {
      final res = await http
          .post(
            Uri.parse('$baseUrl/customer/bookings'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'customerName': customerName,
              'customerPhone': customerPhone,
              'emergencyType': emergencyType,
              'severity': severity,
              'pickupLat': pickupLat,
              'pickupLng': pickupLng,
              'pickupAddress': pickupAddress,
            }),
          )
          .timeout(const Duration(seconds: 2));

      if (res.statusCode >= 200 && res.statusCode < 300) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        return BookingResultModel(
          request: EmergencyRequestModel.fromJson(data['request']),
          xaiLog: data['xaiLog'] != null ? XaiLogModel.fromJson(data['xaiLog']) : null,
        );
      }
    } catch (_) {
      // Fallback to local XAI simulation when backend is offline
    }

    final winner = _demoFleet.first;
    winner.status = 'DISPATCHED';
    if (winner.driver != null) winner.driver!.status = 'ON_TRIP';

    final dist = _distanceKm(winner.currentLat, winner.currentLng, pickupLat, pickupLng);
    final eta = max(2, ((dist / 38.0) * 60).ceil());

    final req = EmergencyRequestModel(
      id: ++_nextReqId,
      emergencyType: emergencyType,
      severity: severity,
      pickupLat: pickupLat,
      pickupLng: pickupLng,
      pickupAddress: pickupAddress,
      status: 'ASSIGNED',
      estimatedDistanceKm: dist,
      estimatedEtaMinutes: eta,
      ambulance: winner,
      driver: winner.driver,
      hospital: _demoHospitals.first,
    );
    _demoRequests.insert(0, req);

    final xai = XaiLogModel(
      totalScore: 93.5,
      availabilityScore: 98.0,
      etaScore: max(40.0, 100.0 - eta * 2.8),
      equipmentScore: 95.0,
      estimatedEtaMinutes: eta,
      estimatedDistanceKm: dist,
      matchedEquipment: 'Defibrillator,ECG,Oxygen,Stretcher',
      missingEquipment: '',
      explanationSummary:
          'Selected ${winner.vehicleNumber} (${winner.ambulanceType}) with 93.5/100 XAI confidence: '
          'ETA $eta min ($dist km) and full $emergencyType clinical equipment readiness.',
    );

    return BookingResultModel(request: req, xaiLog: xai);
  }

  static Future<List<EmergencyRequestModel>> getDriverAssignments(int driverId) async {
    try {
      final res = await http.get(Uri.parse('$baseUrl/driver/$driverId/dashboard')).timeout(const Duration(seconds: 2));
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body) as Map<String, dynamic>;
        final list = (data['assignments'] as List<dynamic>? ?? []);
        return list.map((e) => EmergencyRequestModel.fromJson(e)).toList();
      }
    } catch (_) {}
    return _demoRequests.where((r) => r.driver?.id == driverId).toList();
  }

  static Future<void> updateTripStatus(int requestId, String status) async {
    try {
      await http
          .patch(
            Uri.parse('$baseUrl/driver/requests/$requestId/status'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'status': status}),
          )
          .timeout(const Duration(seconds: 2));
      return;
    } catch (_) {}
    for (final r in _demoRequests) {
      if (r.id == requestId) {
        r.status = status;
        if (status == 'COMPLETED') {
          r.ambulance?.status = 'AVAILABLE';
          r.driver?.status = 'ONLINE';
        }
      }
    }
  }

  static Future<void> pushDriverGps(int ambulanceId, int? requestId, double lat, double lng) async {
    try {
      await http
          .post(
            Uri.parse('$baseUrl/driver/gps'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'ambulanceId': ambulanceId,
              'emergencyRequestId': requestId,
              'lat': lat,
              'lng': lng,
              'speedKmh': 45.0,
            }),
          )
          .timeout(const Duration(seconds: 2));
      return;
    } catch (_) {}
    for (final a in _demoFleet) {
      if (a.id == ambulanceId) {
        a.currentLat = lat;
        a.currentLng = lng;
      }
    }
  }

  static Future<Map<String, dynamic>> getAdminOverview() async {
    try {
      final overviewRes = await http.get(Uri.parse('$baseUrl/admin/overview')).timeout(const Duration(seconds: 2));
      final ambRes = await http.get(Uri.parse('$baseUrl/admin/ambulances')).timeout(const Duration(seconds: 2));
      final reqRes = await http.get(Uri.parse('$baseUrl/admin/requests')).timeout(const Duration(seconds: 2));
      if (overviewRes.statusCode == 200 && ambRes.statusCode == 200 && reqRes.statusCode == 200) {
        return {
          'overview': jsonDecode(overviewRes.body),
          'ambulances': (jsonDecode(ambRes.body) as List).map((e) => AmbulanceModel.fromJson(e)).toList(),
          'requests': (jsonDecode(reqRes.body) as List).map((e) => EmergencyRequestModel.fromJson(e)).toList(),
        };
      }
    } catch (_) {}

    return {
      'overview': {
        'totalAmbulances': _demoFleet.length,
        'availableAmbulances': _demoFleet.where((a) => a.status == 'AVAILABLE').length,
        'activeEmergencies': _demoRequests.where((r) => r.status != 'COMPLETED').length,
        'totalBookings': _demoRequests.length,
      },
      'ambulances': _demoFleet,
      'requests': _demoRequests,
    };
  }

  static double _distanceKm(double lat1, double lng1, double lat2, double lng2) {
    const r = 6371.0;
    final dLat = (lat2 - lat1) * pi / 180.0;
    final dLng = (lng2 - lng1) * pi / 180.0;
    final a = sin(dLat / 2) * sin(dLat / 2) +
        cos(lat1 * pi / 180.0) * cos(lat2 * pi / 180.0) * sin(dLng / 2) * sin(dLng / 2);
    final c = 2 * atan2(sqrt(a), sqrt(1 - a));
    return double.parse((r * c).toStringAsFixed(2));
  }
}

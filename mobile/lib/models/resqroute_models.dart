class DriverModel {
  final int id;
  final String fullName;
  final String phone;
  final String licenseNumber;
  final double rating;
  String status;

  DriverModel({
    required this.id,
    required this.fullName,
    required this.phone,
    required this.licenseNumber,
    required this.rating,
    required this.status,
  });

  factory DriverModel.fromJson(Map<String, dynamic> json) => DriverModel(
        id: (json['id'] as num).toInt(),
        fullName: json['fullName'] ?? '',
        phone: json['phone'] ?? '',
        licenseNumber: json['licenseNumber'] ?? '',
        rating: (json['rating'] as num?)?.toDouble() ?? 4.8,
        status: json['status'] ?? 'ONLINE',
      );
}

class AmbulanceModel {
  final int id;
  final String vehicleNumber;
  final String ambulanceType;
  final String equipmentList;
  String status;
  double currentLat;
  double currentLng;
  final int fuelLevel;
  final DriverModel? driver;

  AmbulanceModel({
    required this.id,
    required this.vehicleNumber,
    required this.ambulanceType,
    required this.equipmentList,
    required this.status,
    required this.currentLat,
    required this.currentLng,
    required this.fuelLevel,
    this.driver,
  });

  factory AmbulanceModel.fromJson(Map<String, dynamic> json) => AmbulanceModel(
        id: (json['id'] as num).toInt(),
        vehicleNumber: json['vehicleNumber'] ?? '',
        ambulanceType: json['ambulanceType'] ?? 'ALS',
        equipmentList: json['equipmentList'] ?? '',
        status: json['status'] ?? 'AVAILABLE',
        currentLat: (json['currentLat'] as num?)?.toDouble() ?? 12.9716,
        currentLng: (json['currentLng'] as num?)?.toDouble() ?? 77.5946,
        fuelLevel: (json['fuelLevel'] as num?)?.toInt() ?? 90,
        driver: json['driver'] != null ? DriverModel.fromJson(json['driver']) : null,
      );
}

class HospitalModel {
  final int id;
  final String name;
  final String address;
  final double lat;
  final double lng;
  final String traumaLevel;
  final int availableErBeds;
  final int availableIcuBeds;

  HospitalModel({
    required this.id,
    required this.name,
    required this.address,
    required this.lat,
    required this.lng,
    required this.traumaLevel,
    required this.availableErBeds,
    required this.availableIcuBeds,
  });

  factory HospitalModel.fromJson(Map<String, dynamic> json) => HospitalModel(
        id: (json['id'] as num).toInt(),
        name: json['name'] ?? '',
        address: json['address'] ?? '',
        lat: (json['lat'] as num).toDouble(),
        lng: (json['lng'] as num).toDouble(),
        traumaLevel: json['traumaLevel'] ?? 'LEVEL_1',
        availableErBeds: (json['availableErBeds'] as num?)?.toInt() ?? 5,
        availableIcuBeds: (json['availableIcuBeds'] as num?)?.toInt() ?? 2,
      );
}

class XaiLogModel {
  final double totalScore;
  final double availabilityScore;
  final double etaScore;
  final double equipmentScore;
  final int estimatedEtaMinutes;
  final double estimatedDistanceKm;
  final String matchedEquipment;
  final String missingEquipment;
  final String explanationSummary;

  XaiLogModel({
    required this.totalScore,
    required this.availabilityScore,
    required this.etaScore,
    required this.equipmentScore,
    required this.estimatedEtaMinutes,
    required this.estimatedDistanceKm,
    required this.matchedEquipment,
    required this.missingEquipment,
    required this.explanationSummary,
  });

  factory XaiLogModel.fromJson(Map<String, dynamic> json) => XaiLogModel(
        totalScore: (json['totalScore'] as num?)?.toDouble() ?? 0,
        availabilityScore: (json['availabilityScore'] as num?)?.toDouble() ?? 0,
        etaScore: (json['etaScore'] as num?)?.toDouble() ?? 0,
        equipmentScore: (json['equipmentScore'] as num?)?.toDouble() ?? 0,
        estimatedEtaMinutes: (json['estimatedEtaMinutes'] as num?)?.toInt() ?? 0,
        estimatedDistanceKm: (json['estimatedDistanceKm'] as num?)?.toDouble() ?? 0,
        matchedEquipment: json['matchedEquipment'] ?? '',
        missingEquipment: json['missingEquipment'] ?? '',
        explanationSummary: json['explanationSummary'] ?? '',
      );
}

class EmergencyRequestModel {
  final int id;
  final String emergencyType;
  final String severity;
  final double pickupLat;
  final double pickupLng;
  final String pickupAddress;
  String status;
  double? estimatedDistanceKm;
  int? estimatedEtaMinutes;
  final AmbulanceModel? ambulance;
  final DriverModel? driver;
  final HospitalModel? hospital;

  EmergencyRequestModel({
    required this.id,
    required this.emergencyType,
    required this.severity,
    required this.pickupLat,
    required this.pickupLng,
    required this.pickupAddress,
    required this.status,
    this.estimatedDistanceKm,
    this.estimatedEtaMinutes,
    this.ambulance,
    this.driver,
    this.hospital,
  });

  factory EmergencyRequestModel.fromJson(Map<String, dynamic> json) => EmergencyRequestModel(
        id: (json['id'] as num).toInt(),
        emergencyType: json['emergencyType'] ?? 'GENERAL',
        severity: json['severity'] ?? 'HIGH',
        pickupLat: (json['pickupLat'] as num).toDouble(),
        pickupLng: (json['pickupLng'] as num).toDouble(),
        pickupAddress: json['pickupAddress'] ?? '',
        status: json['status'] ?? 'REQUESTED',
        estimatedDistanceKm: (json['estimatedDistanceKm'] as num?)?.toDouble(),
        estimatedEtaMinutes: (json['estimatedEtaMinutes'] as num?)?.toInt(),
        ambulance: json['ambulance'] != null ? AmbulanceModel.fromJson(json['ambulance']) : null,
        driver: json['driver'] != null ? DriverModel.fromJson(json['driver']) : null,
        hospital: json['hospital'] != null ? HospitalModel.fromJson(json['hospital']) : null,
      );
}

class BookingResultModel {
  final EmergencyRequestModel request;
  final XaiLogModel? xaiLog;

  BookingResultModel({required this.request, this.xaiLog});
}

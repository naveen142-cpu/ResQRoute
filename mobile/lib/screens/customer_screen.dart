import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import '../models/resqroute_models.dart';
import '../services/api_service.dart';
import '../theme/app_themes.dart';
import '../widgets/xai_explanation_card.dart';

class CustomerScreen extends StatefulWidget {
  const CustomerScreen({super.key});

  @override
  State<CustomerScreen> createState() => _CustomerScreenState();
}

class _CustomerScreenState extends State<CustomerScreen> {
  final _nameCtrl = TextEditingController(text: 'Aarav Sharma');
  final _phoneCtrl = TextEditingController(text: '+91-9876543210');
  final _addrCtrl = TextEditingController(text: 'MG Road Junction');
  String _emergencyType = 'CARDIAC';
  String _severity = 'CRITICAL';
  double _lat = 12.9716;
  double _lng = 77.6105;
  bool _loading = false;
  BookingResultModel? _booking;

  Future<void> _shareGps() async {
    try {
      final perm = await Geolocator.requestPermission();
      if (perm == LocationPermission.denied || perm == LocationPermission.deniedForever) return;
      final pos = await Geolocator.getCurrentPosition();
      setState(() {
        _lat = pos.latitude;
        _lng = pos.longitude;
        _addrCtrl.text = 'Live GPS (${_lat.toStringAsFixed(4)}, ${_lng.toStringAsFixed(4)})';
      });
    } catch (_) {}
  }

  Future<void> _book() async {
    setState(() => _loading = true);
    final res = await ApiService.bookAmbulance(
      customerName: _nameCtrl.text,
      customerPhone: _phoneCtrl.text,
      emergencyType: _emergencyType,
      severity: _severity,
      pickupLat: _lat,
      pickupLng: _lng,
      pickupAddress: _addrCtrl.text,
    );
    setState(() {
      _booking = res;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final req = _booking?.request;
    final amb = req?.ambulance;

    return Theme(
      data: AppThemes.forSeed(AppThemes.customerBlue),
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Customer Mode'),
          actions: [
            IconButton(
              icon: const Icon(Icons.my_location),
              onPressed: _shareGps,
              tooltip: 'Share GPS',
            ),
          ],
        ),
        body: ListView(
          padding: const EdgeInsets.all(14),
          children: [
            SizedBox(
              height: 240,
              child: ClipRRect(
                borderRadius: BorderRadius.circular(14),
                child: FlutterMap(
                  options: MapOptions(
                    initialCenter: LatLng(_lat, _lng),
                    initialZoom: 13.5,
                  ),
                  children: [
                    TileLayer(
                      urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                      userAgentPackageName: 'com.resqroute.mobile',
                    ),
                    MarkerLayer(
                      markers: [
                        Marker(
                          point: LatLng(_lat, _lng),
                          width: 36,
                          height: 36,
                          child: const Icon(Icons.person_pin_circle, color: AppThemes.customerBlue, size: 36),
                        ),
                        if (amb != null)
                          Marker(
                            point: LatLng(amb.currentLat, amb.currentLng),
                            width: 36,
                            height: 36,
                            child: const Icon(Icons.local_shipping, color: AppThemes.driverRed, size: 32),
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 14),
            if (req == null) ...[
              TextField(controller: _nameCtrl, decoration: const InputDecoration(labelText: 'Patient / Caller Name', border: OutlineInputBorder())),
              const SizedBox(height: 10),
              TextField(controller: _phoneCtrl, decoration: const InputDecoration(labelText: 'Phone', border: OutlineInputBorder())),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                value: _emergencyType,
                decoration: const InputDecoration(labelText: 'Emergency Type', border: OutlineInputBorder()),
                items: const [
                  DropdownMenuItem(value: 'CARDIAC', child: Text('Cardiac')),
                  DropdownMenuItem(value: 'TRAUMA', child: Text('Trauma / Accident')),
                  DropdownMenuItem(value: 'RESPIRATORY', child: Text('Respiratory')),
                  DropdownMenuItem(value: 'OBSTETRIC', child: Text('Obstetric')),
                  DropdownMenuItem(value: 'GENERAL', child: Text('General')),
                ],
                onChanged: (v) => setState(() => _emergencyType = v ?? 'CARDIAC'),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                value: _severity,
                decoration: const InputDecoration(labelText: 'Severity', border: OutlineInputBorder()),
                items: const [
                  DropdownMenuItem(value: 'CRITICAL', child: Text('Critical')),
                  DropdownMenuItem(value: 'HIGH', child: Text('High')),
                  DropdownMenuItem(value: 'MODERATE', child: Text('Moderate')),
                ],
                onChanged: (v) => setState(() => _severity = v ?? 'HIGH'),
              ),
              const SizedBox(height: 10),
              TextField(controller: _addrCtrl, decoration: const InputDecoration(labelText: 'Pickup Address', border: OutlineInputBorder())),
              const SizedBox(height: 14),
              FilledButton.icon(
                onPressed: _loading ? null : _book,
                icon: const Icon(Icons.emergency),
                label: Text(_loading ? 'Dispatching...' : 'Book Ambulance Now'),
              ),
            ] else ...[
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Booking #${req.id} · ${req.status}', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                      const SizedBox(height: 6),
                      Text('ETA: ${req.estimatedEtaMinutes ?? '-'} min (${req.estimatedDistanceKm ?? '-'} km)',
                          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: AppThemes.customerBlue)),
                      if (amb != null) Text('Ambulance: ${amb.vehicleNumber} (${amb.ambulanceType})'),
                      if (req.driver != null) Text('Driver: ${req.driver!.fullName} · ${req.driver!.phone}'),
                      const SizedBox(height: 8),
                      OutlinedButton(
                        onPressed: () => setState(() => _booking = null),
                        child: const Text('New Booking'),
                      ),
                    ],
                  ),
                ),
              ),
              if (_booking?.xaiLog != null)
                XaiExplanationCard(xai: _booking!.xaiLog!, accentColor: AppThemes.customerBlue),
            ],
          ],
        ),
      ),
    );
  }
}

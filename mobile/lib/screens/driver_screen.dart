import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import '../models/resqroute_models.dart';
import '../services/api_service.dart';
import '../theme/app_themes.dart';

class DriverScreen extends StatefulWidget {
  const DriverScreen({super.key});

  @override
  State<DriverScreen> createState() => _DriverScreenState();
}

class _DriverScreenState extends State<DriverScreen> {
  List<EmergencyRequestModel> _assignments = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final list = await ApiService.getDriverAssignments(1);
    setState(() {
      _assignments = list;
      _loading = false;
    });
  }

  Future<void> _broadcastGps(EmergencyRequestModel req) async {
    try {
      final pos = await Geolocator.getCurrentPosition();
      await ApiService.pushDriverGps(req.ambulance?.id ?? 1, req.id, pos.latitude, pos.longitude);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Live GPS sent to Customer & Admin')));
      }
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final active = _assignments.isNotEmpty ? _assignments.first : null;

    return Theme(
      data: AppThemes.forSeed(AppThemes.driverRed),
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Driver Mode'),
          actions: [IconButton(icon: const Icon(Icons.refresh), onPressed: _load)],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : ListView(
                padding: const EdgeInsets.all(14),
                children: [
                  SizedBox(
                    height: 250,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(14),
                      child: FlutterMap(
                        options: MapOptions(
                          initialCenter: LatLng(active?.pickupLat ?? 12.9716, active?.pickupLng ?? 77.5946),
                          initialZoom: 13.5,
                        ),
                        children: [
                          TileLayer(
                            urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                            userAgentPackageName: 'com.resqroute.mobile',
                          ),
                          if (active != null)
                            PolylineLayer(
                              polylines: [
                                Polyline(
                                  points: [
                                    LatLng(active.ambulance?.currentLat ?? 12.9765, active.ambulance?.currentLng ?? 77.5993),
                                    LatLng(active.pickupLat, active.pickupLng),
                                  ],
                                  strokeWidth: 4,
                                  color: AppThemes.driverRed,
                                ),
                              ],
                            ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  if (active == null)
                    const Card(
                      child: Padding(
                        padding: EdgeInsets.all(16),
                        child: Text('No active emergency assignments yet. Book in Customer Mode to test dispatch.'),
                      ),
                    )
                  else
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Dispatch #${active.id} · ${active.emergencyType}',
                                style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16, color: AppThemes.driverRed)),
                            const SizedBox(height: 6),
                            Text('Pickup: ${active.pickupAddress}'),
                            Text('ETA: ${active.estimatedEtaMinutes ?? '-'} min (${active.estimatedDistanceKm ?? '-'} km)'),
                            Text('Status: ${active.status}'),
                            const SizedBox(height: 12),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                FilledButton(
                                  onPressed: () async {
                                    await ApiService.updateTripStatus(active.id, 'EN_ROUTE');
                                    _load();
                                  },
                                  child: const Text('Accept / En Route'),
                                ),
                                OutlinedButton(
                                  onPressed: () async {
                                    await ApiService.updateTripStatus(active.id, 'COMPLETED');
                                    _load();
                                  },
                                  child: const Text('Complete Trip'),
                                ),
                                OutlinedButton.icon(
                                  onPressed: () => _broadcastGps(active),
                                  icon: const Icon(Icons.gps_fixed),
                                  label: const Text('Share Live GPS'),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
      ),
    );
  }
}

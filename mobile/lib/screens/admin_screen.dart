import 'package:flutter/material.dart';
import '../models/resqroute_models.dart';
import '../services/api_service.dart';
import '../theme/app_themes.dart';

class AdminScreen extends StatefulWidget {
  const AdminScreen({super.key});

  @override
  State<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends State<AdminScreen> {
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final res = await ApiService.getAdminOverview();
    setState(() => _data = res);
  }

  @override
  Widget build(BuildContext context) {
    final overview = _data?['overview'] as Map<String, dynamic>? ?? {};
    final ambulances = (_data?['ambulances'] as List<AmbulanceModel>?) ?? [];
    final requests = (_data?['requests'] as List<EmergencyRequestModel>?) ?? [];

    return Theme(
      data: AppThemes.forSeed(AppThemes.adminPurple),
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Admin Mode'),
          actions: [IconButton(icon: const Icon(Icons.refresh), onPressed: _load)],
        ),
        body: _data == null
            ? const Center(child: CircularProgressIndicator())
            : ListView(
                padding: const EdgeInsets.all(14),
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Card(
                          child: Padding(
                            padding: const EdgeInsets.all(14),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text('Available Fleet', style: TextStyle(fontSize: 12, color: Colors.grey)),
                                Text('${overview['availableAmbulances'] ?? 0} / ${overview['totalAmbulances'] ?? 0}',
                                    style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold, color: AppThemes.adminPurple)),
                              ],
                            ),
                          ),
                        ),
                      ),
                      Expanded(
                        child: Card(
                          child: Padding(
                            padding: const EdgeInsets.all(14),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text('Active Emergencies', style: TextStyle(fontSize: 12, color: Colors.grey)),
                                Text('${overview['activeEmergencies'] ?? 0}',
                                    style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold, color: AppThemes.driverRed)),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  const Text('Ambulance Fleet', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                  const SizedBox(height: 6),
                  ...ambulances.map(
                    (a) => Card(
                      child: ListTile(
                        title: Text('${a.vehicleNumber} (${a.ambulanceType})'),
                        subtitle: Text(a.equipmentList),
                        trailing: Chip(label: Text(a.status)),
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text('Emergency Requests', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                  const SizedBox(height: 6),
                  if (requests.isEmpty)
                    const Text('No requests recorded yet.')
                  else
                    ...requests.map(
                      (r) => Card(
                        child: ListTile(
                          title: Text('#${r.id} · ${r.emergencyType} (${r.severity})'),
                          subtitle: Text('${r.pickupAddress} · ETA ${r.estimatedEtaMinutes ?? '-'} min'),
                          trailing: Chip(label: Text(r.status)),
                        ),
                      ),
                    ),
                ],
              ),
      ),
    );
  }
}

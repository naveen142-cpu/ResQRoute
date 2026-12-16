import 'package:flutter/material.dart';
import '../theme/app_themes.dart';
import 'customer_screen.dart';
import 'driver_screen.dart';
import 'admin_screen.dart';

class ModeSelectorScreen extends StatelessWidget {
  const ModeSelectorScreen({super.key});

  Widget _modeCard(
    BuildContext context, {
    required String title,
    required String subtitle,
    required Color color,
    required IconData icon,
    required Widget destination,
  }) {
    return Card(
      margin: const EdgeInsets.only(bottom: 14),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: color.withOpacity(0.35), width: 1.5),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => destination)),
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Row(
            children: [
              CircleAvatar(
                radius: 26,
                backgroundColor: color,
                child: Icon(icon, color: Colors.white, size: 28),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: color)),
                    const SizedBox(height: 4),
                    Text(subtitle, style: const TextStyle(fontSize: 13, color: Color(0xFF475569))),
                  ],
                ),
              ),
              Icon(Icons.arrow_forward_ios, size: 16, color: color),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                padding: const EdgeInsets.all(22),
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(18),
                  gradient: const LinearGradient(
                    colors: [Color(0xFF0F172A), Color(0xFF1E293B)],
                  ),
                ),
                child: const Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('ResQRoute', style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800, color: Colors.white)),
                    SizedBox(height: 4),
                    Text('Every Second Matters. Every Life Counts.', style: TextStyle(fontSize: 14, color: Color(0xFFCBD5E1))),
                  ],
                ),
              ),
              const SizedBox(height: 22),
              _modeCard(
                context,
                title: 'Customer Mode',
                subtitle: 'Blue Identity · Book ambulance, share GPS, track ETA & XAI rationale',
                color: AppThemes.customerBlue,
                icon: Icons.medical_services,
                destination: const CustomerScreen(),
              ),
              _modeCard(
                context,
                title: 'Driver Mode',
                subtitle: 'Red Identity · Accept dispatch, navigate route & broadcast live GPS',
                color: AppThemes.driverRed,
                icon: Icons.local_shipping,
                destination: const DriverScreen(),
              ),
              _modeCard(
                context,
                title: 'Admin Mode',
                subtitle: 'Purple Identity · Fleet overview, emergencies, hospitals & statistics',
                color: AppThemes.adminPurple,
                icon: Icons.admin_panel_settings,
                destination: const AdminScreen(),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

import 'package:flutter/material.dart';
import '../models/resqroute_models.dart';

class XaiExplanationCard extends StatelessWidget {
  final XaiLogModel xai;
  final Color accentColor;

  const XaiExplanationCard({
    super.key,
    required this.xai,
    required this.accentColor,
  });

  Widget _bar(String label, double score, Color color) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(label, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
              Text('${score.toStringAsFixed(1)} / 100', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold)),
            ],
          ),
          const SizedBox(height: 4),
          ClipRRect(
            borderRadius: BorderRadius.circular(6),
            child: LinearProgressIndicator(
              value: (score / 100).clamp(0.0, 1.0),
              minHeight: 7,
              backgroundColor: Colors.grey.shade200,
              color: color,
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Card(
      elevation: 1,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: accentColor.withOpacity(0.35)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text('Explainable AI (XAI) Rationale', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
                Chip(
                  label: Text('Score: ${xai.totalScore.toStringAsFixed(1)}'),
                  backgroundColor: accentColor.withOpacity(0.12),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(xai.explanationSummary, style: const TextStyle(fontSize: 13, height: 1.4)),
            const SizedBox(height: 12),
            _bar('Estimated Travel Time (40%)', xai.etaScore, const Color(0xFF2563EB)),
            _bar('Equipment Suitability (30%)', xai.equipmentScore, const Color(0xFF7C3AED)),
            _bar('Availability & Readiness (30%)', xai.availabilityScore, const Color(0xFF059669)),
          ],
        ),
      ),
    );
  }
}

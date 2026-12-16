import 'package:flutter/material.dart';

class AppThemes {
  static const Color customerBlue = Color(0xFF2563EB);
  static const Color driverRed = Color(0xFFDC2626);
  static const Color adminPurple = Color(0xFF7C3AED);

  static ThemeData forSeed(Color seed) {
    return ThemeData(
      useMaterial3: true,
      colorSchemeSeed: seed,
      appBarTheme: AppBarTheme(
        backgroundColor: seed,
        foregroundColor: Colors.white,
        elevation: 0,
      ),
      scaffoldBackgroundColor: const Color(0xFFF8FAFC),
    );
  }
}

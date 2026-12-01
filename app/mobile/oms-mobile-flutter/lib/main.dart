import 'package:flutter/material.dart';
import 'package:oms_mobile/core/config/api_config.dart';

void main() {
  runApp(const OmsMobileApp());
}

class OmsMobileApp extends StatelessWidget {
  const OmsMobileApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'OMS Mobile',
      home: Scaffold(
        appBar: AppBar(title: const Text('OMS Mobile')),
        body: Center(child: Text('API: ${ApiConfig.baseUrl}')),
      ),
    );
  }
}

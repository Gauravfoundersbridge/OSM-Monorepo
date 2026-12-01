import 'package:dio/dio.dart';
import 'package:oms_mobile/core/config/api_config.dart';

final apiClient = Dio(BaseOptions(baseUrl: ApiConfig.baseUrl));

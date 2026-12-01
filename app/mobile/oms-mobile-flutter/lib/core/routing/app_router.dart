import 'package:flutter/widgets.dart';

abstract final class AppRouter {
  static Route<void> placeholder(Widget page) {
    return PageRouteBuilder<void>(
      pageBuilder: (context, animation, secondaryAnimation) => page,
    );
  }
}

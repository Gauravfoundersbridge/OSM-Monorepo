#!/bin/sh
set -eu

adb reverse tcp:3002 tcp:3002
adb reverse tcp:3020 tcp:3020
flutter run "$@"

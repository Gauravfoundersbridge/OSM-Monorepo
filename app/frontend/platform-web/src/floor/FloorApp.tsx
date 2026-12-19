import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { FloorProvider } from './FloorProvider';
import { useFloor } from './floor-state';
import type { FloorApi } from './lib/api';
import { startPwa } from './lib/pwa';
import type { FloorStore } from './lib/store';
import { LockScreen, RegisterScreen, SignInScreen } from './screens/AuthScreens';
import { ExceptionsScreen, HelpScreen } from './screens/ExceptionsScreen';
import { HomeScreen, QueueScreen } from './screens/HomeScreen';
import { LookupScreen } from './screens/LookupScreen';
import { MoveScreen } from './screens/MoveScreen';
import { CountScreen } from './screens/CountScreen';
import { DispatchScreen } from './screens/DispatchScreen';
import { PackScreen } from './screens/PackScreen';
import { PickScreen } from './screens/PickScreen';
import { PutawayScreen } from './screens/PutawayScreen';
import { QcScreen } from './screens/QcScreen';
import { ReceiveScreen } from './screens/ReceiveScreen';
import { ReturnScreen } from './screens/ReturnScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import './floor.css';

function Gate() {
  const f = useFloor();
  if (!f.device) return <RegisterScreen />;
  if (!f.session) return <SignInScreen />;
  if (f.locked) return <LockScreen />;
  return (
    <Routes>
      <Route index element={<HomeScreen />} />
      <Route path="queue/:kind" element={<QueueScreen />} />
      <Route path="task/receive/:id" element={<ReceiveScreen />} />
      <Route path="receive/blind" element={<ReceiveScreen blind />} />
      <Route path="task/qc/:id" element={<QcScreen />} />
      <Route path="task/putaway/:id" element={<PutawayScreen />} />
      <Route path="task/pick/:id" element={<PickScreen />} />
      <Route path="task/pack/:id" element={<PackScreen />} />
      <Route path="task/dispatch/:id" element={<DispatchScreen />} />
      <Route path="task/count/:id" element={<CountScreen />} />
      <Route path="task/return/new" element={<ReturnScreen adHoc />} />
      <Route path="task/return/:id" element={<ReturnScreen />} />
      <Route path="move" element={<MoveScreen />} />
      <Route path="lookup" element={<LookupScreen />} />
      <Route path="settings" element={<SettingsScreen />} />
      <Route path="exceptions" element={<ExceptionsScreen />} />
      <Route path="help" element={<HelpScreen />} />
      <Route path="*" element={<Navigate to="/floor" replace />} />
    </Routes>
  );
}

/**
 * The floor app (P6-FL-01…06, P7-FL-01 pick, P8-FL-01 pack and dispatch, P9-FL-01
 * count and return, task.md §11): an offline handheld PWA at `/floor`, outside the
 * platform shell. Built on browser APIs only (D-07): no Workbox, idb or ZXing.
 */
export function FloorApp({
  api,
  store,
  timers,
}: {
  api?: FloorApi;
  store?: FloorStore;
  timers?: boolean;
}) {
  useEffect(() => {
    if (timers !== false) startPwa();
  }, [timers]);
  return (
    <div className="floor">
      <FloorProvider api={api} store={store} timers={timers}>
        <Gate />
      </FloorProvider>
    </div>
  );
}

import { configureStore, createSlice, PayloadAction } from '@reduxjs/toolkit';
import { warehouseApi } from './warehouse/api/warehouseApi';

const sessionSlice = createSlice({
  name: 'session',
  initialState: { token: '' },
  reducers: {
    setToken: (state, action: PayloadAction<string>) => {
      state.token = action.payload;
    },
  },
});
export const { setToken } = sessionSlice.actions;

export function createStore() {
  return configureStore({
    reducer: { session: sessionSlice.reducer, [warehouseApi.reducerPath]: warehouseApi.reducer },
    middleware: (getDefault) => getDefault().concat(warehouseApi.middleware),
  });
}

export const store = createStore();
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

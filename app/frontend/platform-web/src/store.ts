import { configureStore, createSlice, PayloadAction } from '@reduxjs/toolkit';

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
export const store = configureStore({ reducer: { session: sessionSlice.reducer } });
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

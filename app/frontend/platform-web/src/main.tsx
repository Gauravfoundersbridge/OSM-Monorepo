import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import './theme.css';
// Client design (14 Dec): loaded after module CSS so it re-skins every module.
import './shell/client-design.css';
import { store } from './store';
import './styles/app.css';
import './styles/shipping.css';
import './styles/brands.css';
import './styles/shell.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Provider store={store}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </Provider>
  </React.StrictMode>,
);

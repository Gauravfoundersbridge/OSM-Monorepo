import { Link, Route, Routes } from 'react-router-dom';
import { HealthPage } from './pages/HealthPage';
import { LoginPage } from './pages/LoginPage';

export function App(): JSX.Element {
  return (
    <>
      <nav>
        <Link to="/">Login</Link> · <Link to="/health">Health</Link>
      </nav>
      <Routes>
        <Route path="/" element={<LoginPage />} />
        <Route path="/health" element={<HealthPage />} />
      </Routes>
    </>
  );
}

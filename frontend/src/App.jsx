import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { CockpitPage } from './pages/CockpitPage';
import { OperatorPage } from './features/incidents/OperatorPage';
import { JoinPage } from './features/incidents/JoinPage';
export function App() {
    return (<BrowserRouter>
      <Routes>
        <Route path="/" element={<CockpitPage />}/>
        <Route path="/operator" element={<OperatorPage />}/>
        <Route path="/join/:token" element={<JoinPage />}/>
        <Route path="*" element={<Navigate to="/" replace/>}/>
      </Routes>
    </BrowserRouter>);
}

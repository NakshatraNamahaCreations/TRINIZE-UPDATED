import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { useWs, Workspace } from './auth/Workspace';
import { Shell } from './components/Shell';
import { SignIn } from './pages/SignIn';
import { Today } from './pages/Today';
import { Societies, SocietyPage } from './pages/Societies';
import { Visits, VisitPage } from './pages/Visits';
import { Requests } from './pages/Requests';
import { Tasks } from './pages/Tasks';
import { Messages } from './pages/Messages';
import { Vendors } from './pages/Vendors';
import { Residents } from './pages/Residents';
import { Notices } from './pages/Notices';
import { Reports } from './pages/Reports';
import { InspectionPage, Inspections } from './pages/Inspections';

function Gate() {
  const { user } = useWs();
  if (user === undefined) return <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }} className="muted">Opening your workspace…</div>;
  if (!user) return <Navigate to="/sign-in" replace />;
  return <Shell />;
}

export default function App() {
  return (
    <BrowserRouter>
      <Workspace>
        <Routes>
          <Route path="/sign-in" element={<SignIn />} />
          <Route element={<Gate />}>
            <Route index element={<Today />} />
            <Route path="societies" element={<Societies />} />
            <Route path="societies/:aid" element={<SocietyPage />} />
            <Route path="visits" element={<Visits />} />
            <Route path="visits/:aid/:date" element={<VisitPage />} />
            <Route path="requests" element={<Requests />} />
            <Route path="tasks" element={<Tasks />} />
            <Route path="messages" element={<Messages />} />
            <Route path="messages/:aid/:id" element={<Messages />} />
            <Route path="vendors" element={<Vendors />} />
            <Route path="residents" element={<Residents />} />
            <Route path="notices" element={<Notices />} />
            <Route path="reports" element={<Reports />} />
            <Route path="inspections" element={<Inspections />} />
            <Route path="inspections/:aid/:id" element={<InspectionPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Workspace>
    </BrowserRouter>
  );
}

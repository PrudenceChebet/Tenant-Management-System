import { Navigate, Route, Routes } from "react-router";
import { useAuth } from "./lib/auth.jsx";
import Layout from "./components/Layout.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import RegisterPage from "./pages/RegisterPage.jsx";
import TenantHomePage from "./pages/TenantHomePage.jsx";
import LandlordHomePage from "./pages/LandlordHomePage.jsx";
import NewRequestPage from "./pages/NewRequestPage.jsx";
import RequestDetailPage from "./pages/RequestDetailPage.jsx";
import PropertiesPage from "./pages/PropertiesPage.jsx";
import ChargesPage from "./pages/ChargesPage.jsx";
import VerifierHomePage from "./pages/VerifierHomePage.jsx";
import SummaryPage from "./pages/SummaryPage.jsx";
import MoveOutPage from "./pages/MoveOutPage.jsx";
import StatementPage from "./pages/StatementPage.jsx";
import ConditionPage from "./pages/ConditionPage.jsx";

export default function App() {
  const { user } = useAuth();

  // Not logged in: only the login and register screens exist.
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  const { role } = user;
  const home = { LANDLORD: <LandlordHomePage />, VERIFIER: <VerifierHomePage />, TENANT: <TenantHomePage /> }[role];
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={home} />
        <Route path="requests/:id" element={<RequestDetailPage />} />
        {role !== "VERIFIER" && <Route path="charges" element={<ChargesPage />} />}
        {role === "TENANT" && <Route path="new" element={<NewRequestPage />} />}
        {role === "LANDLORD" && <Route path="properties" element={<PropertiesPage />} />}
        {role === "VERIFIER" && <Route path="jobs" element={<LandlordHomePage />} />}
        {role !== "TENANT" && (
          <>
            <Route path="summary" element={<SummaryPage />} />
            <Route path="units/:id/move-out" element={<MoveOutPage />} />
            <Route path="units/:id/condition" element={<ConditionPage />} />
            <Route path="statements/:id" element={<StatementPage />} />
          </>
        )}
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import Layout from './components/Layout';
import AccountPage from './pages/AccountPage';
import AccountingPage from './pages/AccountingPage';
import AlertsPage from './pages/AlertsPage';
import AnalyticsPage from './pages/AnalyticsPage';
import AuditPage from './pages/AuditPage';
import BudgetsPage from './pages/BudgetsPage';
import CardDetailPage from './pages/CardDetailPage';
import CardsPage from './pages/CardsPage';
import CompanyPage from './pages/CompanyPage';
import DashboardPage from './pages/DashboardPage';
import DepartmentsPage from './pages/DepartmentsPage';
import EmployeesPage from './pages/EmployeesPage';
import FxRatesPage from './pages/FxRatesPage';
import LimitRequestsPage from './pages/LimitRequestsPage';
import LoginPage from './pages/LoginPage';
import OverridesPage from './pages/OverridesPage';
import ReceiptsPage from './pages/ReceiptsPage';
import RegisterPage from './pages/RegisterPage';
import SimulatorPage from './pages/SimulatorPage';
import SubscriptionsPage from './pages/SubscriptionsPage';
import TransactionsPage from './pages/TransactionsPage';
import WalletsPage from './pages/WalletsPage';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles.css';

function Routing() {
  const { me, loading } = useAuth();
  if (loading) return <div className="boot">Loading…</div>;
  if (!me) {
    return (
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<DashboardPage />} />
        <Route path="company" element={<CompanyPage />} />
        <Route path="departments" element={<DepartmentsPage />} />
        <Route path="employees" element={<EmployeesPage />} />
        <Route path="wallets" element={<WalletsPage />} />
        <Route path="cards" element={<CardsPage />} />
        <Route path="cards/:id" element={<CardDetailPage />} />
        <Route path="simulator" element={<SimulatorPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="fx-rates" element={<FxRatesPage />} />
        <Route path="budgets" element={<BudgetsPage />} />
        <Route path="limit-requests" element={<LimitRequestsPage />} />
        <Route path="overrides" element={<OverridesPage />} />
        <Route path="receipts" element={<ReceiptsPage />} />
        <Route path="subscriptions" element={<SubscriptionsPage />} />
        <Route path="alerts" element={<AlertsPage />} />
        <Route path="analytics" element={<AnalyticsPage />} />
        <Route path="accounting" element={<AccountingPage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <Routing />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);

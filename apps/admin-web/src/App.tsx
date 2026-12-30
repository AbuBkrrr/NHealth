import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ProtectedRoute, SuperAdminRoute } from './components/ProtectedRoute';
import { Layout } from './components/Layout';
import { WelcomePage } from './pages/WelcomePage';
import { LoginPage } from './pages/LoginPage';
import { SignupPage } from './pages/SignupPage';
import { ErrorPage } from './pages/ErrorPage';
import { DashboardPage } from './pages/DashboardPage';
import { UsersPage } from './pages/UsersPage';
import { UserDetailPage } from './pages/UserDetailPage';
import { AdminsPage } from './pages/AdminsPage';
import { AuditLogPage } from './pages/AuditLogPage';
import { FinancePage, RevenuePage, IntegrationsPage } from './pages/FinancePages';
import { OpsDashboardPage, VerificationsPage, KycPage, CampaignsPage, PayoutsPage, BankChecksPage, CashChecksPage, TicketsPage, CatalogPage } from './pages/OpsPages';
import { ActivityPage } from './pages/ActivityPage';
import { MarketingPage } from './pages/MarketingPage';
import { ReleasesPage } from './pages/ReleasesPage';
import { FacilitiesPage } from './pages/FacilitiesPage';
import { GigsPage } from './pages/GigsPage';
import { SecurityPage } from './pages/SecurityPage';
import { UssdPage } from './pages/UssdPage';
import { PatientHomePage } from './pages/PatientHomePage';
import { DoctorDashboardPage } from './pages/DoctorDashboardPage';
import { NurseDashboardPage } from './pages/NurseDashboardPage';
import { PharmacyDashboardPage } from './pages/PharmacyDashboardPage';
import { LabDashboardPage } from './pages/LabDashboardPage';
import { AmbulanceDashboardPage } from './pages/AmbulanceDashboardPage';
import { GovernmentPage, GovAccountsPage } from './pages/GovernmentPage';
import { DeskPage } from './pages/DeskPage';
import { KschmaPage } from './pages/KschmaPage';

// Role-based home route
function RoleBasedHome() {
  const { user } = useAuth();
  
  if (!user) return <Navigate to="/login" />;
  
  // Route based on role - ADMIN only
  if (user.role === 'ADMIN') return <DashboardPage />;
  if (user.role === 'GOVERNMENT') return <Navigate to="/government" replace />;
  if (user.role === 'DESK_OFFICER') return <Navigate to="/desk" replace />;
  if (user.role === 'KSCHMA') return <Navigate to="/kschma" replace />;
  
  // All other roles redirect to their specific dashboards
  return <Navigate to={`/${user.role.toLowerCase()}`} />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public Routes */}
          <Route path="/" element={<WelcomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />

          {/* Protected Patient Route */}
          <Route
            path="/patient"
            element={
              <ProtectedRoute>
                <PatientHomePage />
              </ProtectedRoute>
            }
          />

          {/* Protected Doctor Route */}
          <Route
            path="/doctor"
            element={
              <ProtectedRoute>
                <DoctorDashboardPage />
              </ProtectedRoute>
            }
          />

          {/* Protected Nurse Route */}
          <Route
            path="/nurse"
            element={
              <ProtectedRoute>
                <NurseDashboardPage />
              </ProtectedRoute>
            }
          />

          {/* Protected Pharmacy Route */}
          <Route
            path="/pharmacy"
            element={
              <ProtectedRoute>
                <PharmacyDashboardPage />
              </ProtectedRoute>
            }
          />

          {/* Protected Lab Route */}
          <Route
            path="/lab"
            element={
              <ProtectedRoute>
                <LabDashboardPage />
              </ProtectedRoute>
            }
          />

          {/* Protected Ambulance Route */}
          <Route
            path="/ambulance"
            element={
              <ProtectedRoute>
                <AmbulanceDashboardPage />
              </ProtectedRoute>
            }
          />

          {/* Protected Admin Layout Routes */}
          <Route
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route index element={<RoleBasedHome />} />
            <Route path="government" element={<GovernmentPage />} />
            <Route path="desk" element={<DeskPage />} />
            <Route path="kschma" element={<KschmaPage />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="operations" element={<OpsDashboardPage />} />
            <Route path="activity" element={<ActivityPage />} />
            <Route path="facilities" element={<FacilitiesPage />} />
            <Route path="gigs" element={<GigsPage />} />
            <Route path="security" element={<SecurityPage />} />
            <Route path="ussd" element={<UssdPage />} />
            <Route path="verifications" element={<VerificationsPage />} />
            <Route path="kyc" element={<KycPage />} />
            <Route path="campaigns" element={<CampaignsPage />} />
            <Route path="payouts" element={<PayoutsPage />} />
            <Route path="bank-checks" element={<BankChecksPage />} />
            <Route path="cash-checks" element={<CashChecksPage />} />
            <Route path="tickets" element={<TicketsPage />} />
            <Route path="catalogs" element={<CatalogPage />} />
            <Route path="finance" element={<FinancePage />} />
            <Route path="revenue" element={<RevenuePage />} />
            <Route path="integrations" element={<IntegrationsPage />} />
            <Route path="users/:id" element={<UserDetailPage />} />
            <Route
              path="government/accounts"
              element={
                <SuperAdminRoute>
                  <GovAccountsPage />
                </SuperAdminRoute>
              }
            />
            <Route
              path="admins"
              element={
                <SuperAdminRoute>
                  <AdminsPage />
                </SuperAdminRoute>
              }
            />
            <Route
              path="marketing"
              element={
                <SuperAdminRoute>
                  <MarketingPage />
                </SuperAdminRoute>
              }
            />
            <Route
              path="releases"
              element={
                <SuperAdminRoute>
                  <ReleasesPage />
                </SuperAdminRoute>
              }
            />
            <Route
              path="audit-log"
              element={
                <SuperAdminRoute>
                  <AuditLogPage />
                </SuperAdminRoute>
              }
            />
          </Route>

          {/* Error Page - Catch all */}
          <Route path="*" element={<ErrorPage code={404} title="Page Not Found" message="Sorry, the page you're looking for doesn't exist." />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

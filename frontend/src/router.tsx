import type { ReactElement } from 'react'
import { createBrowserRouter, Navigate } from 'react-router'
import RequireRole from './auth/RequireRole'
import { COMPANY_ROLES } from './auth/roles'
import AppLayout from './layouts/AppLayout'
import PageTitle, { CatalogTitle } from './layouts/PageTitle'
import { ADMIN_NAV, COMPANY_NAV } from './layouts/navigation'
import CategoriesPage from './pages/admin/CategoriesPage'
import CompaniesPage from './pages/admin/CompaniesPage'
import CompanyFormPage from './pages/admin/CompanyFormPage'
import PortsPage from './pages/admin/PortsPage'
import UsersPage from './pages/admin/UsersPage'
import CompanyProfilePage from './pages/company/CompanyProfilePage'
import CompanyReservationDetailsPage from './pages/company/CompanyReservationDetailsPage'
import CompanyReservationsPage from './pages/company/CompanyReservationsPage'
import EmployeesPage from './pages/company/EmployeesPage'
import FleetRoute from './pages/company/FleetRoute'
import RequestsPage from './pages/company/RequestsPage'
import SchedulePage from './pages/company/SchedulePage'
import ServicesPage from './pages/company/ServicesPage'
import StatisticsPage from './pages/company/StatisticsPage'
import UnavailabilityPage from './pages/company/UnavailabilityPage'
import VesselFormPage from './pages/company/VesselFormPage'
import NotFoundPage from './pages/errors/NotFoundPage'
import RouteErrorPage from './pages/errors/RouteErrorPage'
import CompanyPage from './pages/public/CompanyPage'
import HomePage from './pages/public/HomePage'
import LoginPage from './pages/public/LoginPage'
import VesselDetailsPage from './pages/public/VesselDetailsPage'
import MyReservationDetailsPage from './pages/user/MyReservationDetailsPage'
import MyReservationsPage from './pages/user/MyReservationsPage'
import ReservationRequestPage from './pages/user/ReservationRequestPage'

// Render the title inside the protected route so denied visits use the error page title.
function page(title: string | ReactElement, element: ReactElement) {
  return (
    <>
      {typeof title === 'string' ? <PageTitle title={title} /> : title}
      {element}
    </>
  )
}

// Routes follow the route map in docs/4-Arhitektura-i-oblikovanje.md (4.8).
// /admin belongs to Django, so platform administration lives under /administracija.
export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    children: [
      {
        // Public and user parts
        element: <AppLayout />,
        children: [
          { index: true, element: page('Pretraga plovila', <HomePage />) },
          {
            path: 'plovila/:id',
            element: page(<CatalogTitle kind="vessel" />, <VesselDetailsPage />),
          },
          { path: 'tvrtke/:id', element: page(<CatalogTitle kind="company" />, <CompanyPage />) },
          { path: 'prijava', element: page('Prijava', <LoginPage />) },
          {
            element: <RequireRole roles={['KORISNIK']} />,
            children: [
              {
                path: 'plovila/:id/rezervacija',
                element: page('Zahtjev za rezervaciju', <ReservationRequestPage />),
              },
              {
                path: 'moje-rezervacije',
                element: page('Moje rezervacije', <MyReservationsPage />),
              },
              {
                path: 'moje-rezervacije/:id',
                element: page('Detalji rezervacije', <MyReservationDetailsPage />),
              },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
      {
        path: 'tvrtka',
        element: <AppLayout sidebar={COMPANY_NAV} />,
        children: [
          {
            element: <RequireRole roles={COMPANY_ROLES} />,
            children: [
              { index: true, element: <Navigate to="zahtjevi" replace /> },
              { path: 'zahtjevi', element: page('Zahtjevi za rezervaciju', <RequestsPage />) },
              {
                path: 'raspored',
                element: page('Raspored preuzimanja i povrata', <SchedulePage />),
              },
              {
                path: 'rezervacije',
                element: page('Rezervacije tvrtke', <CompanyReservationsPage />),
              },
              {
                path: 'rezervacije/:id',
                element: page('Detalji rezervacije', <CompanyReservationDetailsPage />),
              },
              {
                element: <RequireRole roles={['VLASNIK']} />,
                children: [
                  { path: 'flota', element: page('Flota', <FleetRoute />) },
                  { path: 'flota/novo', element: page('Novo plovilo', <VesselFormPage />) },
                  { path: 'flota/:id', element: page('Plovilo', <VesselFormPage />) },
                  {
                    path: 'flota/:id/nedostupnost',
                    element: page('Nedostupnost plovila', <UnavailabilityPage />),
                  },
                  { path: 'usluge', element: page('Dodatne usluge', <ServicesPage />) },
                  { path: 'djelatnici', element: page('Djelatnici', <EmployeesPage />) },
                  { path: 'podaci', element: page('Podaci o tvrtki', <CompanyProfilePage />) },
                  { path: 'statistika', element: page('Statistika', <StatisticsPage />) },
                ],
              },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
      {
        path: 'administracija',
        element: <AppLayout sidebar={ADMIN_NAV} />,
        children: [
          {
            element: <RequireRole roles={['ADMINISTRATOR']} />,
            children: [
              { index: true, element: <Navigate to="tvrtke" replace /> },
              { path: 'tvrtke', element: page('Tvrtke', <CompaniesPage />) },
              { path: 'tvrtke/nova', element: page('Nova tvrtka', <CompanyFormPage />) },
              { path: 'tvrtke/:id', element: page('Tvrtka', <CompanyFormPage />) },
              { path: 'korisnici', element: page('Korisnici', <UsersPage />) },
              { path: 'kategorije', element: page('Kategorije plovila', <CategoriesPage />) },
              { path: 'luke', element: page('Luke', <PortsPage />) },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
])

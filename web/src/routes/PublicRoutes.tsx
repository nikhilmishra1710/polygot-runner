// src/routes/PublicRoute.tsx
import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";

export default function PublicRoute() {
  const { user } = useAuth();

  if (user) {
    return <Navigate to="/ide" replace />;
  }

  return <Outlet />;
}

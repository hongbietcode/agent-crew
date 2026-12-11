import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { ApiError, api } from "./api";
import { Brand, ErrorNote, Layout, PageLoading } from "./components/Layout";
import { ArtifactPage } from "./pages/ArtifactPage";
import { HomePage } from "./pages/HomePage";
import { LoginPage } from "./pages/LoginPage";
import { PublicPage } from "./pages/PublicPage";
import { TokensPage } from "./pages/TokensPage";

function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api.me();
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
  });
}

function RequireUser({ children }: { children: (me: NonNullable<ReturnType<typeof useMe>["data"]>) => ReactNode }) {
  const me = useMe();
  const location = useLocation();
  if (me.error) return <main className="auth-loading"><Brand /><ErrorNote error={me.error} onRetry={() => void me.refetch()} /></main>;
  if (me.isPending) return <main className="auth-loading"><Brand /><PageLoading /></main>;
  if (!me.data) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return <Layout me={me.data}>{children(me.data)}</Layout>;
}

function SharedDocument() {
  const me = useMe();
  return <Layout me={me.data ?? null}><PublicPage /></Layout>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/s/:slug" element={<SharedDocument />} />
      <Route path="/" element={<RequireUser>{(user) => <HomePage me={user} />}</RequireUser>} />
      <Route path="/a/:id" element={<RequireUser>{() => <ArtifactPage />}</RequireUser>} />
      <Route
        path="/settings/tokens"
        element={<RequireUser>{(user) => (user.canUpload ? <TokensPage /> : <Navigate to="/" replace />)}</RequireUser>}
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { ApiError, api } from "./api";
import { ErrorNote, Layout } from "./components/Layout";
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
  if (me.error) return <ErrorNote error={me.error} />;
  if (me.isPending) return null;
  if (!me.data) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return <Layout me={me.data}>{children(me.data)}</Layout>;
}

export function App() {
  const me = useMe();
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/s/:slug" element={<Layout me={me.data ?? null}><PublicPage /></Layout>} />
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

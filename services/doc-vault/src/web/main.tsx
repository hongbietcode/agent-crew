import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { synchronizeAccountTabs } from "./api";
import { App } from "./App";
import { ThemeProvider } from "./components/ThemeToggle";
import "./index.css";

synchronizeAccountTabs();
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ThemeProvider><App /></ThemeProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

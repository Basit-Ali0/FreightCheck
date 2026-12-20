import { BrowserRouter, Route, Routes } from "react-router-dom";

import { ToastProvider } from "@/components/Toast";
import { AppHeader } from "@/components/layout/AppHeader";
import { ROUTER_FUTURE_FLAGS } from "@/lib/routerFuture";
import { SessionDetailPage } from "@/pages/SessionDetailPage";
import { SessionsPage } from "@/pages/SessionsPage";
import { UploadPage } from "@/pages/UploadPage";

export default function App() {
  return (
    <BrowserRouter future={ROUTER_FUTURE_FLAGS}>
      <ToastProvider>
        <div className="min-h-screen bg-background text-on-surface flex flex-col font-body-md relative dark">
          <AppHeader />
          <main className="flex-grow flex flex-col items-center p-8 lg:p-16 gap-16 relative z-10 w-full">
            <Routes>
              <Route path="/" element={<UploadPage />} />
              <Route path="/sessions" element={<SessionsPage />} />
              <Route path="/sessions/:id" element={<SessionDetailPage />} />
            </Routes>
          </main>
          {/* Background decorative elements */}
          <div className="fixed inset-0 pointer-events-none opacity-20 z-0 bg-[radial-gradient(#333333_1px,transparent_1px)] [background-size:24px_24px]"></div>
        </div>
      </ToastProvider>
    </BrowserRouter>
  );
}

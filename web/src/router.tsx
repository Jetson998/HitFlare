import { lazy, Suspense } from "react";
import { createBrowserRouter, Outlet } from "react-router-dom";

import { AnalyticsTracker } from "@/components/layout/analytics-tracker";
import { AdminGuard, AuthGuard } from "@/components/layout/auth-guard";
import UserLayout from "@/layouts/user-layout";

const AdminUsersPage = lazy(() => import("@/pages/admin/users"));
const AdminLogsPage = lazy(() => import("@/pages/admin/logs"));
const AdminStoragePage = lazy(() => import("@/pages/admin/storage"));
const AgentPage = lazy(() => import("@/pages/agent"));
const AssetsPage = lazy(() => import("@/pages/assets"));
const CanvasPage = lazy(() => import("@/pages/canvas"));
const CanvasProjectPage = lazy(() => import("@/pages/canvas/project"));
const ConfigPage = lazy(() => import("@/pages/config"));
const HomePage = lazy(() => import("@/pages/home"));
const ImagePage = lazy(() => import("@/pages/image"));
const XhsNotePage = lazy(() => import("@/pages/xhs-note"));
const LoginPage = lazy(() => import("@/pages/login"));
const NotFound = lazy(() => import("@/pages/not-found"));
const PromptsPage = lazy(() => import("@/pages/prompts"));
const ReversePromptPage = lazy(() => import("@/pages/reverse-prompt"));
const VideoPage = lazy(() => import("@/pages/video"));

function Page({ children }) {
    return <Suspense fallback={null}>{children}</Suspense>;
}

export const router = createBrowserRouter([
    {
        path: "/login",
        element: <Page><LoginPage /></Page>,
    },
    {
        element: <AuthGuard />,
        children: [
            {
                element: (
                    <UserLayout>
                        <AnalyticsTracker />
                        <Outlet />
                    </UserLayout>
                ),
                children: [
                    { path: "/", element: <Page><HomePage /></Page> },
                    { path: "/image", element: <Page><ImagePage /></Page> },
                    { path: "/xhs-note", element: <Page><XhsNotePage /></Page> },
                    { path: "/video", element: <Page><VideoPage /></Page> },
                    { path: "/assets", element: <Page><AssetsPage /></Page> },
                    { path: "/prompts", element: <Page><PromptsPage /></Page> },
                    { path: "/reverse-prompt", element: <Page><ReversePromptPage /></Page> },
                    { path: "/agent", element: <Page><AgentPage /></Page> },
                    { path: "/config", element: <Page><ConfigPage /></Page> },
                    { element: <AdminGuard />, children: [
                        { path: "/canvas", element: <Page><CanvasPage /></Page> },
                        { path: "/canvas/:id", element: <Page><CanvasProjectPage /></Page> },
                        { path: "/admin/users", element: <Page><AdminUsersPage /></Page> },
                        { path: "/admin/logs", element: <Page><AdminLogsPage /></Page> },
                        { path: "/admin/storage", element: <Page><AdminStoragePage /></Page> },
                    ] },
                ],
            },
        ],
    },
    { path: "*", element: <Page><NotFound /></Page> },
]);

import { createLazyFileRoute } from "@tanstack/react-router";

import { AuditLogPage } from "@/pages/bot/audit-log/AuditLogPage";

export const Route = createLazyFileRoute("/$locale/bot_/activity-log")({ component: AuditLogPage });

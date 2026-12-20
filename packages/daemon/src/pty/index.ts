// OWNER: pty worker. Replace this stub.
import type { AccountsService, Bus, DaemonConfig, ProjectsService, PtyService, RegisterRoutes, SessionIndexService } from "../context.js";
export function createPtyService(_config: DaemonConfig, _bus: Bus, _deps: { accounts: AccountsService; index: SessionIndexService; projects: ProjectsService }): PtyService { throw new Error("pty: not implemented"); }
export const registerPtyRoutes: RegisterRoutes = () => {};

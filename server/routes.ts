import { registerPublicInfoRoutes } from "./modules/public-info/routes";
import type { Express } from "express";
import { createServer, type Server } from "http";
import { registerIdentityRoutes } from "./modules/identity/routes";
import { createRouteContext, type RouteDependencies } from "./lib/route-context";
import { registerContentRoutes } from "./modules/content/routes";
import { registerEventRoutes } from "./modules/events/routes";
import { registerDirectoryRoutes, registerRegistryAdminRoutes } from "./modules/registry/routes";
import { registerMembershipRoutes, registerPaymentRoutes } from "./modules/dues/routes";
import { registerAccountingLedger } from "./modules/dues/accounting-ledger";
import { registerAdminDuesLedgerRoute } from "./modules/dues/admin-ledger";
import { registerObjectStorageRoutes } from "./integrations/object-storage/routes";
import { registerStatisticsRoutes } from "./modules/statistics/routes";
import { registerHeritageRoutes } from "./modules/heritage/routes";

export type { RouteDependencies } from "./lib/route-context";

export async function registerRoutes(
  app: Express,
  dependencies: RouteDependencies = {},
): Promise<Server> {
  const context = createRouteContext(dependencies);

  // Preserve the historical registration sequence, including guards and literal
  // search/draft routes before parameter routes.
  registerIdentityRoutes(app, context);
  registerMembershipRoutes(app);
  registerPublicInfoRoutes(app);
  registerEventRoutes(app, context);
  registerContentRoutes(app);
  registerDirectoryRoutes(app);
  registerPaymentRoutes(app, context);
  registerAdminDuesLedgerRoute(app, context);
  registerAccountingLedger(app);
  registerStatisticsRoutes(app, context);
  registerHeritageRoutes(app);
  registerRegistryAdminRoutes(app, context);
  registerObjectStorageRoutes(app);

  return createServer(app);
}

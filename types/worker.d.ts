// Worker / ServiceWorker global extensions (e.g. Chrome Static Routing API addRoutes).

interface ServiceWorkerRouterRule {
  condition: { urlPattern: string };
  source: 'network' | 'cache' | 'fetch-event' | 'race-network-and-fetch-handler';
}

interface ExtendableEvent {
  addRoutes?: (rules: ServiceWorkerRouterRule[]) => Promise<void>;
}

interface StorageManager {
  persist?: () => Promise<boolean>;
}

declare var early: Record<string, Promise<Response | null>> | undefined;

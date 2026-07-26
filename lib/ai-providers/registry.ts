import type { ModelProviderAdapter } from "./adapter";

export class ProviderAdapterRegistry {
  private readonly adapters = new Map<string, ModelProviderAdapter>();

  constructor(adapters: ModelProviderAdapter[] = []) {
    for (const adapter of adapters) this.register(adapter);
  }

  register(adapter: ModelProviderAdapter) {
    if (this.adapters.has(adapter.providerId)) {
      throw new Error(`Provider adapter already registered: ${adapter.providerId}`);
    }
    this.adapters.set(adapter.providerId, adapter);
  }

  get(providerId: string) {
    return this.adapters.get(providerId);
  }

  has(providerId: string) {
    return this.adapters.has(providerId);
  }

  listProviderIds() {
    return [...this.adapters.keys()].sort();
  }
}

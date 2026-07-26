import type { ModelProfile } from "./contracts";

export class ModelConcurrencyManager {
  private readonly active = new Map<string, number>();

  private key(model: Pick<ModelProfile, "providerId" | "modelId">) {
    return `${model.providerId}/${model.modelId}`;
  }

  isAvailable(model: ModelProfile) {
    const limit = model.operationalProfile.concurrencyLimit;
    return limit == null || (this.active.get(this.key(model)) ?? 0) < limit;
  }

  tryAcquire(model: ModelProfile) {
    if (!this.isAvailable(model)) return false;
    const key = this.key(model);
    this.active.set(key, (this.active.get(key) ?? 0) + 1);
    return true;
  }

  release(model: ModelProfile) {
    const key = this.key(model);
    const next = Math.max(0, (this.active.get(key) ?? 0) - 1);
    if (next === 0) this.active.delete(key);
    else this.active.set(key, next);
  }
}

// Provided at runtime by the Workers `nodejs_compat` flag; minimal typing so we
// don't need all of @types/node.
declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
    run<R>(store: T, callback: () => R): R;
  }
}

import { useSyncExternalStore } from 'react';

// Keep server-rendered content stable during hydration, then expose the
// client value without scheduling a state update from an effect.
function subscribeToNothing() {
  return () => {};
}

export function useClientOnlyValue<S, C>(server: S, client: C): S | C {
  return useSyncExternalStore<S | C>(
    subscribeToNothing,
    () => client,
    () => server
  );
}

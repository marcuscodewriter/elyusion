import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { VaultFlowContext, type Flow, type FlowApi } from './vaultFlow';

/** Holds the vault's current flow for the balances picture; each flow clears itself a moment after it ends. */
export default function VaultFlowProvider({ children }: { children: ReactNode }) {
  const [flow, setFlow] = useState<Flow>();
  const seq = useRef(0);
  const clear = useRef<ReturnType<typeof setTimeout>>();
  const begin = useCallback<FlowApi['begin']>((kind, opts = {}) => {
    clearTimeout(clear.current);
    const id = ++seq.current;
    setFlow({ id, kind, phase: 'pending', ...opts });
    return id;
  }, []);
  const end = useCallback<FlowApi['end']>((id, ok) => {
    setFlow((f) => (f && f.id === id ? { ...f, phase: ok ? 'done' : 'failed' } : f));
    clearTimeout(clear.current);
    clear.current = setTimeout(() => setFlow((f) => (f && f.id === id ? undefined : f)), ok ? 3_200 : 1_600);
  }, []);
  const api = useMemo(() => ({ flow, begin, end }), [flow, begin, end]);
  return <VaultFlowContext.Provider value={api}>{children}</VaultFlowContext.Provider>;
}


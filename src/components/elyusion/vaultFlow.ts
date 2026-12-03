import { createContext, useCallback, useContext } from 'react';

/**
 * What the vault is doing right now, so the balances picture can show coins moving.
 *   hide    wallet → vault
 *   reveal  vault → wallet (or out of the vault to another address when `toSelf` is false)
 *   send    vault → someone else
 *   receive someone else → vault
 */
export type FlowKind = 'hide' | 'reveal' | 'send' | 'receive';
export type FlowPhase = 'pending' | 'done' | 'failed';

export interface Flow {
  id: number;
  kind: FlowKind;
  phase: FlowPhase;
  symbol?: string;
  amount?: string;
  toSelf?: boolean;
}

export interface FlowApi {
  flow?: Flow;
  begin: (kind: FlowKind, opts?: { symbol?: string; amount?: string; toSelf?: boolean }) => number;
  end: (id: number, ok: boolean) => void;
}

const noop: FlowApi = { begin: () => 0, end: () => undefined };
export const VaultFlowContext = createContext<FlowApi>(noop);

export const useVaultFlow = () => useContext(VaultFlowContext);

/** Runs a vault action (which resolves to undefined when it fails or is cancelled) and narrates it as a flow. */
export function useFlowRun() {
  const { begin, end } = useVaultFlow();
  return useCallback(
    async <T,>(kind: FlowKind, opts: { symbol?: string; amount?: string; toSelf?: boolean }, action: () => Promise<T | undefined>) => {
      const id = begin(kind, opts);
      const res = await action();
      end(id, res !== undefined);
      return res;
    },
    [begin, end],
  );
}

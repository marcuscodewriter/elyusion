import { useCallback, useState } from 'react';
import { Link, useToast } from '@chakra-ui/react';
import { errorMessage } from '../lib/format';
import { explorerTx } from '../config/chains';

/**
 * Wraps an async action with loading state and success / error toasts.
 * If the action resolves to a transaction hash, the success toast links to the explorer.
 */
export function useTx() {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string>('');

  const run = useCallback(
    async <T,>(label: string, fn: (setStep: (s: string) => void) => Promise<T>, opts: { success?: string; quiet?: boolean; silentErrors?: boolean } = {}): Promise<T | undefined> => {
      setPending(true);
      setStatus(label);
      try {
        const res = await fn(setStatus);
        if (!opts.quiet) {
          const hash = typeof res === 'string' && /^0x[0-9a-fA-F]{64}$/.test(res) ? res : undefined;
          const url = hash ? explorerTx(hash) : '';
          toast({
            title: opts.success ?? `${label} - done`,
            description: url ? (
              <Link href={url} isExternal textDecoration="underline">
                View transaction on the explorer
              </Link>
            ) : undefined,
            status: 'success',
            duration: 9000,
            isClosable: true,
            position: 'bottom-right',
          });
        }
        return res;
      } catch (e) {
        const msg = errorMessage(e);
        if (!opts.silentErrors && !/user rejected|user denied|rejected the request|cancelled the request/i.test(msg)) {
          toast({ title: `${label} failed`, description: msg, status: 'error', duration: 12000, isClosable: true, position: 'bottom-right' });
        }
        return undefined;
      } finally {
        setPending(false);
        setStatus('');
      }
    },
    [toast],
  );

  return { run, pending, status };
}

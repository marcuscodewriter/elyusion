import { HStack, IconButton, Link, Text, useClipboard } from '@chakra-ui/react';
import { FaCheck, FaCopy, FaExternalLinkAlt } from 'react-icons/fa';
import { explorerAddress } from '../../config/chains';
import { shortAddress } from '../../lib/format';

export default function AddressLink({ address, full = false, copyOnly = false }: { address: string; full?: boolean; copyOnly?: boolean }) {
  const { onCopy, hasCopied } = useClipboard(address);
  const url = explorerAddress(address);
  return (
    <HStack spacing={1} display="inline-flex">
      <Text fontFamily="mono" fontSize="sm">{full ? address : shortAddress(address)}</Text>
      <IconButton aria-label="Copy address" size="xs" variant="ghost" icon={hasCopied ? <FaCheck /> : <FaCopy />} onClick={onCopy} />
      {url && !copyOnly && (
        <Link href={url} isExternal aria-label="Open in explorer">
          <FaExternalLinkAlt size={10} />
        </Link>
      )}
    </HStack>
  );
}

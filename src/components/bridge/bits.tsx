import { Badge, Box, HStack, IconButton, Text, Tooltip, useClipboard, type BadgeProps } from '@chakra-ui/react';
import { FaCheck, FaCopy } from 'react-icons/fa';
import { requestStatus, type StatusTone } from '../../lib/bridge';
import { shortAddress } from '../../lib/format';
import { fonts, palette } from '../../theme';

const TONE: Record<StatusTone, { color: string; border: string; bg: string }> = {
  success: { color: palette.success, border: 'rgba(95, 211, 160, 0.4)', bg: 'rgba(95, 211, 160, 0.08)' },
  danger: { color: palette.danger, border: 'rgba(242, 121, 123, 0.4)', bg: 'rgba(242, 121, 123, 0.08)' },
  warning: { color: palette.warning, border: 'rgba(230, 180, 92, 0.4)', bg: 'rgba(230, 180, 92, 0.08)' },
  pending: { color: palette.moon, border: 'rgba(156, 196, 255, 0.35)', bg: 'rgba(91, 140, 255, 0.10)' },
};

export function StatusBadge({ status, label, ...rest }: { status: string; label?: string } & BadgeProps) {
  const s = requestStatus(status);
  const t = TONE[s.tone];
  return (
    <Badge
      display="inline-flex"
      alignItems="center"
      gap={1.5}
      px={2.5}
      py={1}
      borderRadius="full"
      border="1px solid"
      borderColor={t.border}
      bg={t.bg}
      color={t.color}
      fontFamily={fonts.mono}
      fontSize="10px"
      letterSpacing="0.14em"
      fontWeight={500}
      {...rest}
    >
      <Box w="6px" h="6px" borderRadius="full" bg={t.color} className={s.tone === 'pending' ? 'ely-breathe' : undefined} />
      {label ?? s.label}
    </Badge>
  );
}

/** Monospace hash or address with a copy button. Stays on-site: no explorer link. */
export function CopyValue({ value, short = true, left = 8, right = 6, size = 'xs' }: { value: string; short?: boolean; left?: number; right?: number; size?: string }) {
  const { hasCopied, onCopy } = useClipboard(value);
  return (
    <HStack spacing={1} display="inline-flex" minW={0}>
      <Text fontFamily={fonts.mono} fontSize={size} color={palette.soft} noOfLines={1} wordBreak="break-all">
        {short ? shortAddress(value, left, right) : value}
      </Text>
      <Tooltip label={hasCopied ? 'Copied' : 'Copy'} hasArrow closeOnClick={false}>
        <IconButton aria-label="Copy" size="xs" variant="ghost" minW="20px" h="20px" color={hasCopied ? palette.success : palette.faint} icon={hasCopied ? <FaCheck size={9} /> : <FaCopy size={9} />} onClick={onCopy} />
      </Tooltip>
    </HStack>
  );
}

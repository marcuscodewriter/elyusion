import { Box, HStack, Text, Tooltip, type StackProps } from '@chakra-ui/react';
import { keyframes } from '@emotion/react';
import { useLiveStatus } from '../../lib/live';
import { fonts, palette } from '../../theme';

const ping = keyframes`
  0% { transform: scale(1); opacity: .75; }
  80%, 100% { transform: scale(2.6); opacity: 0; }
`;

/** Pulsing dot that shows whether the live market feed is connected. */
export default function LiveBadge(props: StackProps) {
  const status = useLiveStatus();
  if (status === 'idle') return null;
  const live = status === 'live';
  const color = live ? palette.success : palette.warning;
  return (
    <Tooltip label={live ? 'Prices stream in as they change' : 'Reconnecting to live prices…'} hasArrow>
      <HStack spacing={1.5} px={2} py={0.5} borderRadius="full" bg={live ? 'rgba(95,211,160,0.08)' : 'rgba(230,180,92,0.08)'} {...props}>
        <Box position="relative" w="6px" h="6px">
          <Box position="absolute" inset={0} borderRadius="full" bg={color} />
          {live && <Box position="absolute" inset={0} borderRadius="full" bg={color} animation={`${ping} 1.8s cubic-bezier(0,0,.2,1) infinite`} />}
        </Box>
        <Text fontFamily={fonts.mono} fontSize="9px" letterSpacing="0.22em" color={color} fontWeight={600}>
          {live ? 'LIVE' : 'SYNCING'}
        </Text>
      </HStack>
    </Tooltip>
  );
}

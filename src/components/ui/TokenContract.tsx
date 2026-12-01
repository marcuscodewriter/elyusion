import { Box, Button, Flex, HStack, Image, Text, Tooltip, useClipboard, type FlexProps } from '@chakra-ui/react';
import { FaCheck, FaCopy, FaExternalLinkAlt, FaShoppingBag } from 'react-icons/fa';
import { isAddress } from 'viem';
import { env } from '../../config/env';
import { shortAddress } from '../../lib/format';
import { fonts, palette } from '../../theme';

const tokenExplorerUrl = (address: string) => `https://elysium.kinetiq.xyz/token/${address}`;
const tokenBuyUrl = (address: string) => `https://markets.xyz/trade/${address}?chain=elysium`;

/** Click-to-copy token contract with explorer and buy links. Hidden until VITE_TOKEN_ADDRESS is set. */
export default function TokenContract({ compact = false, ...rest }: { compact?: boolean } & FlexProps) {
  const address = env.tokenAddress;
  const { hasCopied, onCopy } = useClipboard(address);
  if (!isAddress(address)) return null;
  const label = env.tokenSymbol ? `$${env.tokenSymbol.replace(/^\$/, '')}` : 'Token';

  return (
    <Flex
      align="center"
      gap={2}
      p={1.5}
      pl={compact ? 1.5 : 2}
      borderRadius={compact ? '2xl' : { base: '2xl', sm: 'full' }}
      border="1px solid"
      borderColor={palette.borderStrong}
      bg="rgba(8, 15, 31, 0.7)"
      backdropFilter="blur(12px)"
      maxW="full"
      direction={{ base: compact ? 'row' : 'column', sm: 'row' }}
      wrap={compact ? 'wrap' : undefined}
      justify={compact ? 'center' : undefined}
      {...rest}
    >
      <Tooltip label={hasCopied ? 'Copied' : 'Click to copy'} hasArrow closeOnClick={false}>
        <HStack
          as="button"
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${label} contract address`}
          spacing={2.5}
          px={3}
          h="36px"
          borderRadius="full"
          minW={0}
          transition="background .2s ease"
          _hover={{ bg: 'rgba(140, 170, 230, 0.08)' }}
          _focusVisible={{ outline: 'none', boxShadow: `0 0 0 1px ${palette.primary}` }}
        >
          <Image src="/token-logo.png" alt="" boxSize="22px" borderRadius="full" flexShrink={0} />
          <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.2em" textTransform="uppercase" color={palette.gilt} flexShrink={0}>
            {label}
          </Text>
          <Text fontFamily={fonts.mono} fontSize="sm" color={palette.text} noOfLines={1} flexShrink={compact ? 0 : undefined}>
            <Box as="span" display={{ base: 'inline', lg: compact ? 'inline' : 'none' }}>
              {shortAddress(address, 6, 4)}
            </Box>
            <Box as="span" display={{ base: 'none', lg: compact ? 'none' : 'inline' }}>
              {address}
            </Box>
          </Text>
          <Box color={hasCopied ? palette.success : palette.muted} flexShrink={0}>
            {hasCopied ? <FaCheck size={11} /> : <FaCopy size={11} />}
          </Box>
        </HStack>
      </Tooltip>
      <HStack spacing={1.5} flexShrink={0}>
        <Button as="a" href={tokenExplorerUrl(address)} target="_blank" rel="noopener noreferrer" size="sm" variant="outline" borderRadius="full" rightIcon={<FaExternalLinkAlt size={9} />}>
          Explorer
        </Button>
        <Button as="a" href={tokenBuyUrl(address)} target="_blank" rel="noopener noreferrer" size="sm" borderRadius="full" leftIcon={<FaShoppingBag size={11} />}>
          Buy
        </Button>
      </HStack>
    </Flex>
  );
}

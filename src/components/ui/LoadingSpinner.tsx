import { Box, Text, VStack } from '@chakra-ui/react';
import Sigil from './Sigil';
import { fonts, palette } from '../../theme';

interface LoadingSpinnerProps {
  message?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}

const PX = { xs: 36, sm: 56, md: 88, lg: 120, xl: 160 };

export const LoadingSpinner = ({ message = 'Loading…', size = 'md' }: LoadingSpinnerProps) => (
  <VStack spacing={5} py={10} minH={size === 'md' ? '40vh' : undefined} justify="center">
    <Box className="ely-loader" w={`${PX[size]}px`} h={`${PX[size]}px`}>
      <Sigil detail={size !== 'xs' && size !== 'sm'} />
    </Box>
    <Text fontFamily={fonts.mono} fontSize="10px" letterSpacing="0.3em" textTransform="uppercase" color={palette.muted} textAlign="center">
      {message}
    </Text>
  </VStack>
);

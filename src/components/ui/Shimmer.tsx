import { Box, type BoxProps } from '@chakra-ui/react';

/** Placeholder block with a light sweeping across it, drawn where content will appear once it loads. */
export default function Shimmer({ h = '14px', w = '100%', borderRadius = 'md', ...rest }: BoxProps) {
  return <Box className="ely-skel" aria-hidden h={h} w={w} borderRadius={borderRadius} {...rest} />;
}

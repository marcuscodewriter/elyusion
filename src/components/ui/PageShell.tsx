import { Box, Container, type ContainerProps } from '@chakra-ui/react';
import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';
import Backdrop from './Backdrop';
import Header from './Header';
import Footer from './Footer';

const MotionBox = motion(Box);

/** Common page frame: atmosphere, floating header, centred container with an entrance transition, footer. */
export default function PageShell({
  children,
  maxW = 'container.xl',
  pt = 14,
  ...rest
}: { children: ReactNode; maxW?: ContainerProps['maxW']; pt?: ContainerProps['pt'] } & Omit<ContainerProps, 'children'>) {
  const reduce = useReducedMotion();
  return (
    <Box minH="100vh" position="relative" overflowX="clip">
      <Backdrop />
      <Box position="relative" zIndex={1}>
        <Header />
        <MotionBox
          initial={reduce ? false : { opacity: 0, y: 12, filter: 'blur(8px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        >
          <Container maxW={maxW} px={{ base: 4, md: 6 }} pt={pt} pb={8} {...rest}>
            {children}
          </Container>
        </MotionBox>
        <Footer />
      </Box>
    </Box>
  );
}

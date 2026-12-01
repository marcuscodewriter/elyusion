import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ChakraProvider, ColorModeScript } from '@chakra-ui/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { RainbowKitProvider, darkTheme } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import './index.css';
import theme, { fonts } from './theme';
import { wagmiConfig } from './config/wagmi';
import { ShieldedProvider } from './context/ShieldedContext';
import App from './App';

const queryClient = new QueryClient();

const rkBase = darkTheme({ accentColor: '#5b8cff', accentColorForeground: 'white', borderRadius: 'large', overlayBlur: 'small' });
const rkTheme = {
  ...rkBase,
  colors: { ...rkBase.colors, modalBackground: '#0a1326', modalBorder: 'rgba(140, 170, 230, 0.12)', profileForeground: '#0a1326', modalBackdrop: 'rgba(2, 4, 10, 0.7)' },
  fonts: { body: fonts.body },
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ColorModeScript initialColorMode="dark" />
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={rkTheme} modalSize="compact">
          <ChakraProvider theme={theme}>
            <BrowserRouter>
              <ShieldedProvider>
                <App />
              </ShieldedProvider>
            </BrowserRouter>
          </ChakraProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
);

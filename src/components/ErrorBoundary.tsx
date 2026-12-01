import { Component, ErrorInfo, ReactNode } from 'react';
import { Box, Text, Button, VStack } from '@chakra-ui/react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Error boundary caught an error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <Box
          p={8}
          bg="rgba(4, 8, 18, 0.55)"
          color="#dbe3f4"
          borderRadius="lg"
          m={4}
          textAlign="center"
          border="1px solid"
          borderColor="rgba(239, 68, 68, 0.3)"
          boxShadow="0 4px 20px rgba(239, 68, 68, 0.1)"
        >
          <VStack spacing={4}>
            <Text 
              fontSize="xl" 
              fontWeight="bold"
              color="#dbe3f4"
              fontFamily="'JetBrains Mono', 'Fira Code', monospace"
            >
              Something went wrong
            </Text>
            <Text 
              fontSize="sm" 
              opacity={0.8}
              color="#56637f"
              fontFamily="'Inter', sans-serif"
            >
              {this.state.error?.message || 'An unexpected error occurred'}
            </Text>
            <Button
              onClick={() => this.setState({ hasError: false, error: undefined })}
              variant="outline"
              borderColor="rgba(239, 68, 68, 0.4)"
              color="#dbe3f4"
              _hover={{ 
                bg: "rgba(239, 68, 68, 0.1)",
                borderColor: "rgba(239, 68, 68, 0.6)"
              }}
              fontFamily="'Inter', sans-serif"
            >
              Try again
            </Button>
            <Button
              onClick={() => window.location.reload()}
              bg="rgba(239, 68, 68, 0.2)"
              color="#dbe3f4"
              _hover={{ 
                bg: "rgba(239, 68, 68, 0.3)"
              }}
              fontFamily="'Inter', sans-serif"
            >
              Reload page
            </Button>
          </VStack>
        </Box>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary; 
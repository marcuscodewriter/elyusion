import { Button, Input, InputGroup, InputRightElement, type InputProps } from '@chakra-ui/react';
import { forwardRef } from 'react';

interface Props extends Omit<InputProps, 'value' | 'onChange'> {
  value: string;
  onChange: (v: string) => void;
  decimals?: number;
  onMax?: () => void;
}

/** Decimal-only text input. Accepts "," as a decimal separator and limits fraction digits. */
const AmountInput = forwardRef<HTMLInputElement, Props>(({ value, onChange, decimals = 18, onMax, ...rest }, ref) => {
  const handle = (raw: string) => {
    let v = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const firstDot = v.indexOf('.');
    if (firstDot !== -1) v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1).replace(/\./g, '');
    if (firstDot !== -1 && decimals >= 0) v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1, firstDot + 1 + decimals);
    onChange(v);
  };
  return (
    <InputGroup>
      <Input ref={ref} inputMode="decimal" placeholder="0.0" value={value} onChange={(e) => handle(e.target.value)} pr={onMax ? 16 : undefined} {...rest} />
      {onMax && (
        <InputRightElement w="auto" pr={2}>
          <Button size="xs" variant="subtle" onClick={onMax}>
            MAX
          </Button>
        </InputRightElement>
      )}
    </InputGroup>
  );
});
AmountInput.displayName = 'AmountInput';
export default AmountInput;

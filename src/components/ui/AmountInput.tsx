import { Input, InputGroup, InputRightElement, type InputProps } from '@chakra-ui/react';
import { forwardRef } from 'react';
import PercentButtons from './PercentButtons';
import { percentOf } from '../../lib/format';
import { fonts } from '../../theme';

interface Props extends Omit<InputProps, 'value' | 'onChange' | 'max'> {
  value: string;
  onChange: (v: string) => void;
  decimals?: number;
  /** Largest amount that can be used (base units). Shows 10% / 25% / 50% / Max buttons when set. */
  max?: bigint;
}

/** Decimal-only text input. Accepts "," as a decimal separator and limits fraction digits. */
const AmountInput = forwardRef<HTMLInputElement, Props>(({ value, onChange, decimals = 18, max, ...rest }, ref) => {
  const handle = (raw: string) => {
    let v = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const firstDot = v.indexOf('.');
    if (firstDot !== -1) v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1).replace(/\./g, '');
    if (firstDot !== -1 && decimals >= 0) v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1, firstDot + 1 + decimals);
    onChange(v);
  };
  const quick = max !== undefined;
  return (
    <InputGroup size="lg" alignItems="center">
      <Input
        ref={ref}
        inputMode="decimal"
        placeholder="0.0"
        value={value}
        onChange={(e) => handle(e.target.value)}
        fontFamily={fonts.numeric}
        fontWeight={500}
        sx={{ fontVariantNumeric: 'tabular-nums' }}
        pr={quick ? '176px' : undefined}
        {...rest}
      />
      {quick && (
        <InputRightElement h="full" w="auto" pr={2.5} display="flex" alignItems="center">
          <PercentButtons isDisabled={max <= 0n} onPick={(p) => onChange(percentOf(max, p, decimals))} />
        </InputRightElement>
      )}
    </InputGroup>
  );
});
AmountInput.displayName = 'AmountInput';
export default AmountInput;

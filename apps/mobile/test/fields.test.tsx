import { render, screen, userEvent } from '@testing-library/react-native';
import { useState } from 'react';
import { OtpField } from '../src/components/unsaid/ui';

test('pasting a grouped e-mail code fills the six native-input digits', async () => {
  function Harness() { const [value, setValue] = useState(''); return <OtpField value={value} onChange={setValue} editable />; }
  await render(<Harness />);
  const user = userEvent.setup();
  await user.paste(screen.getByLabelText('Code de connexion à six chiffres'), '123 456');
  expect(screen.getByLabelText('Code de connexion à six chiffres')).toHaveDisplayValue('123456');
});
test('disabled code input cannot be edited during verification', async () => {
  const changed = jest.fn();
  await render(<OtpField value="" onChange={changed} editable={false} />);
  await userEvent.setup().type(screen.getByLabelText('Code de connexion à six chiffres'), '123456');
  expect(changed).not.toHaveBeenCalled();
});

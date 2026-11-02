import { act, render, screen, userEvent } from '@testing-library/react-native';
import { Pressable, Text, View } from 'react-native';
import { ApiFailure } from '../src/api/client';
import { useAction } from '../src/features/onboarding/use-action';

test('retries an uncertain mutation with the same operation key and prevents duplicate taps', async () => {
  let reject!: (error: unknown) => void;
  const pending = new Promise<void>((_resolve, fail) => { reject = fail; });
  const operation = jest.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
  function Harness() {
    const action = useAction();
    return <View><Pressable accessibilityRole="button" accessibilityLabel="Envoyer" onPress={() => { void action.run('same-intention', operation); }}><Text>Envoyer</Text></Pressable>{action.error ? <Text>Réessayer</Text> : null}</View>;
  }
  await render(<Harness />); const user = userEvent.setup();
  await user.press(screen.getByRole('button', { name: 'Envoyer' }));
  await user.press(screen.getByRole('button', { name: 'Envoyer' }));
  expect(operation).toHaveBeenCalledTimes(1);
  await act(async () => reject(new ApiFailure('NETWORK_UNAVAILABLE')));
  expect(screen.getByText('Réessayer')).toBeVisible();
  await user.press(screen.getByRole('button', { name: 'Envoyer' }));
  expect(operation.mock.calls[0][0]).toBe(operation.mock.calls[1][0]);
});
test('a completed operation does not navigate after its screen was closed', async () => {
  let resolve!: () => void;
  const pending = new Promise<void>((yes) => { resolve = yes; });
  const navigate = jest.fn(); let stillCurrent: (() => boolean) | undefined;
  function Harness() { const action = useAction(); return <Pressable accessibilityRole="button" accessibilityLabel="Valider" onPress={() => { void action.run('operation', async (_key, isCurrent) => { stillCurrent = isCurrent; await pending; }, navigate); }}><Text>Valider</Text></Pressable>; }
  const rendered = await render(<Harness />); await userEvent.setup().press(screen.getByRole('button', { name: 'Valider' }));
  await rendered.unmount(); expect(stillCurrent?.()).toBe(false);
  await act(async () => resolve()); expect(navigate).not.toHaveBeenCalled();
});

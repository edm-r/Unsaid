import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { ApiFailure } from '../src/api/client';
import { SeparationSheet, type SeparationSheetProps } from '../src/features/couples/separation-sheet';
import * as theme from '../src/theme';

const props = (): SeparationSheetProps => ({ busy: false, online: true, error: null, onConfirm: jest.fn(), onClose: jest.fn() });

test('the unilateral confirmation explains immediate whole-space deletion', async () => {
  const p = props();
  await render(<SeparationSheet {...p} />);
  expect(screen.getByRole('header', { name: 'Mettre fin à votre lien ?' })).toBeVisible();
  expect(screen.getByText('L’accès aux notes et discussions de votre ancien espace sera immédiatement retiré pour vous deux.')).toBeVisible();
  expect(screen.getByText('Les notes privées et partagées, discussions, messages et vocaux de l’ancien espace seront supprimés définitivement pour vous deux, y compris les envois en attente. Les anciens codes seront invalidés et chacun recevra un nouveau code.')).toBeVisible();
  expect(screen.queryByText(/devra accepter|à nouveau, tu perds/i)).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Mettre fin à la relation' }));
  expect(p.onConfirm).toHaveBeenCalledTimes(1);
  expect(p.onClose).not.toHaveBeenCalled();
});

test.each(['Rester ensemble', 'Fermer', 'Fermer la séparation'])('cancelling with %s only closes the presentation', async (name) => {
  const p = props();
  await render(<SeparationSheet {...p} />);
  // The backdrop remains a touch target outside the sheet's modal accessibility focus.
  await userEvent.setup().press(screen.getByRole('button', { name, includeHiddenElements: true }));
  expect(p.onClose).toHaveBeenCalledTimes(1);
  expect(p.onConfirm).not.toHaveBeenCalled();
});

test('hardware back cancels before submission and is blocked while busy', async () => {
  const p = props();
  const view = await render(<SeparationSheet {...p} />);
  await fireEvent(screen.root!, 'requestClose');
  expect(p.onClose).toHaveBeenCalledTimes(1);
  await view.rerender(<SeparationSheet {...p} busy />);
  await fireEvent(screen.root!, 'requestClose');
  expect(p.onClose).toHaveBeenCalledTimes(1);
  expect(p.onConfirm).not.toHaveBeenCalled();
});

test('busy state blocks repeated confirmation and every close control', async () => {
  const p = props();
  await render(<SeparationSheet {...p} busy />);
  for (const name of ['Mettre fin à la relation', 'Rester ensemble', 'Fermer', 'Fermer la séparation']) {
    const control = screen.getByRole('button', { name, includeHiddenElements: true });
    expect(control).toBeDisabled();
    await userEvent.setup().press(control);
  }
  expect(p.onConfirm).not.toHaveBeenCalled();
  expect(p.onClose).not.toHaveBeenCalled();
});

test('offline disables the online mutation while cancellation and its error remain available', async () => {
  const p = props();
  await render(<SeparationSheet {...p} online={false} error={new ApiFailure('NETWORK_UNAVAILABLE')} />);
  const confirm = screen.getByRole('button', { name: 'Mettre fin à la relation' });
  expect(confirm).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Connexion indisponible. Vérifie ton réseau et réessaie.');
  await userEvent.setup().press(confirm);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Rester ensemble' }));
  expect(p.onConfirm).not.toHaveBeenCalled();
  expect(p.onClose).toHaveBeenCalledTimes(1);
});

test('the destructive button uses the shared error and onPrimary roles in either theme', async () => {
  const useTheme = jest.spyOn(theme, 'useUnsaidTheme').mockReturnValue({ colors: theme.lightColors, scheme: 'light' });
  try {
    const view = await render(<SeparationSheet {...props()} />);
    expect(screen.getByRole('button', { name: 'Mettre fin à la relation' })).toHaveStyle({ backgroundColor: theme.lightColors.error });
    expect(screen.getByText('Mettre fin à la relation')).toHaveStyle({ color: theme.lightColors.onPrimary });
    useTheme.mockReturnValue({ colors: theme.darkColors, scheme: 'dark' });
    await view.rerender(<SeparationSheet {...props()} />);
    expect(screen.getByRole('button', { name: 'Mettre fin à la relation' })).toHaveStyle({ backgroundColor: theme.darkColors.error });
    expect(screen.getByText('Mettre fin à la relation')).toHaveStyle({ color: theme.darkColors.onPrimary });
  } finally { useTheme.mockRestore(); }
});

test('an uncertain submitted operation blocks cancellation and offers a GET-only retry callback', async () => {
  const p = props(); const retry = jest.fn();
  await render(<SeparationSheet {...p} pending onRetry={retry} error={new ApiFailure('NETWORK_UNAVAILABLE')} />);
  expect(screen.queryByRole('button', { name: 'Mettre fin à la relation' })).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Réessayer' }));
  await userEvent.setup().press(screen.getByRole('button', { name: 'Rester ensemble' }));
  await fireEvent(screen.root!, 'requestClose');
  expect(retry).toHaveBeenCalledTimes(1); expect(p.onConfirm).not.toHaveBeenCalled(); expect(p.onClose).not.toHaveBeenCalled();
});

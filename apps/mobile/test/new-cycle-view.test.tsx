import { render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { ApiFailure } from '../src/api/client';
import { NewCycleView, type NewCycleViewProps } from '../src/features/couples/new-cycle-view';

const props = (): NewCycleViewProps => ({ realServerCode: 'B7M4R8', copyBusy: false, copied: false, error: null, onCopy: jest.fn(), onJoin: jest.fn(), onProfile: jest.fn() });

test('only the supplied server code and the current permanent-deletion copy are presented', async () => {
  const p = props();
  const view = await render(<NewCycleView {...p} />);
  expect(screen.getByText('Votre lien')).toBeVisible();
  expect(screen.getByText('Un nouveau départ,\nà ton rythme.')).toBeVisible();
  expect(screen.getByText('Votre ancien lien est terminé. Ton nouveau code est prêt, si tu souhaites créer un nouveau lien.')).toBeVisible();
  expect(screen.getByText('TON CODE')).toBeVisible();
  expect(screen.getByText('B7M4R8')).toBeVisible();
  expect(screen.queryByText('A2K2Q9')).not.toBeOnTheScreen();
  expect(screen.getByText('L’ancien espace a été supprimé définitivement.')).toBeVisible();
  expect(screen.getByText('Les nouvelles notes et discussions seront disponibles une fois votre nouveau lien finalisé.')).toBeVisible();
  expect(p.onCopy).not.toHaveBeenCalled();
  await view.rerender(<NewCycleView {...p} realServerCode="N9T6W3" />);
  expect(screen.getByText('N9T6W3')).toBeVisible();
  expect(screen.queryByText('B7M4R8')).not.toBeOnTheScreen();
});

test('copy, joining and profile are controlled callbacks without internal navigation', async () => {
  const p = props();
  await render(<NewCycleView {...p} />);
  const user = userEvent.setup();
  await user.press(screen.getByRole('button', { name: 'Copier le code' }));
  await user.press(screen.getByRole('button', { name: 'J’ai un code partenaire' }));
  await user.press(screen.getByRole('button', { name: 'Ouvrir le profil' }));
  expect(p.onCopy).toHaveBeenCalledTimes(1);
  expect(p.onJoin).toHaveBeenCalledTimes(1);
  expect(p.onProfile).toHaveBeenCalledTimes(1);
  expect(router.push).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});

test('copy busy disables duplicate copies and copied feedback comes only from the parent', async () => {
  const p = props();
  const view = await render(<NewCycleView {...p} copyBusy />);
  const copy = screen.getByRole('button', { name: 'Copier le code' });
  expect(copy).toBeDisabled();
  expect(copy.props.accessibilityState).toMatchObject({ busy: true });
  await userEvent.setup().press(copy);
  expect(p.onCopy).not.toHaveBeenCalled();
  expect(screen.queryByText('Code copié.')).not.toBeOnTheScreen();
  await view.rerender(<NewCycleView {...p} copied />);
  expect(screen.getByText('Code copié.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Copier le code' })).toBeEnabled();
});

test('a failed copy displays its supplied error and permits an explicit retry', async () => {
  const p = props();
  await render(<NewCycleView {...p} error={new ApiFailure('NETWORK_UNAVAILABLE')} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Connexion indisponible. Vérifie ton réseau et réessaie.');
  expect(screen.queryByText('Code copié.')).not.toBeOnTheScreen();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Copier le code' }));
  expect(p.onCopy).toHaveBeenCalledTimes(1);
});

test('a pending local purge presents its limit and offers only the supplied cleanup retry', async () => {
  const p = props(); const retry = jest.fn();
  await render(<NewCycleView {...p} cleanupPending onRetryCleanup={retry} error={new ApiFailure('LOCAL_CLEANUP_UNAVAILABLE')} />);
  expect(screen.queryByText('L’ancien espace a été supprimé définitivement.')).not.toBeOnTheScreen();
  expect(screen.getByText('L’ancien espace n’est plus accessible. Le nettoyage de cet appareil doit encore être terminé.')).toBeVisible();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Réessayer' }));
  expect(retry).toHaveBeenCalledTimes(1); expect(p.onCopy).not.toHaveBeenCalled(); expect(p.onJoin).not.toHaveBeenCalled();
});

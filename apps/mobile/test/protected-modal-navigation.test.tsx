import { useState } from 'react';
import { Text, TextInput, View as MockView } from 'react-native';
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { ProtectedModal } from '../src/features/protection/protected-modal';

jest.unmock('expo-router');
jest.unmock('../src/features/protection/protected-modal');
jest.mock('../src/features/protection/protected-surface', () => ({ ProtectedSurface: ({ children }: { children: import('react').ReactNode }) => <MockView>{children}</MockView> }));

function Profile() {
  const [draft, setDraft] = useState('mémoire');
  return <><Text>Profil de test</Text><ProtectedModal visible testID="profile-private-modal"><TextInput accessibilityLabel="Brouillon privé" value={draft} onChangeText={setDraft} /></ProtectedModal></>;
}
const routes = { _layout: () => <Stack screenOptions={{ headerShown: false }} />, index: () => <Text>Départ</Text>, profile: Profile, discussion: () => <Text>Discussion de test</Text> };

test('an external route push hides the old native Modal and returning preserves the parent memory draft', async () => {
  await renderRouter(routes, { initialUrl: '/profile' });
  await fireEvent.changeText(screen.getByLabelText('Brouillon privé'), 'texte en mémoire');
  await testRouter.push('/discussion');
  expect(screen).toHavePathname('/discussion');
  expect(screen.queryByLabelText('Brouillon privé')).toBeNull();
  expect(screen.getByText('Discussion de test')).toBeVisible();
  await testRouter.back();
  expect(screen).toHavePathname('/profile');
  expect(screen.getByLabelText('Brouillon privé').props.value).toBe('texte en mémoire');
});

import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ImageProps } from 'expo-image';
import { View } from 'react-native';
import { Icon, IconButton } from '../src/components/unsaid/ui';
import { ShareSheet } from '../src/features/notes/share-sheet';
import * as theme from '../src/theme';

jest.mock('expo-image', () => ({
  Image: (props: ImageProps) => {
    const React = jest.requireActual('react');
    const Native = jest.requireActual('react-native');
    return React.createElement(Native.View, { ...props, testID: 'rendered-icon' });
  },
}));

afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
const images = () => screen.getAllByTestId('rendered-icon');

test('changing theme tints only opted-in icons and preserves exact SVG sizes, sources and white IconButtons', async () => {
  const useTheme = jest.spyOn(theme, 'useUnsaidTheme').mockReturnValue({ colors: theme.lightColors, scheme: 'light' });
  const tree = () => <View>
    <Icon name="shareSend" slot={24} darkTone="text" />
    <Icon name="shareCalendar" slot={24} darkTone="text" />
    <Icon name="shareClock" darkTone="primary" />
    <Icon name="shareNext" darkTone="text" />
    <Icon name="shareTimeNext" slot={18} darkTone="muted" />
    <Icon name="close" darkTone="text" />
    <Icon name="back" darkTone="text" />
    <IconButton name="back" label="Retour" onPress={jest.fn()} />
  </View>;
  const view = await render(tree());
  const original = images().map(({ props }) => ({ source: props.source, style: props.style }));
  expect(images().map(({ props }) => props.tintColor)).toEqual(Array(8).fill(null));
  expect(original.map(({ style }) => style)).toEqual([
    { width: 22, height: 22 }, { width: 20.5, height: 22.5 },
    { width: 20.2583, height: 20.2583 }, { width: 15.125, height: 15.125 },
    { width: 12.375, height: 12.375 }, { width: 13.2917, height: 13.2917 },
    { width: 15.125, height: 15.125 }, { width: 15.125, height: 15.125 },
  ]);

  useTheme.mockReturnValue({ colors: theme.darkColors, scheme: 'dark' });
  await view.rerender(tree());
  const { text, primary, muted } = theme.darkColors;
  expect(images().map(({ props }) => props.tintColor)).toEqual([text, text, primary, text, muted, text, text, null]);
  expect(images().map(({ props }) => ({ source: props.source, style: props.style }))).toEqual(original);
  expect(screen.getByRole('button', { name: 'Retour' })).toHaveStyle({ backgroundColor: theme.palette.white });

  useTheme.mockReturnValue({ colors: theme.lightColors, scheme: 'light' });
  await view.rerender(tree());
  expect(images().map(({ props }) => props.tintColor)).toEqual(Array(8).fill(null));
});

test('the share choice and calendar apply all seven intended dark roles', async () => {
  jest.useFakeTimers(); jest.setSystemTime(new Date('2026-11-05T12:00:00Z'));
  jest.spyOn(theme, 'useUnsaidTheme').mockReturnValue({ colors: theme.darkColors, scheme: 'dark' });
  await render(<ShareSheet visible onClose={jest.fn()} onShare={jest.fn()} onSchedule={jest.fn()} serverNow="2026-11-05T12:00:00Z" timeZone="Europe/Paris" />);
  const { text, primary, muted } = theme.darkColors;
  expect(images().map(({ props }) => props.tintColor)).toEqual([text, text, text]);
  await fireEvent.press(screen.getByRole('button', { name: 'Programmer le partage' }));
  expect(images().map(({ props }) => props.tintColor)).toEqual([text, text, text, primary, muted]);
});
